import { setTimeout as abortableDelay } from 'node:timers/promises';
import { assignmentContextIds } from './subagent-assignment';
import { ownershipPrompt, findOwnershipConflicts } from './subagent-ownership';
import { expectedOutputPrompt } from './subagent-output-evidence';
import { checkRunPrerequisites } from './subagent-dependencies';
import type {
  SelectedModel,
  SubagentRecoveryAction,
  SubagentRunDetail,
  SubagentRunRecord,
  SubagentRunTreeNode,
  SubagentWaitManyResult,
  SubagentWaitResult,
} from '@accomplish/shared';
import { getTask } from '../../store/taskHistory';
import { countActiveSubagentRuns, getSubagentRun, listSubagentRuns, patchSubagentRun } from '../../store/subagentRegistry';
import { deleteGatewaySession, getGatewaySessionByTaskId } from '../../store/gatewaySessions';
import { setTaskModelOverride } from '../../store/taskModelOverrides';
import { getAgent } from '../../store/agents';
import { resolveSelectedModelForTask } from '../agent-context';
import { queueBuildCorrection, steeringDirectory } from '../build-mode/steering';
import { getAgentEngineTaskConfig, hasActiveAgentEngineTask, isAgentEngineTaskQueued, resolveAgentEngineKnownSessionId, resumeAgentEngineTask, stopAgentEngineTask } from '../../runtime/agent-engine';
import { childEvidence, parentRecovery, requiresUserDecision } from './build-delegation';
import { attachTrackedSubagentCompletion, spawnSubagent } from './subagent-spawn';
import { updateTaskStatus } from '../../store/taskHistory';
import { emitTaskActivityEvent } from '../../runtime/task-runtime-messaging';
import {
  appendSubagentProgressEvent,
  buildReplacementPrompt,
  diagnoseSubagentRun,
  recordSubagentRecoveryFinished,
  recordSubagentRecoveryStarted,
  syncSubagentRunSupervisor,
} from './subagent-supervisor';
import { formatBuildHandoffForPrompt, generateSubagentBuildHandoffBundle } from './subagent-build-handoff';
import {
  buildSubagentSharedContext,
  formatInheritedToolContextForPrompt,
  formatSubagentSharedContextForPrompt,
} from './subagent-shared-context';

function enrichRun(run: SubagentRunRecord): SubagentRunDetail {
  const syncedRun = run;
  const childTask = getTask(syncedRun.childTaskId, syncedRun.childAgentId);
  const gatewaySession = getGatewaySessionByTaskId(syncedRun.childTaskId);
  const sessionId = syncedRun.closedAt ? undefined : childTask?.sessionId || gatewaySession?.sessionId || syncedRun.sessionId;
  return {
    ...syncedRun,
    sessionId,
    sessionState: sessionId ? 'ready' : (syncedRun.sessionState ?? 'missing'),
    childTaskSummary: childTask?.summary,
    childTaskStatus: childTask?.status,
  };
}

export function listSubagentRunsForParentTask(parentTaskId: string) {
  return listSubagentRuns(parentTaskId)
    .filter((run) => !run.closedAt)
    .map(enrichRun);
}

export function listSubagentRunTreeForParentTask(parentTaskId: string): SubagentRunTreeNode[] {
  const allRuns = listSubagentRuns()
    .filter((run) => !run.closedAt)
    .map(enrichRun);
  const childrenByParentTaskId = new Map<string, Array<ReturnType<typeof enrichRun>>>();

  for (const run of allRuns) {
    const current = childrenByParentTaskId.get(run.parentTaskId) || [];
    current.push(run);
    childrenByParentTaskId.set(run.parentTaskId, current);
  }

  const buildTree = (taskId: string): SubagentRunTreeNode[] => {
    const direct = childrenByParentTaskId.get(taskId) || [];
    return direct.map((run) => ({
      ...run,
      children: buildTree(run.childTaskId),
    }));
  };

  return buildTree(parentTaskId);
}

export function getSubagentRunForUi(runId: string) {
  const run = getSubagentRun(runId);
  if (!run) return undefined;
  return enrichRun(run);
}

function isSubagentRunTerminal(run: SubagentRunRecord | SubagentRunDetail | null | undefined): boolean {
  return Boolean(run && (run.status === 'done' || run.status === 'error'));
}

function assertPrerequisitesReady(run: SubagentRunRecord): void {
  if (!run.dependsOnRunIds?.length) return;
  const readiness = checkRunPrerequisites(run.dependsOnRunIds, run.parentTaskId,
    listSubagentRuns(run.parentTaskId, { includeArchived: true }), run.runId);
  if (readiness.state !== 'ready' || run.pendingAssignment) {
    throw new Error(readiness.reason ?? 'This assignment is waiting to be dispatched.');
  }
}

export function getActiveSubagentCount(parentTaskId: string): number {
  return countActiveSubagentRuns(parentTaskId);
}

