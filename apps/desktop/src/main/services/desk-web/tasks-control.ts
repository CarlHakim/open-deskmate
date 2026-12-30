import { createHash } from 'node:crypto';
import type { PermissionRequest, PermissionResponse } from '@accomplish/shared';
import { getTask, updateTaskStatus, type StoredTask } from '../../store/taskHistory';
import {
  getAgentEngineTaskConfig,
  hasActiveAgentEngineTask,
  injectAgentEngineTaskMessage,
  isAgentEngineTaskQueued,
  sendAgentEngineTaskResponse,
  stopAgentEngineTask,
} from '../../runtime/agent-engine';
import { claimDesktopRequest, desktopRequests } from '../../runtime/desktop-pending';
import { isAgentQuestionRequest, respondToAgentQuestion } from '../../agent-question-api';
import { isFilePermissionRequest, listPendingPermissionRequests, resolvePermission } from '../../permission-api';
import {
  forgetWebPermissionRequest,
  listWebPermissionRequests,
  resolveWebPermissionResponse,
} from '../webhook-permissions';
import {
  diagnoseSubagent,
  listSubagentRunsForParentTask,
  recoverSubagentRun,
  sendSubagentPrompt,
  stopSubagentRun,
} from '../subagents/subagent-control';
import { acknowledgeBuildActionReview, authorizeBuildCheckRecheck } from '../../opencode/build-action-recovery';
import { steeringDirectory, queueBuildCorrection } from '../build-mode/steering';
import { recordBuildScopeAmendment } from '../build-mode/task-scope';
import { stringField, type WebContext } from './context';
import { projectPath } from './project-path';
import { budgetStatus, checkBudgetAccess } from './tasks-build';
import { checkLiveAccess, getWebRun, trustedTools } from './tasks-policy';

type Input = Record<string, unknown>;
export const isRunning = (id: string) => hasActiveAgentEngineTask(id) || isAgentEngineTaskQueued(id);

function requests(id: string) {
  const pending = new Map<string, PermissionRequest>();
  const live = listPendingPermissionRequests(id);
  for (const request of [...listWebPermissionRequests(id), ...desktopRequests(id), ...live]) {
    if (request.taskId !== id) continue;
    if (
      (request.type === 'file' || isAgentQuestionRequest(request.id)) &&
      !live.some((current) => current.id === request.id)
    )
      continue;
    pending.set(request.id, request);
  }
  return [...pending.values()];
}

// The sidebar only needs a kind and a stable, opaque tag to de-duplicate
// requests when a user opens the conversation. Never put request IDs,
// question text, tool names, options or file paths in the alert summary.
function alertKey(taskId: string, id: string) {
  return createHash('sha256')
    .update(JSON.stringify([taskId, id]))
    .digest('hex')
    .slice(0, 32);
}

export function taskRequestAlerts(task: StoredTask) {
  if (
    task.privacyMode === 'incognito' ||
    task.hiddenFromHistory ||
    task.parentTaskId ||
    (task.status !== 'running' && task.status !== 'waiting_permission') ||
    !isRunning(task.id)
  )
    return [];
  return requests(task.id).map(({ id, type }) => ({
    key: alertKey(task.id, id),
    kind: type === 'question' ? 'question' : 'approval',
  }));
}

// Streaming activity must not invalidate an open dialog. Target the actual
// turn and policy, not the number of messages or current token consumption.
export function turnRevision(task: StoredTask, budget = budgetStatus(task)) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        task.id,
        task.createdAt,
        task.startedAt,
        task.completedAt,
        task.status,
        task.buildRequestId,
        task.messages
          .slice()
          .reverse()
          .find((m) => m.type === 'user')?.id,
        task.result?.buildRecoveryReview?.id,
        task.result?.buildReview?.id,
        task.result?.buildReview?.status,
        isRunning(task.id),
        budget?.limit,
        budget?.policy,
      ])
    )
    .digest('hex');
}

export function pending(ctx: WebContext, task: StoredTask) {
  const running = isRunning(task.id);
  const active = getAgentEngineTaskConfig(task.id);
  const review = task.result?.buildRecoveryReview;
  const budget = budgetStatus(task);
  let canRespond = true;
  try {
    if (running) checkLiveAccess(ctx, active);
  } catch {
    canRespond = false;
  }
  return {
    running,
    budget,
    revision: turnRevision(task, budget),
    canRespond,
    restricted: running ? !!getWebRun(active)?.tools : !trustedTools(ctx),
    requests: running
      ? requests(task.id).map(
          ({
            id,
            type,
            toolName,
            toolInput,
            question,
            options,
            multiSelect,
            fileOperation,
            filePath,
            targetPath,
            createdAt,
            contentPreview,
          }) => ({
            id,
            alertKey: alertKey(task.id, id),
            taskId: task.id,
            type,
            toolName,
            question,
            options,
            multiSelect,
            fileOperation,
            createdAt,
            ...(toolInput != null &&
              trustedTools(ctx) && {
                toolInput: JSON.stringify(
                  toolInput,
                  (k, v) =>
                    /(?:token|secret|password|api[_-]?key|authorization|cookie)/i.test(k) ? '[private]' : v,
                  2
                ).slice(0, 4096),
              }),
            ...(ctx.grants.includes('files') && {
              filePath,
              targetPath,
              contentPreview: contentPreview?.slice(0, 4096),
            }),
          })
        )
      : [],
    review: review && task.status === 'interrupted' ? { id: review.id, kind: review.kind } : undefined,
    subagents: listSubagentRunsForParentTask(task.id).map((run) => ({
      runId: run.runId,
      childAgentId: run.childAgentId,
      status: run.status,
      summary: run.label || run.childTaskSummary,
      result: run.finalReport?.slice(0, 8000),
    })),
  };
}

