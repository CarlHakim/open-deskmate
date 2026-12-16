import { getAgentContext, resolveSelectedModelForAgent } from '../agent-context';
import { getTaskModelOverride } from '../../store/taskModelOverrides';
import { isPlan } from '../../opencode/runner-storage';
import { allowedSessionLog } from '../../runtime/private-session';
import { INTERACTIVE_ANSWER_INSTRUCTIONS, richAnswerInstructions } from '@accomplish/shared';
import { getOllamaConfig } from '../../store/appSettings';
import { getApiKey } from '../../store/secureStorage';
import type { ContextTokenEstimate, ContextWindowPrepareResult, ProviderType, SelectedModel, ToolsetId } from '@accomplish/shared';
import { buildMemoryPrompt } from '../memory';
import {
  buildCompactLocalOllamaPrompt,
  buildOpenCodeSystemPrompt,
  getSkillsPath,
  normalizeOllamaToolMode,
  usesCompactOllamaPrompt,
} from '../../opencode/config-generator';
import { getCustomMcpRegistryPath } from '../../opencode/custom-mcp-registry';
import { estimateTokens } from './token-estimator';
import { computeContextStats } from './context-math';
import { compactSessionLines, readSessionLines, formatSessionLines } from './session-history';
import { getModelEntry } from './model-registry';
import { buildUserSkillsPromptBundle, ensureUserSkillsWatcher } from '../user-skills';
import { computeCompactionThresholds } from './compaction-thresholds';
import { detectTaskNeedsBrowser } from '../task-intent';
import {
  buildDeferredToolDiscoveryPrompt,
  preEnableDeferredToolsetsForPrompt,
  resolveRuntimeToolsetIds,
} from '../toolsets';
import {
  sanitizeHistoricalImagesFromSessionLines,
  shouldStripHistoricalImagesForMiniMax,
} from './image-history-policy';

const BUILD_WORKFLOW_INSTRUCTIONS = [
  'Build Mode: review or advice alone needs no edits. Prefer a small coherent change for broad requests.',
  'Reuse findings. Batch independent lookups, search by symbol and read nearby lines. Avoid generated files and limit logs to relevant matches or failures.',
  'After all required approvals, combine related edits in one patch if supported, or call edit tools for independent files in one response. Never run concurrent writes to the same file. Wait for dependencies.',
  'Run focused checks after the edits. Briefly report changes and results, then stop. Report repeated blockers.',
].join(' ');

export type PrepareResult = ContextWindowPrepareResult & {
  resumeSystemPromptAppend: string;
  requiresBrowser: boolean;
};