export function archiveSubagentRun(runId: string, archived = true): SubagentRunDetail {
  const run = getSubagentRun(runId);
  if (!run) {
    throw new Error('Subagent run not found.');
  }
  const next = patchSubagentRun(run.runId, {
    archivedAt: archived ? new Date().toISOString() : undefined,
  });
  if (!next) {
    throw new Error('Subagent run could not be updated.');
  }
  emitTaskActivityEvent({
    id: `act_subagent_closed_${next.runId}_${Date.now()}`,
    taskId: next.parentTaskId,
    agentId: next.parentAgentId,
    kind: 'subagent_closed',
    title: 'Subagent closed',
    detail: 'The helper run was closed and will not block parent synthesis.',
    timestamp: new Date().toISOString(),
    status: 'warning',
    subagentRunId: next.runId,
    subagentTaskId: next.childTaskId,
    parentTaskId: next.parentTaskId,
  });
  return enrichRun(next);
}

/** Mark the stop before dispatch so a late completion cannot restart the parent. */
export async function stopSubagentRun(runId: string, stoppedBy: 'parent' | 'user' = 'user'): Promise<void> {
  const run = getSubagentRun(runId);
  if (!run || isSubagentRunTerminal(run)) return;
  const sessionId = resolveAgentEngineKnownSessionId(run.childTaskId, run.childAgentId, run.sessionId);
  patchSubagentRun(runId, { stoppedBy, pendingAssignment: undefined,
    ...(sessionId && { sessionId, sessionState: 'ready' }) });
  await stopAgentEngineTask(run.childTaskId, { interruptFirst: true });
  const completedAt = new Date().toISOString();
  updateTaskStatus(run.childTaskId, 'interrupted', completedAt);
  patchSubagentRun(runId, { status: 'error', lifecycle: 'finished', resultStatus: 'interrupted',
    error: stoppedBy === 'parent' ? 'Parent stopped this worker. Review partial changes in the parent.' : 'Subagent stopped. Automatic recovery is disabled for this run.', completedAt });
}

export async function closeSubagentSession(runId: string): Promise<SubagentRunDetail> {
  const run = getSubagentRun(runId);
  if (!run) {
    throw new Error('Subagent run not found.');
  }
  if (!isSubagentRunTerminal(run)) patchSubagentRun(runId, { stoppedBy: 'closed', pendingAssignment: undefined });
  const stopState = await stopAgentEngineTask(run.childTaskId, { interruptFirst: true }).catch(() => 'none' as const);
  if (stopState !== 'none') {
    updateTaskStatus(run.childTaskId, 'interrupted', new Date().toISOString());
  }
  deleteGatewaySession(run.childSessionKey);
  const next = patchSubagentRun(run.runId, {
    sessionId: undefined,
    sessionState: 'missing',
    closedAt: new Date().toISOString(),
    lifecycle: 'finished',
    status: run.status === 'accepted' || run.status === 'running' ? 'error' : run.status,
    resultStatus: run.status === 'accepted' || run.status === 'running' ? 'interrupted' : run.resultStatus,
    completedAt: run.completedAt ?? new Date().toISOString(),
  });
  if (!next) {
    throw new Error('Subagent run could not be updated.');
  }
  return enrichRun(next);
}

export async function disposeAllSubagentSessions(): Promise<void> {
  const runs = listSubagentRuns(undefined, { includeArchived: true });
  const completedAt = new Date().toISOString();

  await Promise.all(runs.map(async (run) => {
    if (isSubagentRunTerminal(run) && run.inheritedContext?.buildMode && run.inheritedContext.privacyMode !== 'incognito') return;
    if (!isSubagentRunTerminal(run)) patchSubagentRun(run.runId, { stoppedBy: 'shutdown', pendingAssignment: undefined });
    const stopState = await stopAgentEngineTask(run.childTaskId, { interruptFirst: true }).catch(() => 'none' as const);
    if (stopState !== 'none') {
      updateTaskStatus(run.childTaskId, 'interrupted', completedAt);
    }

    deleteGatewaySession(run.childSessionKey);
    patchSubagentRun(run.runId, {
      sessionId: undefined,
      sessionState: 'missing',
      closedAt: run.closedAt ?? completedAt,
      lifecycle: 'finished',
      status: run.status === 'accepted' || run.status === 'running' ? 'error' : run.status,
      resultStatus: run.status === 'accepted' || run.status === 'running' ? 'interrupted' : run.resultStatus,
      completedAt: run.completedAt ?? completedAt,
    });
  }));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal) return abortableDelay(ms, undefined, { signal });
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SUBAGENT_WAIT_DEFAULT_MS = 30_000;
const SUBAGENT_WAIT_MAX_MS = 60_000;

