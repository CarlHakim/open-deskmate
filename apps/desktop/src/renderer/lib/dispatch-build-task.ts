import type { Task, TaskConfig } from '@accomplish/shared';
import type { getAccomplish } from './accomplish';

/** Free a stalled status read or Stop request without claiming the worker has exited. */
export async function awaitBuildResponse<T>(response: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([response, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 8000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export function canStartRuntimeRepair(
  runtime: { status: string; healthy?: boolean; autoRepairRequestedAt?: string },
  task: Pick<Task, 'status' | 'completedAt'> | null | undefined, after: number,
) {
  if (runtime.status !== 'error' || runtime.healthy === true) return false;
  const requested = Date.parse(runtime.autoRepairRequestedAt ?? '');
  if (!(requested > after)) return false;
  // Only a genuinely new incident may launch an independent repair after completion.
  return !task || (task.status === 'completed' && requested > Date.parse(task.completedAt ?? ''));
}

type BuildTaskDispatch = Pick<ReturnType<typeof getAccomplish>, 'startTask' | 'resumeSession'>;
type BuildRun = {
  prompt: string;
  scopeId: string;
  agentId: string;
  workingDirectory: string;
  workspaceRelativePath: string;
  baselineId?: string;
  buildDeliverables?: TaskConfig['buildDeliverables'];
  usageProjectId: string | null;
  attachedFiles?: string[];
  resume?: { sessionId: string; taskId: string };
  budgetPausedTask?: Pick<Task, 'id' | 'sessionId' | 'prompt' | 'attachedFiles' | 'buildDeliverables' | 'result'> & Partial<Pick<Task, 'messages'>>;
};

/** Both operator prompts and automatic repairs draw on the Build history session's allowance. */
export function dispatchBuildTask(api: BuildTaskDispatch, run: BuildRun): Promise<Task> {
  const deliverables = run.budgetPausedTask?.buildDeliverables ?? run.buildDeliverables;
  const options = {
    buildMode: true,
    buildBudgetScopeId: run.scopeId,
    buildBaselineId: run.baselineId,
    buildWorkspaceRelativePath: run.workspaceRelativePath || '.',
    workingDirectory: run.workingDirectory,
    ...(deliverables?.length ? { buildDeliverables: deliverables } : {}),
  };
  const paused = run.budgetPausedTask;
  const resume = paused ? (paused.sessionId ? { sessionId: paused.sessionId, taskId: paused.id } : undefined) : run.resume;
  if (resume) {
    const unsent = paused?.result?.buildNoRequestsDispatched === true;
    // Task.prompt may belong to a previous request in this conversation.
    const latest = unsent ? paused.messages?.slice().reverse().find(message => message.type === 'user') : undefined;
    const original = latest?.content.replace(/\n\n📎 Attached files:\n  [^]*$/, '') || paused?.prompt;
    return api.resumeSession(resume.sessionId, unsent && original ? original : run.prompt, resume.taskId,
      unsent ? paused.attachedFiles : paused ? undefined : run.attachedFiles,
      undefined, run.usageProjectId, { ...options, newBuildRequest: !paused });
  }
  // A preflight pause can happen before the CLI creates any conversation to continue.
  return api.startTask({ ...options, prompt: paused?.prompt || run.prompt, agentId: run.agentId,
    attachedFiles: paused ? paused.attachedFiles : run.attachedFiles,
    usageProjectId: run.usageProjectId });
}
