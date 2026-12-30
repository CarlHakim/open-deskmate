import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { BuildSessionRun, BuildTaskSession, Task } from '@accomplish/shared';
import {
  createBuildTaskSession,
  getBuildTaskSession,
  findBuildSessionForTask,
  updateBuildTaskSession,
} from '../../store/buildTaskHistory';
import { getTask, observeBuildStatus, type StoredTask } from '../../store/taskHistory';
import { notifyWebBuildChange } from './tasks-window';

function lifecycle(status: Task['status']): BuildTaskSession['lifecycleStatus'] {
  if (status === 'completed' || status === 'failed') return status;
  return status === 'cancelled' || status === 'interrupted' ? 'interrupted' : 'active';
}

export function withBuildSession(task: StoredTask): StoredTask {
  if (!task.buildMode || task.privacyMode === 'incognito' || task.buildBudgetScopeId) return task;
  const session = findBuildSessionForTask(task);
  return session ? { ...task, buildBudgetScopeId: session.id } : task;
}

export function checkBuildSession(task: StoredTask) {
  if (!task.buildMode || task.privacyMode === 'incognito' || !task.buildBudgetScopeId) return;
  const session = getBuildTaskSession(task.buildBudgetScopeId);
  if (!session) return;
  const latest = session.runs.find((run) => run.id === session.activeRunId) ?? session.runs.at(-1);
  if (
    session.agentId !== task.agentId ||
    latest?.taskId !== task.id ||
    path.normalize(session.execution.workspaceRelativePath || '.') !==
      path.normalize(task.buildWorkspaceRelativePath || '.')
  )
    throw Error('This Build session changed. Open the latest task in its original project.');
}

// Register only after desktop dispatch succeeds. The task's allowance, undo
// checkpoints and desktop sidebar must all refer to the same session ID.
export function trackWebBuild(started: Task) {
  if (!started.buildMode || started.privacyMode === 'incognito' || !started.agentId || !started.buildBudgetScopeId)
    return;
  const taskId = started.id;
  const agentId = started.agentId;
  const sessionId = started.buildBudgetScopeId;
  const runId = 'web-' + randomUUID();
  const startedAt = started.startedAt || started.createdAt;

  function sync(task: StoredTask, first: boolean) {
    if (task.privacyMode === 'incognito' || task.agentId !== agentId || task.buildBudgetScopeId !== sessionId)
      return;
    const existing = getBuildTaskSession(sessionId);
    const workspace = task.buildWorkspaceRelativePath || existing?.execution.workspaceRelativePath || '.';
    if (!first && existing?.activeRunId !== runId) return; // Removed or superseded.
    if (first && existing) checkBuildSession({ ...task, buildWorkspaceRelativePath: workspace });
    const run: BuildSessionRun = {
      id: runId,
      taskId,
      sessionId: task.sessionId,
      startedAt,
      status: task.status,
      completedAt: lifecycle(task.status) === 'active' ? undefined : task.completedAt,
      error: task.result?.error,
    };
    if (existing) {
      const byId = new Map(existing.messages.map((message) => [message.id, message]));
      for (const message of task.messages) byId.set(message.id, message);
      updateBuildTaskSession({
        sessionId,
        activeRun: run,
        messages: [...byId.values()],
        lifecycleStatus: existing.lifecycleStatus === 'archived' ? 'archived' : lifecycle(task.status),
      });
    } else {
      createBuildTaskSession(
        {
          agentId,
          titleSourcePrompt: task.prompt,
          goalPrompt: task.prompt,
          workspaceRelativePath: workspace,
          usageProjectId: task.usageProjectId ?? null,
        },
        { scope: sessionId, run, messages: task.messages, status: lifecycle(task.status) }
      );
    }
    notifyWebBuildChange(agentId, { sessionId, taskId, runId, workspace });
  }

  // A history write failure cannot roll back a launched CLI. Returning a
  // failed dispatch to the browser would invite a duplicate paid run.
  const reportFailure = () =>
    console.warn('[Web Build] Could not update desktop Build history. The primary task is still available.');
  try {
    const saved = getTask(taskId);
    if (!saved) return;
    sync({ ...saved, status: started.status }, true);
    if (lifecycle(started.status) === 'active')
      observeBuildStatus(taskId, (task) => {
        try {
          sync(task, false);
        } catch {
          reportFailure();
        }
      });
  } catch {
    reportFailure();
  }
}
