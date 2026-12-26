import { getTaskCost } from '../../store/tokenUsage';
import { getBuildTokenBudget } from '../build-mode/token-budget';
import { recordedBuilds } from '../harness-lab/recorded-builds';
import { assignedAttachments, assignmentContextIds, coversToolsets, directAssignmentReason, normalizeAssignment, rankSpecialists } from './subagent-assignment';
import { createSubagentWorktree } from './subagent-worktree';
import { checkRunPrerequisites, normalizePrerequisites } from './subagent-dependencies';
import { normalizeOwnedPaths, findOwnershipConflicts, ownershipPrompt } from './subagent-ownership';
import crypto from 'node:crypto';
import path from 'node:path';
import type { SelectedModel, SubagentExecutionPolicy, SubagentInheritedContext, SubagentRunRecord, SubagentSharedContext, SubagentSpawnMode, SubagentSpawnRequest, SubagentSpawnResult, TaskResult, ToolsetId } from '@accomplish/shared';
import { getAgent, listAgents } from '../../store/agents';
import { getOllamaConfig } from '../../store/appSettings';
import { getGatewaySessionByTaskId, patchGatewaySession, upsertGatewaySession } from '../../store/gatewaySessions';
import { getTask } from '../../store/taskHistory';
import { buildRoutingReason } from './build-delegation';
import { countActiveSubagentRuns, getSubagentRun, listSubagentRuns, patchSubagentRun, registerSubagentRun } from '../../store/subagentRegistry';
import { clearTaskModelOverride, setTaskModelOverride } from '../../store/taskModelOverrides';
import { hasActiveAgentEngineTask, injectAgentEngineTaskMessage, isAgentEngineTaskQueued, resolveAgentEngineKnownSessionId, resumeAgentEngineTask, startAgentEngineTask } from '../../runtime/agent-engine';
import { resolveSelectedModelForAgent, resolveSelectedModelForTask } from '../agent-context';
import {
  filterToolsetIdsForOllamaToolMode,
  mergeToolsetIds,
  resolveRuntimeToolsetIds,
  resolveToolDiscoveryRuntimeMetadata,
} from '../toolsets';
import { appendSubagentProgressEvent, syncSubagentRunSupervisor } from './subagent-supervisor';
import { captureOutputBaselines, expectedOutputPrompt, normalizeExpectedOutputs, verifySubagentOutputs } from './subagent-output-evidence';
import { findSiblingEvidenceConflicts } from './subagent-evidence-conflicts';
import { captureSubagentBuildHandoffBaseline, generateSubagentBuildHandoffBundle } from './subagent-build-handoff';
import { resolveAgentWorkspaceRoot } from '../build-mode/file-service';
import { sharedWorkspaceCheckpoint } from '../build-mode/workspace-checkpoint';
import {
  buildSubagentSharedContext,
  formatInheritedToolContextForPrompt,
  formatSubagentSharedContextForPrompt,
} from './subagent-shared-context';

const SUBAGENT_RELAY_MAX_CHARS = 12000;
const SUBAGENT_REPORT_STORE_MAX_CHARS = 50000;
const SUBAGENT_RELAY_FLUSH_ATTEMPTS = 12;
const SUBAGENT_RELAY_FLUSH_INTERVAL_MS = 250;

type SpawnSubagentContext = {
  parentTaskId: string;
  parentAgentId: string;
  parentRunId?: string;
  parentSessionKey?: string;
};

