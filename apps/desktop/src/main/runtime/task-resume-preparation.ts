import type { TaskConfig } from '@accomplish/shared';
import { composeAgentSystemPromptAppend, resolveSelectedModelForTask, type AgentContext } from '../services/agent-context';
import { buildMemoryFlushPrompt } from '../services/memory';
import { preparePayloadForSend } from '../services/context/prepare-payload';
import { getRuntimeSpeedMode } from '../services/task-intent';
import { buildOpenCodeSessionResetMessage, guardCorruptSessionRecovery, inspectOpenCodeSessionIntegrity, prepareRunnerSession } from '../opencode/session-integrity';
import { getMiniMaxHistoricalImageSessionResetReason } from '../services/context/image-history-policy';
import {
  appendAgenticLoopProtocol,
  applyTaskHookInputPatch,
  buildRetrievedAttachmentText,
  joinPromptParts,
  resolveAgenticLoopConfig,
  shouldRunMemoryFlushFromContext,
} from './task-execution-preparation';

type ExistingTaskSnapshot = {
  id?: string;
  workingDirectory?: string;
  chatDelivery?: TaskConfig['chatDelivery'];
  result?: import('@accomplish/shared').TaskResult;
  buildMode?: boolean;
  buildBudgetScopeId?: string;
  buildBaselineId?: string;
  buildRequestId?: string;
  agentId?: string;
  sessionId?: string;
  sessionFilePath?: string;
  messages?: import('@accomplish/shared').TaskMessage[];
  attachedFiles?: string[];
  privacyMode?: 'normal' | 'incognito';
  memoryFlushCount?: number;
  usageProjectId?: string | null;
  miniMaxHistoricalImageSessionResetAt?: string;
};