export async function waitForSubagentRun(params: {
  runId: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<SubagentWaitResult> {
  params.signal?.throwIfAborted();
  const timeoutMs = Number.isFinite(params.timeoutMs) ? Math.max(0, Math.min(params.timeoutMs ?? 0, SUBAGENT_WAIT_MAX_MS)) : SUBAGENT_WAIT_DEFAULT_MS;
  const pollIntervalMs = Number.isFinite(params.pollIntervalMs)
    ? Math.max(100, Math.min(params.pollIntervalMs ?? 0, 5_000))
    : 500;
  const startedAt = Date.now();
  let run = getSubagentRunForUi(params.runId) ?? null;
  if (!run) {
    throw new Error('Subagent run not found.');
  }
  while (!isSubagentRunTerminal(run) && run.supervisor?.state !== 'blocked' &&
      (!run.supervisor?.recommendedAction || run.supervisor.recommendedAction === 'wait') && Date.now() - startedAt < timeoutMs) {
    await sleep(Math.min(pollIntervalMs, Math.max(0, timeoutMs - (Date.now() - startedAt))), params.signal);
    run = getSubagentRunForUi(params.runId) ?? null;
    if (!run) {
      throw new Error('Subagent run not found.');
    }
  }
  if (run?.status === 'done' && run.resultStatus === 'success' && !run.finalReport && !run.closedAt) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await sleep(250, params.signal);
      const refreshed = getSubagentRunForUi(params.runId) ?? null;
      if (!refreshed) {
        throw new Error('Subagent run not found.');
      }
      run = refreshed;
      if (run.finalReport) break;
    }
  }
  return {
    completed: isSubagentRunTerminal(run),
    waitedMs: Date.now() - startedAt,
    run,
    recommendedAction: run?.supervisor?.recommendedAction,
  };
}

function summarizeWaitManyRecommendation(runs: SubagentRunDetail[]): SubagentWaitManyResult['recommendedAction'] {
  if (runs.length === 0) return 'answer_now';
  if (runs.some(run => run.status === 'error' || run.resultStatus === 'interrupted' || run.resultStatus === 'error')) return 'synthesize_partial';
  if (runs.some(run => run.resultBundle?.missingExpectedOutputIds?.length || (run.resultDelivery?.reviewRequested && run.resultDelivery.error))) return 'synthesize_partial';
  if (runs.every((run) => isSubagentRunTerminal(run) || run.supervisor?.state === 'replaced')) return 'answer_now';
  if (runs.some((run) => run.supervisor?.recommendedAction === 'replace_child')) return 'replace_child';
  if (runs.some((run) => run.supervisor?.recommendedAction === 'recover_child')) return 'recover_child';
  if (runs.some((run) => run.supervisor?.recommendedAction === 'synthesize_partial')) return 'synthesize_partial';
  return 'wait';
}

export async function waitForSubagentRuns(params: {
  runIds: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  pollIntervalMs?: number;
  mode?: 'all' | 'any';
}): Promise<SubagentWaitManyResult> {
  params.signal?.throwIfAborted();
  const uniqueRunIds = Array.from(new Set((params.runIds || []).map((id) => id.trim()).filter(Boolean)));
  const timeoutMs = Number.isFinite(params.timeoutMs) ? Math.max(0, Math.min(params.timeoutMs ?? 0, SUBAGENT_WAIT_MAX_MS)) : SUBAGENT_WAIT_DEFAULT_MS;
  const pollIntervalMs = Number.isFinite(params.pollIntervalMs)
    ? Math.max(100, Math.min(params.pollIntervalMs ?? 0, 5_000))
    : 500;
  const mode = params.mode === 'any' ? 'any' : 'all';
  const startedAt = Date.now();

  const readRuns = () => uniqueRunIds
    .map((runId) => getSubagentRunForUi(runId))
    .filter(Boolean) as SubagentRunDetail[];

  let runs = readRuns();
  const isCompleteEnough = () => {
    const terminalEnough = (run: SubagentRunDetail) => isSubagentRunTerminal(run) || run.supervisor?.state === 'replaced';
    return mode === 'any'
      ? runs.some(terminalEnough)
      : runs.length === uniqueRunIds.length && runs.every(terminalEnough);
  };
  const hasActionableProblem = () => runs.some((run) => (
    run.supervisor?.state === 'blocked' || run.supervisor?.recommendedAction === 'recover_child'
    || run.supervisor?.recommendedAction === 'replace_child'
    || run.supervisor?.recommendedAction === 'synthesize_partial'
  ));
  while (
    !isCompleteEnough()
    && !hasActionableProblem()
    && Date.now() - startedAt < timeoutMs
  ) {
    await sleep(Math.min(pollIntervalMs, Math.max(0, timeoutMs - (Date.now() - startedAt))), params.signal);
    runs = readRuns();
  }

  const completedRuns = runs.filter((run) => isSubagentRunTerminal(run) || run.supervisor?.state === 'replaced');
  const failedRuns = runs.filter((run) => run.status === 'error' || run.resultStatus === 'error' || run.resultStatus === 'interrupted' || run.supervisor?.state === 'failed' || run.supervisor?.state === 'timed_out');
  const staleRuns = runs.filter((run) => run.supervisor?.state === 'stale' || run.supervisor?.state === 'blocked');
  const stuckRuns = runs.filter((run) => run.supervisor?.state === 'likely_stuck');
  const pendingRuns = runs.filter((run) => !completedRuns.some((completed) => completed.runId === run.runId));
  const recommendedAction = summarizeWaitManyRecommendation(runs);

  return {
    completed: pendingRuns.length === 0,
    waitedMs: Date.now() - startedAt,
    runs,
    completedRuns,
    pendingRuns,
    staleRuns,
    stuckRuns,
    failedRuns,
    recommendedAction,
  };
}

