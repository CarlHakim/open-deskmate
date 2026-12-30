import path from 'node:path';
import type { BuildTaskSession } from '@accomplish/shared';
import { retainedBuildSessions } from '../../store/buildTaskHistory';
import { getTask, saveTask, webTaskIndex, type StoredTask } from '../../store/taskHistory';
import { resolveAgentWorkspaceRoot } from '../build-mode/file-service';
import type { WebContext } from './context';

type Index = ReturnType<typeof webTaskIndex>;
type Entry = { task: StoredTask; session?: BuildTaskSession };
const active = (task: Pick<StoredTask, 'status'>) =>
  ['running', 'waiting_permission', 'pending', 'queued'].includes(task.status);
const latest = (session: BuildTaskSession) =>
  session.runs.find((r) => r.id === session.activeRunId) ?? session.runs.at(-1);

// A desktop Build conversation may span multiple runs. A scoped task whose
// session was removed must not silently become a separate legacy chat.
function links(sessions: BuildTaskSession[]) {
  const result = new Map<string, BuildTaskSession | null>();
  for (const session of sessions) {
    for (const { taskId } of session.runs) {
      if (!taskId) continue;
      result.set(taskId, result.has(taskId) && result.get(taskId) !== session ? null : session);
    }
  }
  return result;
}

// Some older desktop runs predate buildMode and/or the task's workspace
// field. Fill only missing values from a unique session link. Never override
// a conflicting task, infer a workspace from a title, or rewrite it on read.
function projectRun(session: BuildTaskSession, task: StoredTask) {
  if (
    task.agentId !== session.agentId ||
    task.buildMode === false ||
    task.chatDelivery ||
    task.parentTaskId ||
    task.hiddenFromHistory ||
    task.privacyMode === 'incognito' ||
    (task.buildBudgetScopeId && task.buildBudgetScopeId !== session.id)
  )
    return;
  const root = resolveAgentWorkspaceRoot(session.agentId);
  const workspace = session.execution.workspaceRelativePath || '.';
  const target = path.resolve(root, workspace);
  for (const saved of [task.buildWorkspaceRelativePath, task.workingDirectory]) {
    if (saved && path.relative(target, path.resolve(root, saved))) return;
  }
  return { ...task, buildMode: true, buildBudgetScopeId: session.id, buildWorkspaceRelativePath: workspace };
}

function allowed(session: BuildTaskSession, tasks: Index, ctx: WebContext, byRun: ReturnType<typeof links>) {
  const ids = new Set(session.runs.map((r) => r.taskId));
  for (const taskId of ids) {
    if (!taskId) continue;
    if (byRun.get(taskId) !== session) return false;
    if (!tasks.has(taskId)) continue;
    const raw = tasks.get(taskId);
    const task = raw && projectRun(session, raw);
    if (!task || !ctx.visible(task)) return false;
  }
  return true;
}

// General task history is capped across all agents. Desktop Build history
// retains its own conversations longer. Never copy a conversation back into
// general history to display the picker or to read a page of messages.
function retainedTask(session: BuildTaskSession, ctx: WebContext): StoredTask | undefined {
  const run = latest(session);
  if (!run?.taskId || active(run) || !ctx.grants.includes('build') || !ctx.grants.includes('files')) return;
  const task: StoredTask = {
    id: run.taskId,
    agentId: session.agentId,
    buildMode: true,
    buildWorkspaceRelativePath: session.execution.workspaceRelativePath || '.',
    buildBudgetScopeId: session.id,
    usageProjectId: session.execution.usageProjectId,
    status: run.status,
    createdAt: session.createdAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    summary: session.title,
    prompt: '',
    messages: [],
  };
  return ctx.visible(task) ? task : undefined;
}

export function conversationIndex(ctx: WebContext, agentId: string): Entry[] {
  const tasks = webTaskIndex(agentId);
  const sessions = retainedBuildSessions();
  const byRun = links(sessions);
  const rows: Entry[] = [];
  for (const raw of tasks.values()) {
    if (!raw) continue;
    const session = byRun.get(raw.id);
    if (session && latest(session)?.taskId === raw.id) {
      const task = projectRun(session, raw);
      if (task && allowed(session, tasks, ctx, byRun)) rows.push({ task, session });
    } else if (session === undefined && (!raw.buildBudgetScopeId || active(raw)) && ctx.visible(raw)) {
      // A live task still needs its Stop control before its first history sync.
      rows.push({ task: raw });
    }
  }
  for (const session of sessions) {
    if (session.agentId !== agentId) continue;
    const id = latest(session)?.taskId;
    if (!id || tasks.has(id) || byRun.get(id) !== session) continue;
    const task = retainedTask(session, ctx);
    if (task && allowed(session, tasks, ctx, byRun)) rows.push({ task, session });
  }
  return rows;
}

const detached = new WeakSet<StoredTask>();

function transcript(session: BuildTaskSession, task: StoredTask) {
  if (!task.messages.length) return session.messages;
  const prompts = new Set(task.messages.filter((m) => m.type === 'user').map((m) => m.content.trim()));
  const messages = new Map(
    session.messages
      .filter((m) => !(m.type === 'user' && m.id.startsWith('local-build-goal-') && prompts.has(m.content.trim())))
      .map((m) => [m.id, m])
  );
  // The latest run may only cover the last turn. Prefer its up-to-date
  // messages on duplicates, while preserving earlier runs and local goals.
  for (const message of task.messages) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function selectedBuild(ctx: WebContext, id: string, saved?: StoredTask): StoredTask | undefined {
  if (saved?.privacyMode === 'incognito') return saved;
  const byRun = links(retainedBuildSessions(undefined, id));
  const session = byRun.get(id);
  if (session === undefined && (!saved?.buildBudgetScopeId || active(saved))) return saved;
  if (!session || latest(session)?.taskId !== id) return;
  const task = saved ? projectRun(session, saved) : retainedTask(session, ctx);
  if (!task || !allowed(session, webTaskIndex(session.agentId), ctx, byRun)) return;
  if (active(task) || !ctx.grants.includes('build') || !ctx.grants.includes('files')) return task;
  const result = {
    ...task,
    summary: session.title,
    buildBudgetScopeId: session.id,
    sessionId: task.sessionId || latest(session)?.sessionId,
    prompt: task.prompt || session.titleSourcePrompt,
    messages: transcript(session, task),
  };
  if (!saved) detached.add(result);
  return result;
}

// Run only at the final, authenticated dispatch point. resumeDesktopSessionRequest
// needs the existing record for the original agent, transcript and budget scope.
export function restoreForFollowUp(ctx: WebContext, task: StoredTask) {
  if (!detached.has(task)) return;
  ctx.require('files', 'build');
  if (getTask(task.id) || !ctx.visible(task)) throw Error('This Build chat changed. Reopen it before sending.');
  saveTask(task);
}