function createRelayMessageId(): string {
  return `subagent_msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function truncateSubagentReport(report: string, maxChars: number): { text: string; truncated: boolean } {
  const normalized = String(report || '').trim();
  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false };
  }
  return {
    text: `${normalized.slice(0, maxChars)}…`,
    truncated: true,
  };
}

function readLatestChildAssistantReport(childTaskId: string, childAgentId: string, since?: string): string {
  const childTask = getTask(childTaskId, childAgentId);
  const assistantMessages = childTask?.messages.filter((message) => message.type === 'assistant' && (!since || Date.parse(message.timestamp) >= Date.parse(since))) ?? [];
  return assistantMessages[assistantMessages.length - 1]?.content?.trim() || '';
}

async function waitForChildAssistantReport(childTaskId: string, childAgentId: string, since?: string): Promise<string> {
  for (let attempt = 0; attempt < SUBAGENT_RELAY_FLUSH_ATTEMPTS; attempt += 1) {
    const latest = readLatestChildAssistantReport(childTaskId, childAgentId, since);
    if (latest) return latest;
    await sleep(SUBAGENT_RELAY_FLUSH_INTERVAL_MS);
  }
  return '';
}

function summarizeChildTask(parentTaskId: string, run: SubagentRunRecord): string {
  const report = run.finalReport?.trim() || readLatestChildAssistantReport(run.childTaskId, run.childAgentId, run.lastResumedAt || run.createdAt);
  if (!report) {
    return [
      `Subagent finished for parent task ${parentTaskId}, but no final report text was captured.`,
      'Open the subagent transcript from Background work to inspect the child run.',
    ].join('\n');
  }
  const truncated = truncateSubagentReport(report, SUBAGENT_RELAY_MAX_CHARS);
  return truncated.truncated
    ? `${truncated.text}\n\n[Relay note: this subagent report was shortened to ${SUBAGENT_RELAY_MAX_CHARS.toLocaleString()} characters. Open the subagent transcript for the full report.]`
    : truncated.text;
}

function isLikelyBuildTask(parentTask: ReturnType<typeof getTask>): boolean {
  return parentTask?.buildMode === true || String(parentTask?.prompt || '').trim().startsWith('Build Mode goal:');
}

function deriveBuildWorkspaceRelativePath(parentTask: ReturnType<typeof getTask>, parentAgentId: string): string | undefined {
  if (parentTask?.buildWorkspaceRelativePath) return parentTask.buildWorkspaceRelativePath;
  if (!parentTask?.workingDirectory) return undefined;
  try {
    const workspaceRoot = resolveAgentWorkspaceRoot(parentAgentId);
    const relative = path.relative(workspaceRoot, parentTask.workingDirectory);
    if (!relative || relative === '') return '.';
    if (relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
    return relative;
  } catch {
    return undefined;
  }
}

function resolveInheritedContext(parentTaskId: string, parentAgentId: string) {
  const parentTask = getTask(parentTaskId);
  const buildMode = isLikelyBuildTask(parentTask);
  return {
    workingDirectory: parentTask?.workingDirectory,
    attachedFiles: Array.isArray(parentTask?.attachedFiles) ? parentTask.attachedFiles.filter(Boolean).slice(0, 20) : undefined,
    privacyMode: parentTask?.privacyMode ?? 'normal',
    buildMode,
    buildBudgetScopeId: buildMode ? (parentTask?.buildBudgetScopeId ?? parentTaskId) : undefined,
    buildWorkspaceRelativePath: buildMode ? deriveBuildWorkspaceRelativePath(parentTask, parentAgentId) : undefined,
  } as const;
}

function applyInheritancePolicy(parentAgentId: string, inheritedContext: ReturnType<typeof resolveInheritedContext>) {
  const parentAgent = getAgent(parentAgentId);
  return {
    workingDirectory: parentAgent?.subagentInheritWorkingDirectory === false ? undefined : inheritedContext.workingDirectory,
    attachedFiles: parentAgent?.subagentInheritAttachedFiles === false ? undefined : inheritedContext.attachedFiles,
    privacyMode: inheritedContext.privacyMode,
    buildMode: inheritedContext.buildMode,
    buildBudgetScopeId: inheritedContext.buildBudgetScopeId,
    buildWorkspaceRelativePath: inheritedContext.buildWorkspaceRelativePath,
  } as const;
}

function isOllamaBuiltInMcpMode(value: unknown): boolean {
  return value === 'desktop' || value === 'full';
}

function resolveAgentToolRuntime(params: {
  agentId: string;
  taskId?: string;
  buildMode?: boolean;
  modelOverride?: SelectedModel | null;
}) {
  const agent = getAgent(params.agentId);
  const selectedModel = params.modelOverride ?? resolveSelectedModelForAgent(params.agentId);
  const ollamaConfig = getOllamaConfig();
  const localModel = selectedModel?.provider === 'ollama';
  const ollamaToolMode = ollamaConfig?.toolMode;
  const buildRuntimeToolsEnabled = Boolean(params.buildMode && (!localModel || isOllamaBuiltInMcpMode(ollamaToolMode)));
  const configured = resolveRuntimeToolsetIds({
    agentToolsetIds: agent?.toolsetIds,
    localModel,
    ollamaToolMode,
    ollamaToolsetIds: ollamaConfig?.toolsetIds,
    buildRuntimeToolsEnabled,
  });
  const toolsetIds = localModel ? filterToolsetIdsForOllamaToolMode(configured, ollamaToolMode) : configured;
  const runtime = resolveToolDiscoveryRuntimeMetadata({
    agentId: params.agentId,
    taskId: params.taskId,
    deferredToolDiscoveryEnabled: agent?.deferredToolDiscoveryEnabled,
    requestedToolsetIds: toolsetIds,
  });
  return { agent, selectedModel, localModel, ollamaToolMode, toolsetIds, runtime };
}

function resolveInheritedToolContext(params: {
  parentAgentId: string;
  parentTaskId: string;
  childAgentId: string;
  childTaskId: string;
  requestedModel?: SelectedModel | null;
  baseInheritedContext: ReturnType<typeof applyInheritancePolicy>;
}): Pick<SubagentInheritedContext, 'toolsetIds' | 'deferredToolDiscoveryEnabled' | 'enabledToolsetIds' | 'availableToolsetIds' | 'inheritedToolsetIds'> {
  const parentRuntime = resolveAgentToolRuntime({
    agentId: params.parentAgentId,
    taskId: params.parentTaskId,
    buildMode: params.baseInheritedContext.buildMode,
  });
  const childRuntime = resolveAgentToolRuntime({
    agentId: params.childAgentId,
    taskId: params.childTaskId,
    buildMode: params.baseInheritedContext.buildMode,
    modelOverride: params.requestedModel,
  });
  const parentEnabledForChild = childRuntime.localModel
    ? filterToolsetIdsForOllamaToolMode(parentRuntime.runtime.enabledToolsetIds, childRuntime.ollamaToolMode)
    : parentRuntime.runtime.enabledToolsetIds;
  const requestedToolsetIds = mergeToolsetIds(childRuntime.toolsetIds, parentEnabledForChild);
  const deferredToolDiscoveryEnabled = Boolean(
    parentRuntime.runtime.mode === 'deferred'
    || childRuntime.agent?.deferredToolDiscoveryEnabled
  );
  const effectiveRuntime = resolveToolDiscoveryRuntimeMetadata({
    agentId: params.childAgentId,
    taskId: params.childTaskId,
    deferredToolDiscoveryEnabled,
    requestedToolsetIds,
    initialToolsetIds: requestedToolsetIds,
  });
  return {
    toolsetIds: requestedToolsetIds,
    deferredToolDiscoveryEnabled,
    enabledToolsetIds: effectiveRuntime.enabledToolsetIds,
    availableToolsetIds: effectiveRuntime.availableToolsetIds,
    inheritedToolsetIds: parentEnabledForChild,
  };
}

function buildSubagentSystemPromptAppend(params: {
  label?: string;
  inheritedContext: SubagentInheritedContext;
  sharedContext?: SubagentSharedContext;
  replacing?: boolean;
}): string {
  return [
    params.label?.trim()
      ? `You are working as a spawned helper agent.\nLabel: ${params.label.trim()}`
      : 'You are working as a spawned helper agent.',
    formatInheritedToolContextForPrompt(params.inheritedContext),
    formatSubagentSharedContextForPrompt(params.sharedContext),
    'Your final answer is relayed back to the parent agent. Include the key findings, sources, decisions, and any output the parent needs.',
    'When your work has meaningful milestones, call subagent_progress with a short factual update. Do not call it for every small thought.',
    'If a source returns 403, 404, Cloudflare, captcha, login-wall, or other repeated access failure, call subagent_progress with type "blocked" and name the source/status. Do not retry the same source more than once; switch to official pages, vendor docs, public forums, Reddit, search snippets, or dev-browser/browser inspection when available.',
    'For research tasks, prefer dev-browser/browser inspection when raw webfetch is blocked or returns Cloudflare/login-wall content.',
    'If you are blocked, call subagent_progress with type "blocked" and explain what is blocking you and what fallback you will try.',
    'Finish with a structured final report: Findings, Sources used, Blocked sources, Confidence, Gaps, Recommended next step.',
    params.replacing
      ? 'You are replacing a previous child run. Avoid repeating the previous stuck behavior and use any partial findings provided in the prompt.'
      : '',
  ].filter(Boolean).join('\n');
}

function buildSubagentResumePrompt(task: string, inheritedContext: SubagentInheritedContext, sharedContext?: SubagentSharedContext): string {
  return [
    formatInheritedToolContextForPrompt(inheritedContext),
    formatSubagentSharedContextForPrompt(sharedContext),
    task.trim(),
  ].filter(Boolean).join('\n\n');
}

function inheritedRequiresBrowser(inheritedContext: Pick<SubagentInheritedContext, 'enabledToolsetIds' | 'toolsetIds'>): boolean {
  const ids = new Set<ToolsetId>([...(inheritedContext.enabledToolsetIds || []), ...(inheritedContext.toolsetIds || [])]);
  return ids.has('research') || ids.has('desktop_full') || ids.has('build_runtime');
}

async function captureBuildHandoffForRun(params: {
  request: SubagentSpawnRequest;
  parentAgentId: string;
  inheritedContext: ReturnType<typeof applyInheritancePolicy>;
}) {
  if (params.request.buildHandoff) return params.request.buildHandoff;
  if (!params.inheritedContext.buildMode || !params.inheritedContext.buildWorkspaceRelativePath) return undefined;
  return captureSubagentBuildHandoffBaseline({
    workspaceAgentId: params.parentAgentId,
    workspaceRelativePath: params.inheritedContext.buildWorkspaceRelativePath,
    reason: params.request.replacesRunId
      ? 'Captured for replacement Build subagent.'
      : 'Captured before Build subagent started.',
  });
}

function buildPersistentSubagentKey(parentTaskId: string, childAgentId: string, label?: string): string {
  const normalizedLabel = (label ?? '').trim().toLowerCase();
  return [parentTaskId.trim().toLowerCase(), childAgentId.trim().toLowerCase(), normalizedLabel].join('::');
}

function resolveSubagentMode(request: SubagentSpawnRequest, parentAgentId: string): SubagentSpawnMode {
  const parentAgent = getAgent(parentAgentId);
  if (request.mode === 'session' || request.mode === 'run') return request.mode;
  return parentAgent?.subagentDefaultMode === 'session' ? 'session' : 'run';
}

function getAvailableSubagentTargets(parentAgentId: string) {
  const parentAgent = getAgent(parentAgentId);
  if (!parentAgent) return [];
  const allowed = parentAgent.subagentAllowedAgentIds ?? [];
  const allowedSet = new Set(allowed.map((id) => id.trim().toLowerCase()).filter(Boolean));
  const agents = listAgents();
  const targets = allowedSet.size > 0
    ? agents.filter((agent) => allowedSet.has(agent.id))
    : agents;
  return targets.map((agent) => ({
    id: agent.id,
    name: agent.name,
    roleName: agent.roleName,
  }));
}

function resolveTargetAgentId(requestedTarget: string | undefined, parentAgentId: string): {
  targetAgentId?: string;
  availableTargets: ReturnType<typeof getAvailableSubagentTargets>;
  error?: string;
} {
  const availableTargets = getAvailableSubagentTargets(parentAgentId);
  const raw = (requestedTarget ?? '').trim().toLowerCase();
  if (raw) {
    const exact = availableTargets.find((agent) =>
      agent.id.toLowerCase() === raw || agent.name.trim().toLowerCase() === raw
    );
    if (exact) return { targetAgentId: exact.id, availableTargets };

    const partial = availableTargets.filter((agent) =>
      agent.id.toLowerCase().includes(raw) || agent.name.trim().toLowerCase().includes(raw)
    );
    if (partial.length === 1 && partial[0]) {
      return { targetAgentId: partial[0].id, availableTargets };
    }

    return {
      availableTargets,
      error: availableTargets.length
        ? `Target agent "${requestedTarget}" was not found. Use one of: ${availableTargets.map((agent) => `${agent.name} (${agent.id})`).join(', ')}.`
        : 'No subagent targets are available for this parent agent.',
    };
  }

  const parentAsTarget = availableTargets.find((agent) => agent.id === parentAgentId);
  const defaultTarget = parentAsTarget ?? availableTargets[0];
  if (defaultTarget) {
    return { targetAgentId: defaultTarget.id, availableTargets };
  }
  return {
    availableTargets,
    error: 'No subagent targets are available for this parent agent.',
  };
}

function buildExecutionPolicy(params: {
  parentAgentId: string;
  mode: SubagentSpawnMode;
  runTimeoutMs?: number;
}): SubagentExecutionPolicy {
  const parentAgent = getAgent(params.parentAgentId);
  return {
    inheritedFromAgentId: params.parentAgentId,
    maxChildren: parentAgent?.subagentMaxChildren ?? 3,
    maxDepth: parentAgent?.subagentMaxDepth ?? 1,
    runTimeoutMs: Math.max(15_000, params.runTimeoutMs ?? parentAgent?.subagentRunTimeoutMs ?? 20 * 60 * 1000),
    autoRelayCompletions: parentAgent?.subagentAutoRelayCompletions ?? true,
    mode: params.mode,
  };
}

function resolveKnownSessionId(run: SubagentRunRecord): string | undefined {
  return resolveAgentEngineKnownSessionId(run.childTaskId, run.childAgentId, run.sessionId);
}

function findReusableSessionRun(params: {
  parentTaskId: string;
  childAgentId: string;
  label?: string;
}): SubagentRunRecord | undefined {
  const persistentKey = buildPersistentSubagentKey(params.parentTaskId, params.childAgentId, params.label);
  const siblings = listSubagentRuns(params.parentTaskId);
  return siblings.find((run) => (
    run.mode === 'session'
    && !run.assignment
    && (run.status === 'done' || run.status === 'error')
    && !run.archivedAt && !run.closedAt && !run.stoppedBy && !run.parentTakeover
    && !run.pendingAssignment
    && !run.dependsOnRunIds?.length
    && !siblings.some(other => other.dependsOnRunIds?.includes(run.runId))
    && run.childAgentId === params.childAgentId
    && run.persistentKey === persistentKey
  ));
}

function resolveParentDepth(taskId: string, agentId: string, maxDepth: number): number {
  let depth = 1;
  let currentTaskId: string | undefined = taskId;
  let currentAgentId: string | undefined = agentId;
  const seen = new Set<string>();

  while (currentTaskId && currentAgentId) {
    const key = `${currentAgentId}:${currentTaskId}`;
    if (seen.has(key)) return Number.POSITIVE_INFINITY;
    seen.add(key);
    const task = getTask(currentTaskId, currentAgentId);
    const parentTaskId: string | undefined = task?.parentTaskId?.trim();
    if (!parentTaskId) break;
    depth += 1;
    currentTaskId = parentTaskId;
    currentAgentId = getTask(parentTaskId)?.agentId;
    if (!currentAgentId) return Number.POSITIVE_INFINITY;
    maxDepth = Math.min(maxDepth, getAgent(currentAgentId)?.subagentMaxDepth ?? 1);
    if (depth > maxDepth) return Number.POSITIVE_INFINITY;
  }

  return depth;
}

function relaySubagentCompletionToParent(run: SubagentRunRecord): void {
  const content = [
    `Subagent ${run.childAgentId}${run.label ? ` (${run.label})` : ''} ${run.resultStatus === 'success' ? 'completed' : 'has unfinished work'}.`,
    `Status: ${run.resultStatus || 'success'}`,
    `Session: ${run.childSessionKey}`,
    ...(run.resultBundle?.evidenceIssues ?? []),
    ...(run.error ? [run.error] : []),
    '',
    summarizeChildTask(run.parentTaskId, run),
  ].join('\n');
  injectAgentEngineTaskMessage(
    run.parentTaskId,
    {
      id: createRelayMessageId(),
      type: 'assistant',
      content,
      timestamp: new Date().toISOString(),
    },
    { sessionLogContent: content }
  );
}

export function attachTrackedSubagentCompletion(params: {
  runId: string;
  parentAgentId: string;
  completion: Promise<TaskResult>;
}): void {
  const parentAgent = getAgent(params.parentAgentId);
  const trackedGeneration = getSubagentRun(params.runId)?.lastResumedAt;
  void params.completion
    .then(async (completion) => {
      const current = getSubagentRun(params.runId);
      if (!current || current.closedAt || current.stoppedBy || current.lastResumedAt !== trackedGeneration) return;
      const sessionId = completion.sessionId || resolveAgentEngineKnownSessionId(current.childTaskId, current.childAgentId, current.sessionId);
      const completedAt = new Date().toISOString();
      const report = await waitForChildAssistantReport(current.childTaskId, current.childAgentId, current.lastResumedAt || current.createdAt);
      if (getSubagentRun(params.runId)?.lastResumedAt !== trackedGeneration || getSubagentRun(params.runId)?.closedAt || getSubagentRun(params.runId)?.stoppedBy) return;
      const finalBuildHandoff = current.buildHandoff ? await generateSubagentBuildHandoffBundle(current, 'Final child change review') : undefined;
      if (getSubagentRun(params.runId)?.lastResumedAt !== trackedGeneration || getSubagentRun(params.runId)?.closedAt || getSubagentRun(params.runId)?.stoppedBy) return;
      const stored = report
        ? truncateSubagentReport(report, SUBAGENT_REPORT_STORE_MAX_CHARS)
        : null;
      const evidence = current.expectedOutputs?.length ? await verifySubagentOutputs(current, report,
        getTask(current.childTaskId, current.childAgentId)?.messages ?? [], completedAt) : undefined;
      if (getSubagentRun(params.runId)?.lastResumedAt !== trackedGeneration || getSubagentRun(params.runId)?.closedAt || getSubagentRun(params.runId)?.stoppedBy) return;
      const missing = evidence?.missingExpectedOutputIds ?? [];
      const unexpected = finalBuildHandoff?.unassignedChangedPaths ?? [];
      const needsOwnershipReview = !!current.ownedPaths?.length && !!current.inheritedContext?.buildMode && !finalBuildHandoff?.baselineAvailable;
      const conflicts = evidence && completion.status === 'success' ? findSiblingEvidenceConflicts({ ...current, resultBundle: evidence, completedAt },
        listSubagentRuns(current.parentTaskId, { includeArchived: true })) : [];
      for (const conflict of conflicts) {
        patchSubagentRun(conflict.runId, { resultDelivery: { state: 'ready', updatedAt: completedAt, reviewRequested: true, error: conflict.detail } });
      }
      const issues = [missing.length ? 'Missing required outputs: ' + missing.join(', ') : '',
        unexpected.length ? 'Review changes outside the file assignment: ' + unexpected.join(', ') : '',
        needsOwnershipReview ? 'The file ownership baseline is unavailable. Review this assignment before integration.' : '',
        ...conflicts.map(conflict => conflict.detail), completion.error].filter(Boolean).join('\n');
      const resultStatus = completion.status === 'success' && issues ? 'interrupted' : completion.status;
      const next = patchSubagentRun(params.runId, {
        status: resultStatus === 'success' ? 'done' : 'error',
        lifecycle: 'finished',
        ...getTaskCost(current.childTaskId),
        ...(finalBuildHandoff ? { buildHandoff: finalBuildHandoff } : {}),
        resultDelivery: { state: 'ready', updatedAt: completedAt, ...(issues && { error: issues, reviewRequested: true }) },
        resultStatus,
        error: issues || undefined,
        ...(evidence && { resultBundle: evidence }),
        sessionId,
        sessionState: sessionId ? 'ready' : (current?.sessionState ?? 'missing'),
        completedAt,
        finalReport: stored?.text,
        finalReportTruncated: stored?.truncated,
      });
      if (next) {
        appendSubagentProgressEvent(next.runId, {
          type: 'completed',
          title: resultStatus === 'success' ? 'Subagent completed' : 'Subagent finished with an issue',
          detail: issues || stored?.text,
          status: resultStatus === 'success' ? 'success' : 'error',
        });
        syncSubagentRunSupervisor(next.runId);
      }
      if (next?.childSessionKey && sessionId && next.inheritedContext?.privacyMode !== 'incognito') {
        patchGatewaySession(next.childSessionKey, {
          sessionId,
          taskId: next.childTaskId,
          lastPrompt: next.lastPrompt ?? next.task,
        });
      }
      if ((parentAgent?.subagentAutoRelayCompletions ?? true) && next) {
        relaySubagentCompletionToParent(next);
      }
    })
    .catch((error) => {
      if (getSubagentRun(params.runId)?.lastResumedAt !== trackedGeneration || getSubagentRun(params.runId)?.closedAt || getSubagentRun(params.runId)?.stoppedBy) return;
      const next = patchSubagentRun(params.runId, {
        lifecycle: 'finished',
        resultDelivery: { state: 'ready', updatedAt: new Date().toISOString() },
        status: 'error',
        resultStatus: 'error',
        error: error instanceof Error ? error.message : 'Subagent task failed',
        completedAt: new Date().toISOString(),
      });
      if (next) {
        appendSubagentProgressEvent(next.runId, {
          type: 'completed',
          title: 'Subagent failed',
          detail: next.error,
          status: 'error',
          recoverable: true,
        });
      }
      if ((parentAgent?.subagentAutoRelayCompletions ?? true) && next) {
        relaySubagentCompletionToParent(next);
      }
    });
}

export async function spawnSubagent(
  request: SubagentSpawnRequest,
  context: SpawnSubagentContext,
  queuedRun?: SubagentRunRecord,
): Promise<SubagentSpawnResult> {
  try { request = { ...request, assignment: normalizeAssignment(request.assignment), expectedOutputs: normalizeExpectedOutputs(request.expectedOutputs) }; }
  catch (error) { return { status: 'error', error: error instanceof Error ? error.message : 'Invalid child outputs.' }; }
  const parentAgent = getAgent(context.parentAgentId);
  if (!parentAgent?.subagentsEnabled) {
    return { status: 'forbidden', error: 'Subagents are disabled for this agent.' };
  }
  const parentTask = getTask(context.parentTaskId, context.parentAgentId);
  // Resolve at dispatch so a temporary parent override also reaches nested and queued children.
  const requestedModel = parentAgent.subagentUseParentModel
    ? resolveSelectedModelForTask(context.parentTaskId, context.parentAgentId)
    : request.model ?? parentAgent.subagentDefaultModel ?? null;
  if (parentAgent.subagentUseParentModel && !requestedModel) {
    return { status: 'direct', routingReason: 'Parent model unavailable. Keep this work in the parent instead of switching models.' };
  }
  let resolvedTarget = resolveTargetAgentId(request.targetAgentId, context.parentAgentId);
  let routingReason: string | undefined;
  if (request.assignment) {
    const stopped = !parentTask || ['cancelled', 'failed', 'interrupted'].includes(parentTask.status);
    const budget = !stopped && parentTask?.buildMode
      ? getBuildTokenBudget(parentTask.buildBudgetScopeId || context.parentTaskId) : undefined;
    const remaining = budget?.policy?.mode === 'warn' || budget?.policy?.mode === 'unlimited' ? undefined
      : budget?.policy?.mode === 'auto' ? Math.max(0, budget.policy.maximum! - budget.used - budget.reserved)
      : budget?.remaining;
    const direct = directAssignmentReason(request.assignment, request.dependsOnRunIds, remaining, stopped);
    if (direct) {
      if (!stopped && request.assignment.shape === 'simple') {
        try { recordedBuilds()?.avoidedChild(context.parentTaskId); } catch { /* Optional local recording. */ }
      }
      return { status: 'direct', routingReason: direct };
    }
    if (request.targetAgentId && !resolvedTarget.targetAgentId) return { status: 'forbidden', error: resolvedTarget.error };
    const inherited = resolveAgentToolRuntime({ agentId: context.parentAgentId, taskId: context.parentTaskId, buildMode: parentTask?.buildMode });
    const eligible = resolvedTarget.availableTargets.filter(target => !request.targetAgentId || resolvedTarget.targetAgentId === target.id);
    const candidates = eligible.map(target => {
      const child = resolveAgentToolRuntime({ agentId: target.id, buildMode: parentTask?.buildMode, modelOverride: requestedModel });
      const inheritedTools = child.localModel ? filterToolsetIdsForOllamaToolMode(inherited.runtime.enabledToolsetIds, child.ollamaToolMode) : inherited.runtime.enabledToolsetIds;
      return { ...target, description: child.agent?.description, tools: mergeToolsetIds(child.toolsetIds, inheritedTools) };
    });
    const ranked = rankSpecialists(request.assignment, request.task, candidates, context.parentAgentId);
    if (!ranked.id) {
      const required = request.assignment.requiredToolsets ?? [];
      const reason = request.targetAgentId
        ? 'The specified helper lacks required tools: ' + required.join(', ')
        : ranked.reason;
      const guidance = 'No helper started. ' + reason + '. Do not repeat this unchanged request. ';
      if (!queuedRun && !request.targetAgentId && request.isolation !== 'worktree'
          && !request.dependsOnRunIds?.length && !request.ownedPaths?.length
          && coversToolsets(inherited.runtime.enabledToolsetIds, required)) {
        return { status: 'direct', toolsetMismatch: true,
          routingReason: guidance + 'Complete the work directly using your authorized tools.' };
      }
      return {
        status: 'forbidden', toolsetMismatch: true, availableTargets: resolvedTarget.availableTargets,
        error: guidance + (request.targetAgentId ? 'If the target is optional, omit targetAgentId for automatic selection. ' : '')
          + 'Continue other permitted work. Respect isolation and dependencies. Report any remaining blocker.',
      };
    }
    routingReason = ranked.reason;
    resolvedTarget = { ...resolvedTarget, targetAgentId: ranked.id };
  }
  if (!resolvedTarget.targetAgentId) {
    return {
      status: 'error',
      error: resolvedTarget.error || 'Unable to resolve a subagent target.',
      availableTargets: resolvedTarget.availableTargets,
    };
  }
  const targetAgentId = resolvedTarget.targetAgentId;
  const targetAgent = getAgent(targetAgentId);
  if (!targetAgent) {
    return {
      status: 'error',
      error: `Target agent "${targetAgentId}" was not found.`,
      availableTargets: resolvedTarget.availableTargets,
    };
  }
  const maxDepth = parentAgent.subagentMaxDepth ?? 1;
  const parentDepth = resolveParentDepth(context.parentTaskId, context.parentAgentId, maxDepth);
  if (parentDepth > maxDepth) {
    return { status: 'forbidden', error: `Maximum subagent depth reached (${maxDepth}).` };
  }
  const allowed = parentAgent.subagentAllowedAgentIds ?? [];
  if (allowed.length > 0 && !allowed.includes(targetAgentId)) {
    return {
      status: 'forbidden',
      error: `Agent "${targetAgentId}" is not allowed for this parent agent.`,
      availableTargets: resolvedTarget.availableTargets,
    };
  }
  const mode = resolveSubagentMode(request, context.parentAgentId);
  const persistentKey = mode === 'session'
    ? buildPersistentSubagentKey(context.parentTaskId, targetAgentId, request.label)
    : undefined;
  const executionPolicy = buildExecutionPolicy({
    parentAgentId: context.parentAgentId,
    mode,
    runTimeoutMs: request.runTimeoutMs,
  });
  let baseInheritedContext = applyInheritancePolicy(
    context.parentAgentId,
    resolveInheritedContext(context.parentTaskId, context.parentAgentId),
  );
  baseInheritedContext = { ...baseInheritedContext, workingDirectory: baseInheritedContext.workingDirectory || targetAgent.workspaceRoot || undefined };
  try {
    baseInheritedContext = { ...baseInheritedContext, attachedFiles: assignedAttachments(request.assignment, baseInheritedContext.attachedFiles, baseInheritedContext.workingDirectory) };
  } catch (error) { return { status: 'forbidden', error: String(error) }; }
  const ownedPaths = normalizeOwnedPaths(request.ownedPaths);
  if (parentTask?.buildMode && !queuedRun) {
    const peers = listSubagentRuns(context.parentTaskId, { includeArchived: true })
      .filter(run => run.parentBuildRequestId === parentTask.buildRequestId);
    const reason = buildRoutingReason(request, ownedPaths, peers);
    if (reason) return { status: 'direct', routingReason: reason };
  }
  const dependencies = normalizePrerequisites(request.dependsOnRunIds);
  const contextRunIds = assignmentContextIds(request.assignment, dependencies);
  if (contextRunIds?.some(id => getSubagentRun(id)?.parentTaskId !== context.parentTaskId)) return { status: 'forbidden', error: 'The requested context must come from sibling runs of this task.' };
  const siblings = dependencies.length ? listSubagentRuns(context.parentTaskId, { includeArchived: true }) : [];
  const readiness = checkRunPrerequisites(dependencies, context.parentTaskId, siblings, queuedRun?.runId);
  if (readiness.state === 'blocked') return { status: 'forbidden', error: readiness.reason };
  if (readiness.state === 'waiting') {
    if (queuedRun) return { status: 'accepted', runId: queuedRun.runId, childTaskId: queuedRun.childTaskId, childSessionKey: queuedRun.childSessionKey };
    if (siblings.filter(run => run.pendingAssignment && !run.closedAt).length >= 32) {
      return { status: 'forbidden', error: 'There are already 32 waiting assignments for this task.' };
    }
    const now = new Date().toISOString();
    const queued: SubagentRunRecord = {
      parentBuildRequestId: parentTask?.buildRequestId,
      runId: 'subrun_' + crypto.randomUUID(), childTaskId: 'subtask_' + crypto.randomUUID(),
      childSessionKey: 'agent:' + targetAgentId + ':subagent:' + crypto.randomUUID(),
      parentTaskId: context.parentTaskId, parentAgentId: context.parentAgentId, parentRunId: context.parentRunId,
      parentSessionKey: context.parentSessionKey, childAgentId: targetAgentId, task: request.task.trim(),
      label: request.label, depth: parentDepth, mode, status: 'accepted', lifecycle: 'queued',
      dependsOnRunIds: dependencies, pendingAssignment: { ...request, targetAgentId, dependsOnRunIds: dependencies },
      ownedPaths, executionPolicy, inheritedContext: baseInheritedContext, assignment: request.assignment, routingReason, createdAt: now, updatedAt: now, queuedAt: now,
      supervisor: { state: 'waiting', notes: readiness.reason },
    };
    registerSubagentRun(queued);
    return { status: 'accepted', runId: queued.runId, childTaskId: queued.childTaskId, childSessionKey: queued.childSessionKey, targetAgentId, routingReason };
  }
  const parentCheckpoint = request.isolation === 'worktree' ? undefined : sharedWorkspaceCheckpoint(
    getTask(context.parentTaskId)?.buildBaselineId, baseInheritedContext.buildBudgetScopeId, baseInheritedContext.workingDirectory,
  );
  if (ownedPaths.length && !baseInheritedContext.workingDirectory) return { status: 'forbidden', error: 'Select a working folder before assigning files.' };
  const conflicts = findOwnershipConflicts(ownedPaths, listSubagentRuns(undefined, { includeArchived: true }), baseInheritedContext.workingDirectory);
  if (request.isolation !== 'worktree' && conflicts.length) return { status: 'forbidden', error: 'Overlapping file assignments: ' + conflicts.join('; ') };
  if (request.maxCostUsd !== undefined && (!Number.isFinite(request.maxCostUsd) || request.maxCostUsd <= 0)) {
    return { status: 'forbidden', error: 'Spending limit must be a positive USD amount.' };
  }
  executionPolicy.maxCostUsd = request.maxCostUsd;
  executionPolicy.limitAction = request.limitAction === 'stop' ? 'stop' : 'notify';
  let buildHandoff = request.isolation === 'worktree' ? undefined : await captureBuildHandoffForRun({
    request,
    parentAgentId: context.parentAgentId,
    inheritedContext: baseInheritedContext,
  });

  if (mode === 'session' && !request.assignment && !dependencies.length && request.reuseExistingSession !== false && request.isolation !== 'worktree') {
    const existingRun = findReusableSessionRun({
      parentTaskId: context.parentTaskId,
      childAgentId: targetAgentId,
      label: request.label,
    });
    const existingSessionId = existingRun ? resolveKnownSessionId(existingRun) : undefined;
    if (existingRun && existingSessionId) {
      const inheritedToolContext = resolveInheritedToolContext({
        parentAgentId: context.parentAgentId,
        parentTaskId: context.parentTaskId,
        childAgentId: targetAgentId,
        childTaskId: existingRun.childTaskId,
        requestedModel,
        baseInheritedContext,
      });
      const inheritedContext: SubagentInheritedContext = {
        ...baseInheritedContext,
        ...inheritedToolContext,
      };
      const sharedContext = buildSubagentSharedContext(context.parentTaskId, { excludeRunId: existingRun.runId });
      const resumedPrompt = buildSubagentResumePrompt(request.task.trim(), inheritedContext, sharedContext) + ownershipPrompt(ownedPaths) + expectedOutputPrompt(request.expectedOutputs);
      const expectedOutputBaselines = await captureOutputBaselines(request.expectedOutputs, inheritedContext.workingDirectory);
      const current = getSubagentRun(existingRun.runId);
      if (!current || current.closedAt || current.archivedAt || (current.status !== 'done' && current.status !== 'error')
          || hasActiveAgentEngineTask(existingRun.childTaskId) || isAgentEngineTaskQueued(existingRun.childTaskId)
          || countActiveSubagentRuns(context.parentTaskId) >= (parentAgent.subagentMaxChildren ?? 3)) {
        return { status: 'forbidden', error: 'The helper session or parent capacity changed while preparing this assignment.' };
      }
      const competing = findOwnershipConflicts(ownedPaths, listSubagentRuns(undefined, { includeArchived: true }), inheritedContext.workingDirectory, current.runId);
      if (competing.length) return { status: 'forbidden', error: 'Overlapping file assignments: ' + competing.join('; ') };
      const reuseCount = (current.reuseCount ?? 0) + 1;
      if (requestedModel) {
        setTaskModelOverride(existingRun.childTaskId, requestedModel);
      } else {
        clearTaskModelOverride(existingRun.childTaskId);
      }
      patchSubagentRun(existingRun.runId, {
        parentBuildRequestId: parentTask?.buildRequestId,
        expectedOutputBaselines,
        resultBundle: undefined,
        ownedPaths,
        lifecycle: 'starting',
        startedAt: undefined,
        queuedAt: new Date().toISOString(),
        resultDelivery: undefined,
        finalReport: undefined,
        limitReached: undefined,
        task: request.task.trim(),
        lastPrompt: resumedPrompt,
        status: 'running',
        resultStatus: undefined,
        error: undefined,
        completedAt: undefined,
        model: requestedModel,
        sessionId: existingSessionId,
        sessionState: 'ready',
        executionPolicy,
        inheritedContext,
        sharedContext,
        buildHandoff,
        lastResumedAt: new Date().toISOString(),
        reuseCount,
        expectedOutputs: request.expectedOutputs,
      });
      if (buildHandoff) {
        appendSubagentProgressEvent(existingRun.runId, {
          type: 'status',
          title: 'Build handoff baseline captured',
          detail: buildHandoff.baselineId
            ? `Baseline ${buildHandoff.baselineId} for ${buildHandoff.workspaceRelativePath}`
            : buildHandoff.baselineUnavailableReason,
          status: buildHandoff.baselineAvailable === false ? 'warning' : 'info',
        });
      }
      appendSubagentProgressEvent(existingRun.runId, {
        type: 'recovery',
        title: 'Subagent session reused',
        detail: request.task.trim(),
        status: 'running',
      });
      let resumed: Awaited<ReturnType<typeof resumeAgentEngineTask>>;
      try {
        resumed = await resumeAgentEngineTask(existingRun.childTaskId, resumedPrompt, {
          agentIdOverride: targetAgentId,
          sessionId: existingSessionId,
          options: {
            source: 'manual',
            sessionKey: existingRun.childSessionKey,
            resume: {
              workingDirectory: inheritedContext.workingDirectory,
              attachedFiles: inheritedContext.attachedFiles ? [...inheritedContext.attachedFiles] : undefined,
              privacyMode: inheritedContext.privacyMode,
              buildMode: inheritedContext.buildMode,
              buildBudgetScopeId: inheritedContext.buildBudgetScopeId,
              buildBaselineId: parentCheckpoint ?? buildHandoff?.baselineId,
              buildWorkspaceRelativePath: inheritedContext.buildWorkspaceRelativePath,
              toolsetOverrideIds: inheritedContext.toolsetIds,
              deferredToolDiscoveryOverride: inheritedContext.deferredToolDiscoveryEnabled,
            },
          },
        });
      } catch (failure) {
        const error = failure instanceof Error ? failure.message : 'Unable to resume the helper session.';
        const latest = getSubagentRun(existingRun.runId);
        if (latest?.reuseCount === reuseCount && !latest.closedAt && !latest.archivedAt && latest.status === 'running'
            && !hasActiveAgentEngineTask(existingRun.childTaskId) && !isAgentEngineTaskQueued(existingRun.childTaskId)) {
          const completedAt = new Date().toISOString();
          patchSubagentRun(existingRun.runId, { status: 'error', lifecycle: 'finished', resultStatus: 'error', completedAt, error,
            resultDelivery: { state: 'ready', updatedAt: completedAt } });
          appendSubagentProgressEvent(existingRun.runId, { type: 'completed', title: 'Helper resume failed', detail: error, status: 'error' });
        }
        return { status: 'error', error, runId: existingRun.runId, childTaskId: existingRun.childTaskId,
          childSessionKey: existingRun.childSessionKey, targetAgentId };
      }
      const afterResume = getSubagentRun(existingRun.runId);
      if (afterResume?.reuseCount !== reuseCount || afterResume.closedAt || afterResume.archivedAt || afterResume.status !== 'running') {
        return { status: 'error', error: 'The helper assignment changed during resume.', runId: existingRun.runId,
          childTaskId: existingRun.childTaskId, childSessionKey: existingRun.childSessionKey, targetAgentId };
      }
      patchSubagentRun(existingRun.runId, {
        status: resumed.task.status === 'queued' ? 'accepted' : 'running',
        lifecycle: resumed.task.status === 'queued' ? 'queued' : 'working',
        startedAt: resumed.task.status === 'queued' ? undefined : new Date().toISOString(),
      });
      attachTrackedSubagentCompletion({
        runId: existingRun.runId,
        parentAgentId: context.parentAgentId,
        completion: resumed.completion,
      });
      return {
        status: 'accepted',
        runId: existingRun.runId,
        childTaskId: existingRun.childTaskId,
        childSessionKey: existingRun.childSessionKey,
        targetAgentId,
        reusedExistingSession: true,
      };
    }
  }

  const maxChildren = parentAgent.subagentMaxChildren ?? 3;
  if (countActiveSubagentRuns(context.parentTaskId) >= maxChildren) {
    return { status: 'forbidden', error: `Maximum active subagents reached (${maxChildren}).` };
  }

  const runId = queuedRun?.runId ?? `subrun_${crypto.randomUUID()}`;
  const childTaskId = queuedRun?.childTaskId ?? `subtask_${crypto.randomUUID()}`;
  const childSessionKey = queuedRun?.childSessionKey ?? `agent:${targetAgentId}:subagent:${crypto.randomUUID()}`;
  let worktree: SubagentRunRecord['worktree'];
  if (request.isolation === 'worktree') {
    if (!baseInheritedContext.workingDirectory) return { status: 'forbidden', error: 'Select a repository working folder first.' };
    worktree = await createSubagentWorktree(baseInheritedContext.workingDirectory, resolveAgentWorkspaceRoot(targetAgentId), runId);
    baseInheritedContext = { ...baseInheritedContext, workingDirectory: worktree.path,
      buildWorkspaceRelativePath: path.relative(resolveAgentWorkspaceRoot(targetAgentId), worktree.path).replace(/\\/g, '/') };
    if (baseInheritedContext.buildMode) buildHandoff = await captureSubagentBuildHandoffBaseline({
      workspaceAgentId: targetAgentId, workspaceRelativePath: baseInheritedContext.buildWorkspaceRelativePath,
      scopeId: baseInheritedContext.buildBudgetScopeId,
    });
  }
  const inheritedToolContext = resolveInheritedToolContext({
    parentAgentId: context.parentAgentId,
    parentTaskId: context.parentTaskId,
    childAgentId: targetAgentId,
    childTaskId,
    requestedModel,
    baseInheritedContext,
  });
  const inheritedContext: SubagentInheritedContext = {
    ...baseInheritedContext,
    ...inheritedToolContext,
  };
  const sharedContext = buildSubagentSharedContext(context.parentTaskId, { includeRunIds: contextRunIds });
  const parentSession =
    context.parentSessionKey
    || getGatewaySessionByTaskId(context.parentTaskId)?.key
    || `agent:${context.parentAgentId}:task:${context.parentTaskId}`;
  const createdAt = new Date().toISOString();
  const expectedOutputBaselines = await captureOutputBaselines(request.expectedOutputs, inheritedContext.workingDirectory);
  const record: SubagentRunRecord = {
    parentBuildRequestId: parentTask?.buildRequestId,
    assignment: request.assignment, routingReason,
    expectedOutputBaselines,
    dependsOnRunIds: dependencies,
    runId,
    childTaskId,
    childSessionKey,
    worktree,
    parentTaskId: context.parentTaskId,
    parentRunId: context.parentRunId,
    parentSessionKey: parentSession,
    parentAgentId: context.parentAgentId,
    childAgentId: targetAgentId,
    persistentKey,
    label: request.label?.trim() || undefined,
    task: request.task.trim(),
    lastPrompt: request.task.trim(),
    depth: parentDepth,
    mode,
    reuseCount: 0,
    status: 'accepted',
    lifecycle: 'starting',
    queuedAt: createdAt,
    ownedPaths,
    model: requestedModel,
    sessionState: 'pending',
    executionPolicy,
    inheritedContext,
    sharedContext,
    buildHandoff,
    expectedOutputs: request.expectedOutputs,
    replacesRunId: request.replacesRunId,
    replacementReason: request.replacementReason,
    createdAt,
    updatedAt: createdAt,
  };
  // Recheck after baseline capture: another spawn may have acquired files while awaiting IO.
  const latestRuns = listSubagentRuns(undefined, { includeArchived: true });
  if (queuedRun) {
    const live = getSubagentRun(runId);
    const parent = getTask(context.parentTaskId);
    if (!live?.pendingAssignment || live.closedAt || live.archivedAt || live.status !== 'accepted' ||
        !parent || ['cancelled', 'failed', 'interrupted'].includes(parent.status)) {
      return { status: 'forbidden', error: 'Waiting assignment or parent task was stopped.' };
    }
  }
  const latestReadiness = checkRunPrerequisites(dependencies, context.parentTaskId, latestRuns, runId);
  if (latestReadiness.state !== 'ready') return { status: 'forbidden', error: latestReadiness.reason };
  const latestConflicts = findOwnershipConflicts(ownedPaths, latestRuns, inheritedContext.workingDirectory);
  if (latestConflicts.length) return { status: 'forbidden', error: 'Overlapping file assignments: ' + latestConflicts.join('; ') };
  if (countActiveSubagentRuns(context.parentTaskId) >= maxChildren) return { status: 'forbidden', error: 'Maximum active subagents reached.' };
  registerSubagentRun(record);
  appendSubagentProgressEvent(runId, {
    type: 'started',
    title: request.replacesRunId ? 'Replacement subagent started' : 'Subagent accepted',
    detail: [routingReason, request.task.trim()].filter(Boolean).join('\n'),
    status: 'running',
  });
  if (buildHandoff) {
    appendSubagentProgressEvent(runId, {
      type: 'status',
      title: 'Build handoff baseline captured',
      detail: buildHandoff.baselineId
        ? `Baseline ${buildHandoff.baselineId} for ${buildHandoff.workspaceRelativePath}`
        : buildHandoff.baselineUnavailableReason,
      status: buildHandoff.baselineAvailable === false ? 'warning' : 'info',
    });
  }
  if (record.model) {
    setTaskModelOverride(childTaskId, record.model);
  }
  if (inheritedContext.privacyMode !== 'incognito') {
    upsertGatewaySession({
      key: childSessionKey,
      agentId: targetAgentId,
      taskId: childTaskId,
      lastPrompt: request.task.trim(),
    });
  }

  try {
    const result = await startAgentEngineTask(
      {
        prompt: request.task.trim() + ownershipPrompt(ownedPaths) + expectedOutputPrompt(request.expectedOutputs),
        taskId: childTaskId,
        agentId: targetAgentId,
        speedMode: 'balanced',
        workingDirectory: inheritedContext.workingDirectory || targetAgent.workspaceRoot || undefined,
        attachedFiles: inheritedContext.attachedFiles ? [...inheritedContext.attachedFiles] : undefined,
        privacyMode: inheritedContext.privacyMode,
        buildMode: inheritedContext.buildMode,
        buildBudgetScopeId: inheritedContext.buildBudgetScopeId,
        buildBaselineId: parentCheckpoint ?? buildHandoff?.baselineId,
        buildWorkspaceRelativePath: inheritedContext.buildWorkspaceRelativePath,
        requiresBrowser: inheritedRequiresBrowser(inheritedContext),
        toolsetOverrideIds: inheritedContext.toolsetIds,
        deferredToolDiscoveryOverride: inheritedContext.deferredToolDiscoveryEnabled,
        systemPromptAppend: buildSubagentSystemPromptAppend({
          label: request.label,
          inheritedContext,
          sharedContext,
          replacing: Boolean(request.replacesRunId),
        }),
        hiddenFromHistory: true,
        parentTaskId: context.parentTaskId,
      },
      { source: 'manual' }
    );
    patchSubagentRun(runId, {
      status: result.task.status === 'queued' ? 'accepted' : 'running',
      lifecycle: result.task.status === 'queued' ? 'queued' : 'working',
      startedAt: result.task.status === 'queued' ? undefined : new Date().toISOString(),
      sessionId: getTask(childTaskId, targetAgentId)?.sessionId || getGatewaySessionByTaskId(childTaskId)?.sessionId,
      sessionState: (getTask(childTaskId, targetAgentId)?.sessionId || getGatewaySessionByTaskId(childTaskId)?.sessionId) ? 'ready' : 'pending',
      updatedAt: new Date().toISOString(),
    });
    appendSubagentProgressEvent(runId, {
      type: 'status',
      title: result.task.status === 'queued' ? 'Subagent queued' : 'Subagent running',
      detail: targetAgent.name || targetAgentId,
      status: 'running',
    });
    attachTrackedSubagentCompletion({
      runId,
      parentAgentId: context.parentAgentId,
      completion: result.completion,
    });
    return {
      status: 'accepted',
      runId,
      routingReason,
      childTaskId,
      childSessionKey,
      targetAgentId,
    };
  } catch (error) {
    patchSubagentRun(runId, {
      status: 'error',
      resultStatus: 'error',
      error: error instanceof Error ? error.message : 'Subagent task failed',
      completedAt: new Date().toISOString(),
    });
    return {
      status: 'error',
      runId,
      childTaskId,
      childSessionKey,
      targetAgentId,
      error: error instanceof Error ? error.message : 'Subagent task failed',
    };
  }
}