function buildSummaryFromDropped(dropped: Array<{ role: string; content: string }>, maxChars: number): string {
  const userLines = dropped.filter((d) => d.role === 'user').map((d) => d.content);
  const assistantLines = dropped.filter((d) => d.role === 'assistant').map((d) => d.content);

  const oneLine = (s: string) => (s || '').trim().split('\n')[0]?.trim() ?? '';
  const truncate = (s: string, max = 180) => (s.length > max ? `${s.slice(0, max - 1).trim()}…` : s);

  const goals = userLines
    .map(oneLine)
    .filter((s) => /(^please\b|\bi want\b|\bneed\b|\btrying to\b|\bgoal\b|\bmake\b|\bimplement\b)/i.test(s))
    .slice(0, 4)
    .map((s) => `- ${truncate(s)}`);

  const constraints = [...userLines, ...assistantLines]
    .map(oneLine)
    .filter((s) => /\b(must|should|don't|do not|never|only|avoid|required|constraint|limit)\b/i.test(s))
    .slice(0, 5)
    .map((s) => `- ${truncate(s)}`);

  const openItems = [...userLines, ...assistantLines]
    .map(oneLine)
    .filter((s) => /\b(todo|next step|next steps|follow[- ]?up|fix|bug|investigate|verify|test)\b/i.test(s))
    .slice(0, 5)
    .map((s) => `- ${truncate(s)}`);

  const pathRegex = /([A-Za-z]:\\[^\\s'"<>|]+|\/[\w\-.~]+(?:\/[\w\-.~]+)+)/g;
  const paths = new Set<string>();
  for (const s of [...userLines, ...assistantLines]) {
    for (const match of s.matchAll(pathRegex)) {
      const value = (match[0] ?? '').trim();
      if (value) paths.add(value);
      if (paths.size >= 8) break;
    }
    if (paths.size >= 8) break;
  }
  const keyPaths = [...paths].slice(0, 8).map((p) => `- ${p}`);

  const snippets = [
    ...userLines.map(oneLine).filter(Boolean).slice(0, 6).map((s) => `- User: ${truncate(s)}`),
    ...assistantLines.map(oneLine).filter(Boolean).slice(0, 4).map((s) => `- Assistant: ${truncate(s)}`),
  ].slice(0, 10);

  const sections: string[] = [];
  if (goals.length) sections.push('Goals:', ...goals);
  if (constraints.length) sections.push('Constraints / requirements:', ...constraints);
  if (openItems.length) sections.push('Open items:', ...openItems);
  if (keyPaths.length) sections.push('Key paths:', ...keyPaths);
  if (!sections.length && snippets.length) sections.push('Key snippets:', ...snippets);

  if (!sections.length) return '';
  const summary = ['Session compaction summary (auto):', ...sections].join('\n');
  if (maxChars <= 0) return '';
  if (summary.length <= maxChars) return summary;
  return `${summary.slice(0, maxChars - 1).trimEnd()}…`;
}

function providerFromSelectedModel(selectedModel: SelectedModel): ProviderType {
  return selectedModel.provider as ProviderType;
}

export async function preparePayloadForSend(params: {
  agentId?: string;
  taskId?: string;
  sessionFilePath?: string;
  userMessage: string;
  /** Includes quoted messages for accounting only. Never select tools or skills from prior turns. */
  modelUserMessage?: string;
  retrievedText?: string;
  baseSystemPromptAppend?: string;
  toolsetOverrideIds?: ToolsetId[];
  deferredToolDiscoveryOverride?: boolean;
  maxOutputTokensOverride?: number;
  headroomSafetyTokens?: number;
  requireApiKey?: boolean;
  previewOnly?: boolean;
  privacyMode?: 'normal' | 'incognito';
  /** Keep a gateway conversation on its own session, without desktop-wide memory. */
  gatewayConversation?: boolean;
  requiresBrowser?: boolean;
  // When 'unsafeOnly', we only compact when the payload is truly unsafe (safeRemainingForReply < 0).
  // This is useful for "memory flush" turns where we want to preserve full history if it still fits.
  compactionMode?: 'preemptive' | 'unsafeOnly';
  buildMode?: boolean;
}): Promise<PrepareResult> {
  const selectedModel = getTaskModelOverride(params.taskId) ?? resolveSelectedModelForAgent(params.agentId);
  if (!selectedModel) {
    throw new Error('No model selected');
  }

  const modelEntry = getModelEntry(selectedModel);
  if (!modelEntry) {
    throw new Error('Unknown selected model');
  }

  const provider = providerFromSelectedModel(selectedModel);
  const agentContext = getAgentContext(params.agentId);
  const ollamaConfig = getOllamaConfig();
  const ollamaToolMode = normalizeOllamaToolMode(ollamaConfig?.toolMode);
  const useCompactLocalOllamaPrompt = provider === 'ollama' && usesCompactOllamaPrompt(ollamaToolMode);
  const localOllamaBuiltInMcpMode = ollamaToolMode === 'desktop' || ollamaToolMode === 'full';
  const buildRuntimeToolsEnabled = Boolean(params.buildMode && (provider !== 'ollama' || localOllamaBuiltInMcpMode));
  const maxOutputTokens = params.maxOutputTokensOverride ?? modelEntry.defaultMaxOutputTokens;
  const computedFormalToolsetIds = resolveRuntimeToolsetIds({
    agentToolsetIds: agentContext.agent.toolsetIds,
    localModel: provider === 'ollama',
    ollamaToolMode,
    ollamaToolsetIds: ollamaConfig?.toolsetIds,
    buildRuntimeToolsEnabled,
  });
  const formalToolsetIds = Array.isArray(params.toolsetOverrideIds) && params.toolsetOverrideIds.length > 0
    ? params.toolsetOverrideIds
    : computedFormalToolsetIds;
  const deferredToolDiscoveryEnabled = typeof params.deferredToolDiscoveryOverride === 'boolean'
    ? params.deferredToolDiscoveryOverride
    : agentContext.agent.deferredToolDiscoveryEnabled;
  const initialToolsetIds = Array.isArray(params.toolsetOverrideIds) && params.toolsetOverrideIds.length > 0
    ? params.toolsetOverrideIds
    : undefined;
  const toolDiscoveryRuntime = await preEnableDeferredToolsetsForPrompt({
    prompt: params.userMessage,
    agentId: agentContext.agentId,
    taskId: params.taskId,
    deferredToolDiscoveryEnabled,
    requestedToolsetIds: formalToolsetIds,
    initialToolsetIds,
    previewOnly: params.previewOnly,
  });
  const deferredToolDiscoverySummary = deferredToolDiscoveryEnabled
    ? buildDeferredToolDiscoveryPrompt(toolDiscoveryRuntime)
    : '';

  const privateChat = params.privacyMode === 'incognito';
  const buildMemory = params.buildMode ? { prompt: params.userMessage, taskId: params.taskId } : undefined;
  const focusedChat = !params.buildMode && agentContext.agent.chatRecallMode === 'focused';
  const memoryPrompt = privateChat || params.gatewayConversation ? '' : buildMemoryPrompt(params.agentId, buildMemory, focusedChat ? params.userMessage : undefined);
  if (!privateChat) ensureUserSkillsWatcher({ agentId: params.agentId });
  const skillsBundle = privateChat ? { prompt: '', selectedSkillIds: [] } : buildUserSkillsPromptBundle({
    agentId: params.agentId,
    userMessage: params.userMessage,
    maxSkills: 2,
  });
  const skillsPrompt = skillsBundle.prompt;
  // Generic tool descriptions, stored memory, and older turns are not browser requests.
  const requiresBrowser = detectTaskNeedsBrowser({
    prompt: params.userMessage,
    systemPromptAppend: [params.baseSystemPromptAppend, skillsPrompt].filter(Boolean).join('\n'),
    requiresBrowser: params.requiresBrowser,
  });
  const answerMode = params.buildMode ? agentContext.agent.appearance?.buildRichAnswers : agentContext.agent.appearance?.chatRichAnswers;
  const baseAppend = [
    params.buildMode ? BUILD_WORKFLOW_INSTRUCTIONS : '',
    params.baseSystemPromptAppend?.includes(INTERACTIVE_ANSWER_INSTRUCTIONS) || answerMode === 'text' ? '' : INTERACTIVE_ANSWER_INSTRUCTIONS,
    params.gatewayConversation ? '' : richAnswerInstructions(params.userMessage, answerMode),
    toolDiscoveryRuntime.promptSummary,
    deferredToolDiscoverySummary,
    (params.baseSystemPromptAppend || '').trim(),
  ].filter(Boolean).join('\n\n');

  const sessionLog = allowedSessionLog(params.privacyMode, params.taskId, params.sessionFilePath);
  const rawHistoryLines = sessionLog ? readSessionLines(sessionLog) : [];
  const historyLines = shouldStripHistoricalImagesForMiniMax({
    selectedModel,
    userMessage: params.userMessage,
  })
    ? sanitizeHistoricalImagesFromSessionLines(rawHistoryLines)
    : rawHistoryLines;
  let includedLines = [...historyLines];
  let droppedMessages = 0;
  let summaryInserted = false;
  let summaryText = '';

  const toolsText = ''; // Tools are baked into the OpenCode agent prompt template.
  const retrievedText = params.retrievedText || '';

  const appendBlocksBeforeHistory = () => {
    const blocks: string[] = [];
    if (baseAppend) blocks.push(baseAppend);
    // Keep workspace memory in the reusable prefix when a follow-up selects a different skill.
    blocks.push(memoryPrompt, skillsPrompt);
    if (summaryText) blocks.push(summaryText);
    return blocks.filter(Boolean);
  };

  const estimateFor = (systemPromptAppendNoHistory: string, historyBlock: string): ContextTokenEstimate => {
    const historyText = historyBlock
      ? (systemPromptAppendNoHistory.trim() ? `\n\n${historyBlock}` : historyBlock)
      : '';
    const systemPromptAppend = [systemPromptAppendNoHistory, historyBlock].filter(Boolean).join('\n\n');
    const systemText = useCompactLocalOllamaPrompt
      ? buildCompactLocalOllamaPrompt(agentContext, {
          toolMode: ollamaToolMode,
          systemPromptAppend,
        })
      : buildOpenCodeSystemPrompt({
          skillsPath: getSkillsPath(),
          customMcpRegistryPath: getCustomMcpRegistryPath(),
          systemPromptAppend: systemPromptAppendNoHistory,
          includeBrowserSkill: requiresBrowser,
          buildMode: params.buildMode,
        });

    return estimateTokens({
      provider,
      systemText,
      toolsText,
      retrievedText,
      historyText: useCompactLocalOllamaPrompt ? '' : historyText,
      newMessageText: params.modelUserMessage ?? params.userMessage,
    });
  };

  const headroomSafetyTokens = params.headroomSafetyTokens ?? 1024;
  const thresholds =
    params.compactionMode === 'unsafeOnly'
      ? { triggerTokens: 0, targetTokens: 0 }
      : computeCompactionThresholds({ contextLimitTokens: modelEntry.contextLimitTokens });

  const recompute = (lines = includedLines) => {
    const beforeHistory = appendBlocksBeforeHistory().join('\n\n');
    const historyBlock = lines.length ? `Recent conversation:\n${formatSessionLines(lines)}` : '';
    const estimate = estimateFor(beforeHistory, historyBlock);
    const context = computeContextStats({
      contextLimitTokens: modelEntry.contextLimitTokens,
      promptTokens: estimate.promptTokensEst,
      maxOutputTokens,
      headroomSafetyTokens,
    });
    return { estimate, context, beforeHistory, historyBlock };
  };

  let { estimate, context, beforeHistory, historyBlock } = recompute();

  if (includedLines.length && context.safeRemainingForReply < thresholds.triggerTokens) {
    // Avoid rebuilding the whole prompt once per removed message in long chats.
    const { included, dropped } = compactSessionLines(historyLines, lines =>
      recompute(lines).context.safeRemainingForReply >= thresholds.targetTokens
    );
    includedLines = included;
    droppedMessages = dropped.length;
    ({ estimate, context, beforeHistory, historyBlock } = recompute());

    const summaryBudget = context.safeRemainingForReply - thresholds.targetTokens;
    if (droppedMessages > 6 && summaryBudget >= 8) {
      // Reserve space for the separator and verify the result against the actual template.
      summaryText = buildSummaryFromDropped(dropped, Math.min(6400, summaryBudget * 4 - 2));
      const summarized = recompute();
      if (summaryText && summarized.context.safeRemainingForReply >= thresholds.targetTokens) {
        summaryInserted = true;
        ({ estimate, context, beforeHistory, historyBlock } = summarized);
      }
    }
  }

  if (context.safeRemainingForReply < 0 && includedLines.length === 0) {
    throw new Error(
      'Prompt is too large for the selected model context window. Reduce attachments or shorten your message.'
    );
  }

  const trimmed = droppedMessages > 0;
  const isMajorCompaction = droppedMessages > 30 || (summaryInserted && droppedMessages > 12);
  const shouldResetSession = isMajorCompaction;

  // Optional reconciliation hint: if provider usage/counters exist later, we'll log them.
  // Also "warm" API key fetch so we can fail early if provider isn't configured.
  if ((params.requireApiKey ?? true) && provider !== 'ollama' && !isPlan(provider)) {
    void (await getApiKey(provider));
  }

  return {
    provider,
    model: modelEntry.fullId,
    // Reserve context for history on every turn. Only replay it if starting a fresh
    // session (including recovery); native continuations already contain it.
    systemPromptAppend: [beforeHistory, historyBlock].filter(Boolean).join('\n\n'),
    resumeSystemPromptAppend: beforeHistory,
    requiresBrowser,
    selectedSkillIds: skillsBundle.selectedSkillIds,
    estimate,
    context,
    droppedMessages,
    trimmed,
    shouldResetSession,
    summaryInserted,
  };
}