export function addSubagentProgress(params: {
  runId: string;
  title?: string;
  detail?: string;
  type?: 'started' | 'status' | 'milestone' | 'output' | 'tool' | 'blocked' | 'recovery' | 'completed';
  percentage?: number;
  currentStep?: string;
  totalSteps?: number;
  completedSteps?: number;
}): SubagentRunDetail {
  const run = appendSubagentProgressEvent(params.runId, {
    type: params.type || 'milestone',
    title: params.title || 'Subagent progress',
    detail: params.detail,
    status: params.type === 'blocked' ? 'warning' : 'info',
    percentage: params.percentage,
    currentStep: params.currentStep,
    totalSteps: params.totalSteps,
    completedSteps: params.completedSteps,
  });
  if (!run) throw new Error('Subagent run not found.');
  return enrichRun(run);
}

export function diagnoseSubagent(params: { runId: string }): SubagentRunDetail {
  const run = diagnoseSubagentRun(params.runId);
  if (!run) throw new Error('Subagent run not found.');
  return enrichRun(run);
}

function applyResumeModel(run: SubagentRunRecord, requested?: SelectedModel | null) {
  const inherit = getAgent(run.parentAgentId)?.subagentUseParentModel;
  const model = inherit ? resolveSelectedModelForTask(run.parentTaskId, run.parentAgentId) : requested;
  if (inherit && !model) throw new Error('Parent model unavailable. Continue in the parent.');
  if (model) {
    setTaskModelOverride(run.childTaskId, model);
    patchSubagentRun(run.runId, { model });
  }
}

function assertBuildChildAvailable(run: SubagentRunRecord) {
  if (!run.inheritedContext?.buildMode) return;
  if (run.parentTakeover || run.stoppedBy || run.closedAt || run.replacedByRunId ||
      run.limitReached && run.executionPolicy?.limitAction === 'stop' ||
      run.parentBuildRequestId !== getTask(run.parentTaskId)?.buildRequestId ||
      requiresUserDecision(getTask(run.childTaskId)?.result) || run.supervisor?.state === 'blocked') {
    throw new Error('Review the child status. Respect stops, scope, approvals and limits. Do not retry or replace the child.');
  }
}

// Never start a second turn on top of a live writer.
function steerLiveChild(run: SubagentRunRecord, message: string): boolean {
  if (!run.inheritedContext?.buildMode) return false;
  if (isAgentEngineTaskQueued(run.childTaskId)) throw new Error('Child already queued. Continue independent work.');
  if (!hasActiveAgentEngineTask(run.childTaskId)) return false;
  const config = getAgentEngineTaskConfig(run.childTaskId);
  if (!config?.buildMode) throw new Error('Child still active. Wait for the current action to finish.');
  queueBuildCorrection(steeringDirectory(run.childTaskId, config),
    'Parent agent guidance within the original assignment. This grants no additional permissions.\n' + message.slice(0, 4000));
  return true;
}

function resumeFailure(run: SubagentRunRecord, error: unknown, recoveryId?: string): never {
  const reason = error instanceof Error ? error.message : String(error);
  if (recoveryId) recordSubagentRecoveryFinished(run.runId, recoveryId, { status: 'failed', error: reason });
  const current = getSubagentRun(run.runId);
  if (current?.lifecycle === 'starting' && !current.stoppedBy && !current.closedAt &&
      !hasActiveAgentEngineTask(run.childTaskId) && !isAgentEngineTaskQueued(run.childTaskId)) {
    const completedAt = new Date().toISOString();
    patchSubagentRun(run.runId, { status: 'error', lifecycle: 'finished', resultStatus: 'error',
      completedAt, error: reason, finalReport: run.finalReport,
      resultDelivery: { state: 'ready', updatedAt: completedAt, error: reason } });
  }
  throw new Error(reason + (run.inheritedContext?.buildMode ? ' ' + parentRecovery : ''));
}