export async function stop(task: StoredTask) {
  const id = task.id;
  const run = getAgentEngineTaskConfig(id);
  await stopAgentEngineTask(id, { interruptFirst: true });
  const current = getAgentEngineTaskConfig(id);
  if (current && current !== run) return;
  const saved = getTask(id);
  if (saved && ['running', 'queued', 'waiting_permission', 'pending'].includes(saved.status))
    updateTaskStatus(id, 'interrupted', new Date().toISOString());
}

export function correct(ctx: WebContext, task: StoredTask, input: Input) {
  const active = getAgentEngineTaskConfig(task.id);
  if (!active?.buildMode || active.agentId !== task.agentId || !hasActiveAgentEngineTask(task.id))
    throw Error('This task is no longer working. Send a follow-up instead.');
  checkLiveAccess(ctx, active);
  const text = stringField(input.prompt, 32000);
  // Steering syntax can expand a previously approved edit or source list.
  // Validate before the correction becomes visible to the running agent.
  for (const match of text.matchAll(/^(Allow edit|Allow reference|Use source):\s*([^\r\n]+)$/gim)) {
    ctx.require('approve', 'files');
    const edit = match[1].toLowerCase() === 'allow edit';
    if (edit) ctx.require('edit');
    if (!active.workingDirectory) throw Error('This task has no project workspace.');
    projectPath(active.workingDirectory, match[2].trim().replace(/\\/g, '/'), edit);
  }
  if (active.privacyMode !== 'incognito')
    recordBuildScopeAmendment(active.buildBaselineId, active.buildBudgetScopeId, active.workingDirectory, text);
  const id = queueBuildCorrection(steeringDirectory(task.id, active), text);
  injectAgentEngineTaskMessage(task.id, { id, type: 'user', content: text, timestamp: new Date().toISOString() });
}

export function acknowledge(ctx: WebContext, task: StoredTask, input: Input) {
  ctx.require('approve');
  const review = task.result?.buildRecoveryReview;
  if (
    isRunning(task.id) ||
    !task.sessionId ||
    task.status !== 'interrupted' ||
    !review ||
    review.id !== input.reviewId
  )
    throw Error('This Build review is no longer pending.');
  const directory = steeringDirectory(task.id, task);
  if (review.kind === 'failed-check') authorizeBuildCheckRecheck(directory, task.sessionId, review.id);
  else if (review.kind === 'action-effects') acknowledgeBuildActionReview(directory, task.sessionId, review.id);
  else throw Error('Unrecognised Build decision.');
  // Keep the failure evidence while clearing the consumed decision for all
  // paired devices. The user can now continue with a new prompt.
  updateTaskStatus(task.id, task.status, task.completedAt, { ...task.result!, buildRecoveryReview: undefined });
}

export async function approval(ctx: WebContext, task: StoredTask, input: Input) {
  const taskId = task.id;
  const requestId = stringField(input.requestId);
  const request = requests(taskId).find((item) => item.id === requestId);
  if (!request || !hasActiveAgentEngineTask(taskId))
    throw Error('This request has expired or was already answered.');
  const decision = input.decision;
  if (decision !== 'allow' && decision !== 'deny') throw Error('Allow or decline this single request.');
  if (request.type !== 'question') ctx.require('approve');
  if (decision === 'allow') checkLiveAccess(ctx, getAgentEngineTaskConfig(taskId));
  const response: PermissionResponse = { requestId, taskId, decision };
  if (request.type === 'question' && decision === 'allow') {
    if (input.message) response.message = stringField(input.message, 2000);
    if (input.selectedOptions !== undefined) {
      if (!Array.isArray(input.selectedOptions) || input.selectedOptions.length > (request.multiSelect ? 20 : 1))
        throw Error('Choose from the options shown.');
      response.selectedOptions = input.selectedOptions.map((label) => {
        if (!request.options?.some((o) => o.label === label)) throw Error('Choose from the options shown.');
        return stringField(label, 1024);
      });
    }
    if (!response.message && !response.selectedOptions?.length)
      throw Error('Choose an answer or skip this question.');
  }
  if (isAgentQuestionRequest(requestId)) respondToAgentQuestion(response);
  else if (isFilePermissionRequest(requestId)) {
    if (decision === 'allow') ctx.require('edit');
    if (!resolvePermission(requestId, decision === 'allow')) throw Error('This file decision expired.');
  } else if (claimDesktopRequest(taskId, requestId)) {
    await sendAgentEngineTaskResponse(
      taskId,
      decision === 'allow' ? response.selectedOptions?.join(', ') || response.message || 'yes' : 'no'
    );
  } else {
    const result = await resolveWebPermissionResponse(response);
    if (!result.ok) throw Error(result.error || 'This decision expired.');
  }
  forgetWebPermissionRequest(requestId, taskId);
}

export async function subagent(ctx: WebContext, task: StoredTask, input: Input) {
  ctx.require('subagents');
  const runId = stringField(input.runId);
  const child = listSubagentRunsForParentTask(task.id).find((run) => run.runId === runId);
  if (!child) throw Error('This child agent is unavailable for this task.');
  if (input.action === 'stop') return stopSubagentRun(runId);
  if (input.action === 'diagnose') {
    diagnoseSubagent({ runId });
    return;
  }
  if (!trustedTools(ctx)) throw Error('Continuing a child agent requires full desktop tools.');
  checkBudgetAccess(ctx, task);
  if (input.action === 'send') await sendSubagentPrompt({ runId, prompt: stringField(input.prompt, 32000) });
  else if (input.action === 'resume') {
    const result = await recoverSubagentRun({ runId, action: 'resume' });
    if (!result.ok) throw Error(result.error || 'The child agent cannot resume.');
  } else throw Error('Choose a child agent action.');
}
