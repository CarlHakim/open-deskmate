import type { Task, TaskConfig } from '@accomplish/shared';
import type { getAccomplish } from './accomplish';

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
  budgetPausedTask?: Pick<Task, 'id' | 'sessionId' | 'prompt' | 'attachedFiles' | 'buildDeliverables'>;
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
    return api.resumeSession(resume.sessionId, run.prompt, resume.taskId, paused ? undefined : run.attachedFiles,
      undefined, run.usageProjectId, { ...options, newBuildRequest: !paused });
  }
  // A preflight pause can happen before the CLI creates any conversation to continue.
  return api.startTask({ ...options, prompt: paused?.prompt || run.prompt, agentId: run.agentId,
    attachedFiles: paused ? paused.attachedFiles : run.attachedFiles,
    usageProjectId: run.usageProjectId });
}