export async function recoverSubagentRun(params: {
  runId: string;
  action?: SubagentRecoveryAction;
  instruction?: string;
  reason?: string;
  targetAgentId?: string;
  label?: string;
  runTimeoutMs?: number;
  model?: SelectedModel | null;
}): Promise<{ ok: boolean; run: SubagentRunDetail; recoveryId?: string; nextAction?: string; handover?: ReturnType<typeof childEvidence>; replacementRunId?: string; replacement?: Awaited<ReturnType<typeof spawnSubagent>>; error?: string }> {
  const run = getSubagentRun(params.runId);
  if (!run) throw new Error('Subagent run not found.');
  const action = params.action || 'resume';
  if (action === 'cancel') {
    const { recoveryId } = recordSubagentRecoveryStarted(params.runId, {
      action,
      reason: params.reason || 'Subagent cancelled by supervisor.',
      notes: params.instruction,
    });
    try {
      const closed = await closeSubagentSession(params.runId);
      recordSubagentRecoveryFinished(params.runId, recoveryId, {
        status: 'succeeded',
        notes: 'Subagent child run was closed.',
      });
      return { ok: true, recoveryId, run: closed };
    } catch (error) {
      recordSubagentRecoveryFinished(params.runId, recoveryId, {
        status: 'failed',
        error: error instanceof Error ? error.message : 'Subagent cancel failed.',
      });
      throw error;
    }
  }
  if (action !== 'manual_intervention' && (run.closedAt || run.stoppedBy || run.archivedAt || run.replacedByRunId ||
      run.limitReached && run.executionPolicy?.limitAction === 'stop')) {
    throw new Error('Child session closed, stopped or superseded. Do not retry or replace it. Respect the stop and any limits.');
  }
  if (action !== 'manual_intervention') assertBuildChildAvailable(run);
  if (action === 'replace') {
    const replaced = await replaceSubagentRun({
      runId: params.runId,
      targetAgentId: params.targetAgentId,
      instruction: params.instruction,
      reason: params.reason,
      label: params.label,
      runTimeoutMs: params.runTimeoutMs,
      model: params.model,
    });
    return { ok: replaced.ok, recoveryId: replaced.recoveryId, run: replaced.originalRun,
      replacementRunId: replaced.replacement.runId, replacement: replaced.replacement, error: replaced.replacement.error };
  }
  if (action !== 'manual_intervention') {
    assertPrerequisitesReady(run);
    if (requiresUserDecision(getTask(run.childTaskId)?.result) || run.supervisor?.state === 'blocked') throw new Error('Resolve the pending approval or limit before continuing.');
  }
  if (action === 'manual_intervention') {
    const { recoveryId } = recordSubagentRecoveryStarted(params.runId, {
      action,
      reason: params.reason || 'Manual intervention recorded by supervisor.',
      notes: params.instruction,
    });
    recordSubagentRecoveryFinished(params.runId, recoveryId, {
      status: 'succeeded',
      notes: 'No automatic runtime action was taken.',
    });
    return {
      ok: true,
      recoveryId,
      run: getSubagentRunForUi(params.runId) as SubagentRunDetail,
    };
  }
  if (run.inheritedContext?.buildMode && run.supervisor?.recoveryAttempts &&
      ['likely_stuck', 'stale', 'recovering'].includes(run.supervisor.state || '')) {
    throw new Error('Already redirected this child. Inspect the latest progress. If it is still looping, stop the child, confirm it is inactive and finish the remaining approved work in the parent.');
  }
  if (steerLiveChild(run, [run.supervisor?.stalledReason, params.instruction || 'Explain the failed step, change approach and finish the assigned work.'].filter(Boolean).join('\n'))) {
    const { recoveryId } = recordSubagentRecoveryStarted(run.runId, { action, reason: params.reason || 'Redirect active child' });
    recordSubagentRecoveryFinished(run.runId, recoveryId, { status: 'succeeded', notes: 'Guidance queued for the live child.' });
    return { ok: true, recoveryId, run: enrichRun(run) };
  }
  const { recoveryId } = recordSubagentRecoveryStarted(params.runId, {
    action,
    reason: params.reason || run.supervisor?.stalledReason || `Subagent ${action} requested.`,
    notes: params.instruction,
  });
  const sessionId = resolveAgentEngineKnownSessionId(run.childTaskId, run.childAgentId, run.sessionId);
  if (!sessionId) {
    recordSubagentRecoveryFinished(params.runId, recoveryId, {
      status: 'failed',
      error: 'No resumable child session. Inspect the saved results before continuing.',
    });
    if (run.inheritedContext?.buildMode && isSubagentRunTerminal(run)) {
      const current = patchSubagentRun(run.runId, { parentTakeover: { reason: 'No resumable session', requestedAt: new Date().toISOString() } }) || run;
      return { ok: true, run: enrichRun(current), recoveryId, nextAction: parentRecovery, handover: childEvidence(current) };
    }
    throw new Error('No child session yet. Inspect current progress without spawning another worker.');
  }
  const buildHandoff = await generateSubagentBuildHandoffBundle(run, params.reason || `Subagent ${action} requested.`);
  const handoffPrompt = formatBuildHandoffForPrompt(buildHandoff);
  const sharedContext = buildSubagentSharedContext(run.parentTaskId, { excludeRunId: run.runId, includeRunIds: assignmentContextIds(run.assignment, run.dependsOnRunIds) });
  const inheritedToolPrompt = formatInheritedToolContextForPrompt(run.inheritedContext || {});
  const sharedContextPrompt = formatSubagentSharedContextForPrompt(sharedContext);
  if (buildHandoff) {
    patchSubagentRun(run.runId, { buildHandoff });
    appendSubagentProgressEvent(run.runId, {
      type: 'recovery',
      title: 'Build handoff refreshed',
      detail: buildHandoff.diffSummary || `${buildHandoff.changedFiles?.length || 0} changed files`,
      status: buildHandoff.diffAvailable === false ? 'warning' : 'info',
    });
  }
  const promptBody = params.instruction?.trim() || [
    'Recovery instruction from the parent agent:',
    'Stop repeating any previous stuck action. Summarize current useful findings, choose a different method if needed, and finish the original subtask.',
    '',
    `Original subtask:\n${run.task}`,
  ].join('\n');
  const prompt = [handoffPrompt, run.supervisor?.stalledReason,
    'Preserve completed work. Inspect the last result and try a different method. Do not repeat an unchanged failing command.', promptBody].filter(Boolean).join('\n\n');
  const fullPrompt = [inheritedToolPrompt, sharedContextPrompt, prompt, expectedOutputPrompt(run.expectedOutputs)].filter(Boolean).join('\n\n');
  applyResumeModel(run, params.model);
  patchSubagentRun(run.runId, {
    status: 'running',
    lifecycle: 'starting',
    startedAt: undefined,
    queuedAt: new Date().toISOString(),
    resultDelivery: undefined,
    finalReport: undefined,
    limitReached: undefined,
    resultStatus: undefined,
    error: undefined,
    completedAt: undefined,
    sessionId,
    sessionState: 'ready',
    lastPrompt: fullPrompt,
    sharedContext,
    lastResumedAt: new Date().toISOString(),
  });
  appendSubagentProgressEvent(run.runId, {
    type: 'recovery',
    title: 'Recovery prompt sent',
    detail: params.reason || fullPrompt,
    status: 'running',
  });
  const resumed = await resumeAgentEngineTask(run.childTaskId, fullPrompt, {
    agentIdOverride: run.childAgentId,
    sessionId,
    options: {
      source: 'manual',
      resume: {
        workingDirectory: run.inheritedContext?.workingDirectory,
        attachedFiles: run.inheritedContext?.attachedFiles,
        privacyMode: run.inheritedContext?.privacyMode,
        buildMode: run.inheritedContext?.buildMode,
        buildBudgetScopeId: run.inheritedContext?.buildBudgetScopeId,
        buildWorkspaceRelativePath: run.inheritedContext?.buildWorkspaceRelativePath,
        toolsetOverrideIds: run.inheritedContext?.toolsetIds,
        deferredToolDiscoveryOverride: run.inheritedContext?.deferredToolDiscoveryEnabled,
      },
    },
  }).catch(error => resumeFailure(run, error, recoveryId));
  patchSubagentRun(run.runId, { status: resumed.task.status === 'queued' ? 'accepted' : 'running', lifecycle: resumed.task.status === 'queued' ? 'queued' : 'working', startedAt: resumed.task.status === 'queued' ? undefined : new Date().toISOString() });
  attachTrackedSubagentCompletion({
    runId: run.runId,
    parentAgentId: run.parentAgentId,
    completion: resumed.completion,
  });
  recordSubagentRecoveryFinished(params.runId, recoveryId, {
    status: 'succeeded',
    notes: 'Recovery prompt accepted by child session.',
  });
  return {
    ok: true,
    recoveryId,
    run: getSubagentRunForUi(run.runId) as SubagentRunDetail,
  };
}