export async function prepareResumeTaskExecution(params: {
  agentContext: AgentContext;
  taskId: string;
  validatedPrompt: string;
  effectivePrompt: string;
  validatedSessionId: string;
  sessionFilePath: string;
  hookInputPatch?: Record<string, unknown>;
  existingTask?: ExistingTaskSnapshot;
  allowMemoryFlush?: boolean;
  gatewayConversation?: boolean;
  hookSystemPromptAppend?: string;
  resume?: {
    workingDirectory?: string;
    attachedFiles?: string[];
    privacyMode?: 'normal' | 'incognito';
    requiresBrowser?: boolean;
    buildMode?: boolean;
    buildWorkspaceRelativePath?: string;
    buildBudgetScopeId?: string;
    buildBaselineId?: string;
    buildDeliverables?: TaskConfig['buildDeliverables'];
    chatDelivery?: TaskConfig['chatDelivery'];
    resumeChatDelivery?: boolean;
    toolsetOverrideIds?: import('@accomplish/shared').ToolsetId[];
    deferredToolDiscoveryOverride?: boolean;
  };
  options?: {
    internal?: {
      suppressAgenticLoop?: boolean;
    };
  };
}): Promise<{
  prepared: Awaited<ReturnType<typeof preparePayloadForSend>>;
  validatedConfig: TaskConfig;
  shouldFlush: boolean;
  sessionResetReason?: string;
}> {
  const patchedResumeConfig = applyTaskHookInputPatch(
    {
      prompt: params.validatedPrompt,
      workingDirectory: (params.resume?.resumeChatDelivery ? params.existingTask?.workingDirectory : params.resume?.workingDirectory)?.trim() || undefined,
      attachedFiles: Array.isArray(params.resume?.attachedFiles) ? params.resume?.attachedFiles : undefined,
      privacyMode:
        params.resume?.privacyMode === 'normal' || params.resume?.privacyMode === 'incognito'
          ? params.resume.privacyMode
          : params.existingTask?.privacyMode,
      requiresBrowser: params.resume?.requiresBrowser,
      buildMode: params.existingTask?.buildMode || params.resume?.buildMode || undefined,
      buildBudgetScopeId: params.existingTask?.buildBudgetScopeId ?? params.resume?.buildBudgetScopeId,
      buildBaselineId: params.resume?.buildMode ? params.resume.buildBaselineId : (params.resume?.buildBaselineId ?? params.existingTask?.buildBaselineId),
      buildDeliverables: params.resume?.buildDeliverables,
      chatDelivery: params.resume?.resumeChatDelivery ? params.existingTask?.chatDelivery : params.resume?.chatDelivery,
      resumeChatDelivery: params.resume?.resumeChatDelivery,
      buildWorkspaceRelativePath: params.resume?.buildWorkspaceRelativePath,
      toolsetOverrideIds: params.resume?.toolsetOverrideIds,
      deferredToolDiscoveryOverride: params.resume?.deferredToolDiscoveryOverride,
    },
    params.hookInputPatch
  );

  const resumeWorkingDirectory = (patchedResumeConfig.workingDirectory ?? '').trim() || undefined;
  const resumeAttachedFiles = Array.isArray(patchedResumeConfig.attachedFiles)
    ? patchedResumeConfig.attachedFiles
        .filter((filePath): filePath is string => typeof filePath === 'string' && filePath.trim().length > 0)
        .map((filePath) => filePath.trim())
        .slice(0, 20)
    : [];
  const effectivePrivacyMode = patchedResumeConfig.privacyMode;
  const workingDirectory = resumeWorkingDirectory || params.agentContext.workspaceRoot || undefined;

  const loopConfig = resolveAgenticLoopConfig(params.agentContext.agent, params.options);
  const rawBaseSystemPromptAppendNoFlush = appendAgenticLoopProtocol(
    composeAgentSystemPromptAppend({
      agent: params.agentContext.agent,
      agentSystemPromptAppend: params.agentContext.systemPromptAppend,
    }),
    loopConfig.enabled
  );
  const baseSystemPromptAppendNoFlush =
    joinPromptParts(rawBaseSystemPromptAppendNoFlush, params.hookSystemPromptAppend)
    || rawBaseSystemPromptAppendNoFlush;

  const canFlush = effectivePrivacyMode !== 'incognito' && params.allowMemoryFlush && (params.existingTask?.memoryFlushCount ?? 0) < 1;
  const sameInput = !resumeAttachedFiles.length && params.validatedPrompt === params.effectivePrompt;
  const preflight = canFlush ? await preparePayloadForSend({
    agentId: params.agentContext.agentId,
    taskId: params.taskId,
    sessionFilePath: params.sessionFilePath,
    privacyMode: effectivePrivacyMode,
    gatewayConversation: params.gatewayConversation,
    userMessage: params.validatedPrompt,
    baseSystemPromptAppend: baseSystemPromptAppendNoFlush,
    toolsetOverrideIds: patchedResumeConfig.toolsetOverrideIds,
    deferredToolDiscoveryOverride: patchedResumeConfig.deferredToolDiscoveryOverride,
    requireApiKey: sameInput,
    requiresBrowser: patchedResumeConfig.requiresBrowser,
    compactionMode: 'unsafeOnly',
    buildMode: patchedResumeConfig.buildMode === true,
  }) : null;
  const shouldFlush = preflight !== null && shouldRunMemoryFlushFromContext({
    memoryFlushCount: params.existingTask?.memoryFlushCount,
    contextLimitTokens: preflight.context.contextLimitTokens,
    usedPct: preflight.context.usedPct,
    safeRemainingForReply: preflight.context.safeRemainingForReply,
  });
  const flushPrompt = shouldFlush ? buildMemoryFlushPrompt() : '';

  const baseSystemPromptAppend = [baseSystemPromptAppendNoFlush, flushPrompt]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join('\n\n');

  const retrievedText = await buildRetrievedAttachmentText(resumeAttachedFiles);
  // Without a flush or an unsafe trim, the original history already fits
  // the preemptive threshold. Avoid reading and formatting everything twice.
  const reusable = sameInput && !shouldFlush && !preflight?.trimmed ? preflight : null;
  const prepared = reusable ?? await preparePayloadForSend({
    agentId: params.agentContext.agentId,
    taskId: params.taskId,
    sessionFilePath: params.sessionFilePath,
    privacyMode: effectivePrivacyMode,
    gatewayConversation: params.gatewayConversation,
    userMessage: params.effectivePrompt,
    retrievedText,
    baseSystemPromptAppend,
    toolsetOverrideIds: patchedResumeConfig.toolsetOverrideIds,
    deferredToolDiscoveryOverride: patchedResumeConfig.deferredToolDiscoveryOverride,
    requireApiKey: true,
    requiresBrowser: patchedResumeConfig.requiresBrowser,
    compactionMode: shouldFlush ? 'unsafeOnly' : 'preemptive',
    buildMode: patchedResumeConfig.buildMode === true,
  });
  const runnerModel = resolveSelectedModelForTask(params.taskId, params.agentContext.agentId);
  const sessionIntegrity = effectivePrivacyMode === 'incognito' ? { healthy: true, issues: [] } : inspectOpenCodeSessionIntegrity(params.validatedSessionId, runnerModel?.provider, workingDirectory);
  const sessionResetReason = sessionIntegrity.healthy
    ? getMiniMaxHistoricalImageSessionResetReason({
        selectedModel: runnerModel,
        prompt: params.effectivePrompt,
        currentAttachedFiles: resumeAttachedFiles,
        sessionId: params.validatedSessionId,
        sessionFilePath: params.sessionFilePath,
        task: params.existingTask,
      })
    : buildOpenCodeSessionResetMessage(sessionIntegrity.issues);

  const validatedConfig: TaskConfig = {
    prompt: params.effectivePrompt,
    sessionId: params.validatedSessionId,
    taskId: params.taskId,
    agentId: params.agentContext.agentId,
    workingDirectory,
    attachedFiles: resumeAttachedFiles.length > 0 ? resumeAttachedFiles : undefined,
    privacyMode: effectivePrivacyMode,
    usageProjectId: params.existingTask?.usageProjectId ?? null,
    systemPromptAppend: prepared.systemPromptAppend,
    resumeSystemPromptAppend: prepared.resumeSystemPromptAppend,
    toolsetOverrideIds: patchedResumeConfig.toolsetOverrideIds,
    deferredToolDiscoveryOverride: patchedResumeConfig.deferredToolDiscoveryOverride,
    requiresBrowser: prepared.requiresBrowser,
    buildMode: patchedResumeConfig.buildMode === true ? true : undefined,
    buildWorkspaceRelativePath: patchedResumeConfig.buildWorkspaceRelativePath,
    buildBudgetScopeId: patchedResumeConfig.buildBudgetScopeId,
    buildBaselineId: patchedResumeConfig.buildBaselineId,
    buildRequestId: params.existingTask?.buildRequestId,
    buildDeliverables: patchedResumeConfig.buildDeliverables,
    chatDelivery: patchedResumeConfig.chatDelivery,
    resumeChatDelivery: patchedResumeConfig.resumeChatDelivery,
    speedMode: getRuntimeSpeedMode(),
  };

  if (!sessionIntegrity.healthy) guardCorruptSessionRecovery(validatedConfig, params.validatedSessionId, sessionIntegrity.issues, params.existingTask,
    params.validatedPrompt, !params.options?.internal);
  prepareRunnerSession(validatedConfig, params.existingTask, Boolean(prepared.shouldResetSession || sessionResetReason || sessionIntegrity.replayHistory));

  return {
    prepared,
    validatedConfig,
    shouldFlush,
    sessionResetReason: validatedConfig.recoveryHold ? undefined : sessionResetReason,
  };
}