const pendingReplacements = new Map<string, ReturnType<typeof performSubagentReplacement>>();

export function replaceSubagentRun(params: Parameters<typeof performSubagentReplacement>[0]): ReturnType<typeof performSubagentReplacement> {
  const pending = pendingReplacements.get(params.runId);
  if (pending) return pending;
  const attempt = performSubagentReplacement(params).finally(() => pendingReplacements.delete(params.runId));
  pendingReplacements.set(params.runId, attempt);
  return attempt;
}

async function performSubagentReplacement(params: {
  runId: string;
  targetAgentId?: string;
  instruction?: string;
  reason?: string;
  label?: string;
  runTimeoutMs?: number;
  model?: SelectedModel | null;
}): Promise<{ ok: boolean; originalRun: SubagentRunDetail; replacement: Awaited<ReturnType<typeof spawnSubagent>>; recoveryId?: string }> {
  const run = getSubagentRun(params.runId);
  if (!run) throw new Error('Subagent run not found.');
  if (run.replacedByRunId) {
    const existing = getSubagentRun(run.replacedByRunId);
    if (!existing) throw new Error(`Previously created replacement ${run.replacedByRunId} not found; inspect the original run before retrying.`);
    return { ok: existing.status !== 'error', originalRun: enrichRun(run), replacement: {
      status: existing.status === 'error' ? 'error' : 'accepted', runId: existing.runId,
      childTaskId: existing.childTaskId, childSessionKey: existing.childSessionKey,
      targetAgentId: existing.childAgentId, error: existing.error,
    } };
  }
  if (run.closedAt || run.archivedAt || run.stoppedBy || run.limitReached && run.executionPolicy?.limitAction === 'stop')
    throw new Error('Do not replace a closed or stopped child or bypass its limits.');
  if (run.inheritedContext?.buildMode && (run.replacesRunId || run.parentTakeover || run.resultStatus === 'interrupted' || run.status === 'error')) throw new Error(parentRecovery);
  assertBuildChildAvailable(run);
  const synced = syncSubagentRunSupervisor(run.runId) || run;
  const buildHandoff = await generateSubagentBuildHandoffBundle(
    synced,
    params.reason || synced.supervisor?.stalledReason || 'Subagent replacement requested.'
  );
  const handoffSynced = buildHandoff
    ? (patchSubagentRun(synced.runId, { buildHandoff }) || { ...synced, buildHandoff })
    : synced;
  // Validate the entire handoff before stopping the old child or creating a run.
  const replacementPrompt = buildReplacementPrompt(handoffSynced, params.reason, params.instruction,
    8000 - ownershipPrompt(synced.ownedPaths || []).length);
  if (buildHandoff) {
    appendSubagentProgressEvent(synced.runId, {
      type: 'recovery',
      title: 'Build handoff prepared',
      detail: buildHandoff.diffSummary || `${buildHandoff.changedFiles?.length || 0} changed files`,
      status: buildHandoff.diffAvailable === false ? 'warning' : 'info',
    });
  }
  const sharedContext = buildSubagentSharedContext(synced.parentTaskId, { excludeRunId: synced.runId, includeRunIds: assignmentContextIds(synced.assignment, synced.dependsOnRunIds) });
  patchSubagentRun(synced.runId, { sharedContext });
  const { recoveryId } = recordSubagentRecoveryStarted(run.runId, {
    action: 'replace',
    reason: params.reason || synced.supervisor?.stalledReason || 'Subagent replacement requested.',
    notes: params.instruction,
  });
  // Transfer shared file assignments only after the previous writer has stopped.
  if (synced.ownedPaths?.length && !synced.worktree && (synced.status === 'accepted' || synced.status === 'running')) {
    await stopAgentEngineTask(synced.childTaskId, { interruptFirst: true });
    updateTaskStatus(synced.childTaskId, 'interrupted', new Date().toISOString());
    patchSubagentRun(synced.runId, { status: 'error', lifecycle: 'finished', resultStatus: 'interrupted', completedAt: new Date().toISOString() });
  }
  const replacement = await spawnSubagent(
    {
      targetAgentId: params.targetAgentId || synced.childAgentId,
      task: replacementPrompt,
      assignment: synced.assignment,
      label: params.label || (synced.label ? `${synced.label} replacement` : 'Replacement'),
      runTimeoutMs: params.runTimeoutMs || synced.executionPolicy?.runTimeoutMs,
      model: params.model ?? synced.model ?? null,
      mode: 'run',
      expectedOutputs: synced.expectedOutputs,
      dependsOnRunIds: synced.dependsOnRunIds,
      ownedPaths: synced.ownedPaths,
      isolation: synced.worktree ? 'worktree' : 'shared',
      maxCostUsd: synced.executionPolicy?.maxCostUsd,
      limitAction: synced.executionPolicy?.limitAction,
      buildHandoff,
      replacesRunId: synced.runId,
      replacementReason: params.reason || synced.supervisor?.stalledReason,
    },
    {
      parentTaskId: synced.parentTaskId,
      parentAgentId: synced.parentAgentId,
      parentRunId: synced.parentRunId,
      parentSessionKey: synced.parentSessionKey,
    }
  );
  if (replacement.status === 'accepted' && replacement.runId) {
    const stoppedState = await stopAgentEngineTask(synced.childTaskId, { interruptFirst: true }).catch(() => 'none' as const);
    if (stoppedState !== 'none') {
      updateTaskStatus(synced.childTaskId, 'interrupted', new Date().toISOString());
    }
    patchSubagentRun(synced.runId, {
      replacedByRunId: replacement.runId,
      status: synced.status === 'accepted' || synced.status === 'running' ? 'error' : synced.status,
      resultStatus: synced.status === 'accepted' || synced.status === 'running' ? 'interrupted' : synced.resultStatus,
      completedAt: synced.completedAt ?? new Date().toISOString(),
      supervisor: {
        ...(synced.supervisor || {}),
        state: 'replaced',
        recommendedAction: 'wait',
        recoveryEligible: false,
      },
    });
    recordSubagentRecoveryFinished(synced.runId, recoveryId, {
      status: 'succeeded',
      replacementRunId: replacement.runId,
      notes: 'Replacement child run accepted.',
    });
  } else {
    recordSubagentRecoveryFinished(synced.runId, recoveryId, {
      status: 'failed',
      error: replacement.error || 'Replacement child run was not accepted.',
    });
  }
  return {
    ok: replacement.status === 'accepted',
    recoveryId,
    originalRun: getSubagentRunForUi(synced.runId) as SubagentRunDetail,
    replacement,
  };
}

export async function sendSubagentPrompt(params: {
  runId: string;
  prompt: string;
  model?: SelectedModel | null;
}): Promise<{ ok: boolean; runId: string; childTaskId: string }> {
  const run = getSubagentRun(params.runId);
  if (!run) {
    throw new Error('Subagent run not found.');
  }
  if (run.closedAt || run.archivedAt || run.stoppedBy || run.replacedByRunId || run.parentTakeover) {
    throw new Error('This child is no longer available. Respect stops and review the saved work in the parent.');
  }
  assertPrerequisitesReady(run);
  assertBuildChildAvailable(run);
  if (steerLiveChild(run, params.prompt)) return { ok: true, runId: run.runId, childTaskId: run.childTaskId };
  const sessionId = resolveAgentEngineKnownSessionId(run.childTaskId, run.childAgentId, run.sessionId);
  if (!sessionId) {
    throw new Error('No resumable child session. Inspect its status and saved results. Do not restart the same assignment.');
  }
  const sharedContext = buildSubagentSharedContext(run.parentTaskId, { excludeRunId: run.runId, includeRunIds: assignmentContextIds(run.assignment, run.dependsOnRunIds) });
  const inheritedToolPrompt = formatInheritedToolContextForPrompt(run.inheritedContext || {});
  const sharedContextPrompt = formatSubagentSharedContextForPrompt(sharedContext);
  const conflicts = findOwnershipConflicts(run.ownedPaths || [], listSubagentRuns(undefined, { includeArchived: true }), run.inheritedContext?.workingDirectory, run.runId);
  if (conflicts.length) throw new Error('Overlapping file assignments: ' + conflicts.join('; '));
  const prompt = [inheritedToolPrompt, sharedContextPrompt, ownershipPrompt(run.ownedPaths || []), params.prompt, expectedOutputPrompt(run.expectedOutputs)].filter(Boolean).join('\n\n');
  applyResumeModel(run, params.model);
  patchSubagentRun(run.runId, {
    status: 'running',
    lifecycle: 'starting', startedAt: undefined, resultDelivery: undefined, finalReport: undefined, limitReached: undefined,
    resultStatus: undefined,
    error: undefined,
    completedAt: undefined,
    sessionId,
    sessionState: sessionId ? 'ready' : 'missing',
    lastPrompt: prompt,
    sharedContext,
    lastResumedAt: new Date().toISOString(),
    reuseCount: run.mode === 'session' ? (run.reuseCount ?? 0) + 1 : run.reuseCount,
  });
  const resumed = await resumeAgentEngineTask(run.childTaskId, prompt, {
    agentIdOverride: run.childAgentId,
    sessionId,
    options: {
      source: 'manual',
      resume: {
        workingDirectory: run.inheritedContext?.workingDirectory,
        attachedFiles: run.inheritedContext?.attachedFiles,
        privacyMode: run.inheritedContext?.privacyMode,
        buildMode: run.inheritedContext?.buildMode,
        buildBudgetScopeId: run.inheritedContext?.buildBudgetScopeId,
        buildWorkspaceRelativePath: run.inheritedContext?.buildWorkspaceRelativePath,
        toolsetOverrideIds: run.inheritedContext?.toolsetIds,
        deferredToolDiscoveryOverride: run.inheritedContext?.deferredToolDiscoveryEnabled,
      },
    },
  }).catch(error => resumeFailure(run, error));
  patchSubagentRun(run.runId, { status: resumed.task.status === 'queued' ? 'accepted' : 'running',
    lifecycle: resumed.task.status === 'queued' ? 'queued' : 'working',
    startedAt: resumed.task.status === 'queued' ? undefined : new Date().toISOString() });
  attachTrackedSubagentCompletion({
    runId: run.runId,
    parentAgentId: run.parentAgentId,
    completion: resumed.completion,
  });
  return {
    ok: true,
    runId: run.runId,
    childTaskId: run.childTaskId,
  };
}
