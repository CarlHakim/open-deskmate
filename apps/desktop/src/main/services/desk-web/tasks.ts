import path from 'node:path';
import type { SelectedModel, TaskConfig } from '@accomplish/shared';
import { budgetDescription, spendingCeiling } from '../../../renderer/lib/web-build-budget';
import {
  createDesktopTaskId,
  ensureDesktopRuntimeServices,
  maybeStartDesktopMockTask,
  resolveDesktopTaskWorkspaceRoot,
  resumeDesktopSessionRequest,
  startDesktopTaskRequest,
} from '../../runtime/desktop-agent-engine';
import { getAgent } from '../../store/agents';
import { listUsageProjects } from '../../store/usageProjects';
import { clearTaskModelOverride, setTaskModelOverride } from '../../store/taskModelOverrides';
import type { StoredTask } from '../../store/taskHistory';
import { composeAgentSystemPromptAppend, getAgentContext, resolveSelectedModelForTask } from '../agent-context';
import { webModelProviders } from './models';
import { decideBuildReview } from '../build-mode/task-review';
import { findBuildSessionForTask } from '../../store/buildTaskHistory';
import { stringField, type WebContext } from './context';
import { resolveStagedAnswer, visibleTask } from './workspaces';
import { notifyWebBuildChange, taskWindow } from './tasks-window';
import { checkBuildSession, trackWebBuild, withBuildSession } from './tasks-history';
import { restoreForFollowUp } from './build-history';
import {
  budgetStatus,
  buildProject,
  changeBudget,
  checkBudgetAccess,
  checkBudgetChange,
  planFields,
  prepareBuild,
} from './tasks-build';
import { offerPlan } from './scope-reviews';
import { acknowledge, approval, correct, isRunning, pending, stop, subagent, turnRevision } from './tasks-control';
import { getWebRun, trustedTools, webConfig } from './tasks-policy';
export { setWebTaskWindow } from './tasks-window';

type Input = Record<string, unknown>;
const busy = new Set<string>();

function chooseModel(input: unknown): SelectedModel | undefined {
  if (input == null) return;
  const data = input as Partial<SelectedModel>;
  const provider = webModelProviders().find((item) => item.id === data.provider);
  const model = provider?.models.find((item) => item.fullId === data.model);
  if (!provider || !model) throw Error('Choose a model configured on the PC.');
  return { provider: provider.id, model: model.fullId, baseUrl: provider.baseUrl };
}

function attachments(ctx: WebContext, ids: unknown) {
  if (ids === undefined) return;
  if (!Array.isArray(ids) || ids.length > 20) throw Error('Attach up to 20 files.');
  if (!ids.length) return;
  ctx.require('upload');
  return ids.map((id) => ctx.upload(stringField(id)));
}

function bindAgent(ctx: WebContext, config: TaskConfig, projectId?: string) {
  const agent = getAgentContext(config.agentId);
  if (agent.agentId !== config.agentId) throw Error('The selected agent is unavailable.');
  webConfig(ctx, config, projectId);
  const tools = getWebRun(config)?.tools;
  const limits = tools
    ? [
        'This request comes from a device with restricted tools. Use only tools offered on this turn.',
        tools.root
          ? 'Use project_list for folder contents and project_search for filenames or literal text when available. Start at the project root and narrow the search before asking for a path. Read individual project files' +
            (tools.edit ? ' and use edit or write where permitted.' : ' without changing them.')
          : '',
        tools.inspect
          ? 'Use project_check for static syntax and conflict checks only. It cannot run tests or confirm a build. project_git_status compares tracked files with the staging area only. Report incomplete scans and do not claim a clean working tree.'
          : '',
        'Do not run commands, delegate, use connectors or claim to have performed unavailable operations. Report which checks still require the PC.',
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  config.systemPromptAppend = composeAgentSystemPromptAppend({
    agent: agent.agent,
    agentSystemPromptAppend: agent.systemPromptAppend,
    requestSystemPromptAppend: [config.systemPromptAppend, limits].filter(Boolean).join('\n'),
  });
  return config;
}

function requireCurrent(ctx: WebContext, input: Input) {
  const task = withBuildSession(visibleTask(ctx, input.taskId));
  if (task.hiddenFromHistory || task.parentTaskId) throw Error('Use the parent task to control this agent.');
  if (turnRevision(task) !== input.revision) throw Error('This task changed. Refresh it before trying again.');
  return task;
}

async function dispatch(
  ctx: WebContext,
  input: Input,
  previous?: StoredTask,
  paused = false,
  reviewed?: () => void
) {
  const buildMode = previous ? !!previous.buildMode : input.buildMode === true;
  ctx.require(buildMode ? 'build' : 'chat');
  // Capture an independently validated copy before scope inspection, sharing or
  // any asynchronous work. Continuations always use the existing PC ledger.
  const initialBudget =
    buildMode && !previous && input.limit !== undefined ? checkBudgetChange(ctx, input.limit, true) : undefined;
  if (
    !previous &&
    input.privacyMode !== undefined &&
    input.privacyMode !== 'incognito' &&
    input.privacyMode !== 'normal'
  )
    throw Error('Choose a normal or Incognito chat.');
  if (previous && isRunning(previous.id)) throw Error('This task is still running.');
  if (previous) checkBuildSession(previous);
  const agentId = stringField(previous ? previous.agentId : input.agentId, 64);
  const agent = getAgent(agentId);
  if (!agent) throw Error('Choose an available agent.');
  const taskId = previous?.id || createDesktopTaskId();
  const projectId = input.projectId ? stringField(input.projectId) : undefined;
  const project = projectId ? ctx.project(projectId) : undefined;
  if (project) ctx.require('files');
  if (project && project.agentId !== agentId) throw Error('Choose a project belonging to the agent.');
  const privacyMode = previous
    ? (previous.privacyMode ?? 'normal')
    : input.privacyMode === 'incognito'
      ? 'incognito'
      : 'normal';
  const model = previous ? undefined : chooseModel(input.model);
  const usageProjectId = previous
    ? previous.usageProjectId
    : input.usageProjectId
      ? stringField(input.usageProjectId)
      : null;
  if (!previous && usageProjectId && !listUsageProjects().some((p) => p.id === usageProjectId))
    throw Error('Choose an active project for token tracking.');
  const config: TaskConfig = {
    taskId,
    agentId,
    privacyMode,
    buildMode,
    workingDirectory: project?.root,
    usageProjectId: usageProjectId ?? null,
    prompt: paused
      ? 'Continue the same Build task from the saved progress. Verify the remaining work.'
      : stringField(input.prompt, 100000),
    attachedFiles: paused ? undefined : attachments(ctx, input.attachmentIds),
  };
  if (privacyMode === 'incognito' && (config.attachedFiles?.length || config.usageProjectId))
    throw Error('Start a regular chat to attach files or assign a workboard.');
  if (input.staged !== undefined && (previous || privacyMode === 'incognito' || !buildMode || !projectId))
    throw Error('A staged answer can only be used to start a regular Build in its own project.');
  const staged = input.staged === undefined ? undefined : resolveStagedAnswer(ctx, projectId, input.staged);
  if (!paused && input.sharePlan === true) {
    if (privacyMode === 'incognito' || !buildMode || !projectId)
      throw Error('Only a regular Build plan can be reviewed on another device.');
    buildProject(ctx, agentId, projectId, previous);
    if (previous) checkBudgetAccess(ctx, previous);
    const approved = planFields(input.approved);
    const budget = previous && budgetStatus(previous);
    const allowance = budgetDescription(budget ? (budget.policy ?? budget.limit) : initialBudget);
    const selected = model ?? resolveSelectedModelForTask(previous?.id, agentId);
    const modelSnapshot = JSON.stringify(selected);
    const policySnapshot = JSON.stringify(budget?.policy);
    const captured = {
      taskId: previous?.id,
      revision: previous ? stringField(input.revision) : undefined,
      agentId,
      projectId,
      buildMode: true,
      prompt: config.prompt,
      usageProjectId,
      approved,
      staged: input.staged,
      attachmentIds: config.attachedFiles ? [...(input.attachmentIds as string[])] : undefined,
      limit: initialBudget,
      model: model ? { provider: model.provider, model: model.model } : undefined,
    };
    return offerPlan(
      ctx,
      projectId,
      {
        agent: agent.name || agentId,
        prompt: config.prompt,
        allowance,
        ...approved,
        attachments: (config.attachedFiles || []).map((file) => path.basename(file)),
        stagedFiles: staged?.files,
        model: selected?.model || 'PC default',
      },
      (check) =>
        tasks(ctx, previous ? 'continue' : 'start', captured, () => {
          check();
          const current = model ? chooseModel(captured.model) : resolveSelectedModelForTask(previous?.id, agentId);
          if (!getAgent(agentId) || JSON.stringify(current) !== modelSnapshot)
            throw Error('The agent model changed. Review the request again.');
          if (previous) {
            const latest = budgetStatus(previous);
            if (latest?.limit !== budget?.limit || JSON.stringify(latest?.policy) !== policySnapshot)
              throw Error('The Build allowance changed. Review the request again.');
          }
        }),
      (viewer) => {
        if (!trustedTools(ctx) && ctx.grants.includes('inspect')) viewer.require('inspect');
        if (previous) checkBudgetAccess(viewer, previous);
        else if (captured.limit !== undefined) checkBudgetChange(viewer, captured.limit, true);
      }
    );
  }
  if (paused && previous) {
    checkBudgetAccess(ctx, previous);
    const workspace = buildProject(ctx, agentId, projectId, previous);
    config.buildWorkspaceRelativePath = workspace.relative;
    config.buildBudgetScopeId = previous.buildBudgetScopeId || previous.id;
    config.buildBaselineId = previous.buildBaselineId;
    config.buildRequestId = previous.buildRequestId;
    config.buildDeliverables = previous.buildDeliverables;
    if (!previous.sessionId || previous.result?.buildNoRequestsDispatched) {
      const last = previous.messages
        .slice()
        .reverse()
        .find((m) => m.type === 'user');
      config.prompt = last?.content.replace(/\n\n📎 Attached files:\n  [^]*$/, '') || previous.prompt;
      config.attachedFiles = previous.attachedFiles;
    }
  } else if (buildMode) {
    const result = await prepareBuild(
      ctx,
      { ...input, limit: initialBudget },
      config,
      previous,
      reviewed,
      staged?.files
    );
    if ('plan' in result) return result;
    Object.assign(config, result.config);
    if (staged) {
      // Revalidate after the asynchronous file scan and checkpoint. Keep the
      // reviewed user prompt separate from untrusted answer content.
      const current = resolveStagedAnswer(ctx, projectId, input.staged);
      config.systemPromptAppend = [config.systemPromptAppend, current.instructions].filter(Boolean).join('\n');
    }
  }
  if (previous && !paused) requireCurrent(ctx, input);
  if (previous) checkBuildSession(previous);
  reviewed?.();
  const window = taskWindow();
  ensureDesktopRuntimeServices({
    window,
    resolveTaskWorkspaceRoot: (id) =>
      resolveDesktopTaskWorkspaceRoot(id, (key) => (key ? getAgentContext(key).workspaceRoot || '' : '')),
  });
  const sender = window.webContents;
  if (privacyMode === 'incognito') ctx.privateTask(taskId);
  const validatedConfig = bindAgent(ctx, { ...config }, projectId);
  if (previous) restoreForFollowUp(ctx, previous);
  const mock = maybeStartDesktopMockTask(window, validatedConfig);
  if (mock) trackWebBuild(mock);
  else if (previous?.sessionId) {
    const resumed = await resumeDesktopSessionRequest({
      window,
      sender,
      validatedSessionId: previous.sessionId,
      validatedPrompt: config.prompt,
      validatedExistingTaskId: taskId,
      privacyMode,
      attachedFiles: config.attachedFiles,
      usageProjectId: config.usageProjectId,
      resumeOptions: { ...config, newBuildRequest: buildMode && !paused },
      applyAgentContext: (seed) =>
        bindAgent(ctx, { ...seed, systemPromptAppend: config.systemPromptAppend }, projectId),
    });
    trackWebBuild(resumed);
  } else {
    if (model) setTaskModelOverride(taskId, model);
    try {
      trackWebBuild(await startDesktopTaskRequest({ window, sender, validatedConfig }));
    } catch (error) {
      if (model) clearTaskModelOverride(taskId);
      throw error;
    }
  }
  return { taskId };
}

export async function tasks(ctx: WebContext, op: string, input: Input, reviewed?: () => void): Promise<unknown> {
  ctx.require();
  if (op === 'start') return dispatch(ctx, input, undefined, false, reviewed);
  if (op === 'pending') return pending(ctx, withBuildSession(visibleTask(ctx, input.taskId)));
  const task = requireCurrent(ctx, input);
  const taskId = task.id;
  ctx.require(task.buildMode ? 'build' : 'chat');
  if (busy.has(taskId)) throw Error('Another action on this task is in progress.');
  busy.add(taskId);
  try {
    if (op === 'continue') return await dispatch(ctx, input, task, false, reviewed);
    if (op === 'stop') await stop(task);
    else if (op === 'approval') await approval(ctx, task, input);
    else if (op === 'subagent') await subagent(ctx, task, input);
    else if (task.buildMode && task.agentId) {
      buildProject(ctx, task.agentId, input.projectId, task);
      if (op === 'correct') correct(ctx, task, input);
      else if (op === 'recovery') acknowledge(ctx, task, input);
      else if (op === 'review') {
        ctx.require('approve');
        checkBuildSession(task);
        const agent = task.agentId;
        const review = task.result?.buildReview;
        if (
          typeof input.accept !== 'boolean' ||
          isRunning(taskId) ||
          !review ||
          review.status !== 'pending' ||
          review.id !== input.reviewId ||
          task.status !== 'interrupted'
        )
          throw Error('This review is no longer pending.');
        const feedback = input.feedback === undefined ? '' : stringField(input.feedback, 2000, true);
        const window = taskWindow();
        const updated = await decideBuildReview(agent, taskId, review.id, input.accept, feedback, () => {
          ctx.require('approve', 'build', 'files');
          const current = requireCurrent(ctx, input);
          buildProject(ctx, agent, input.projectId, current);
          checkBuildSession(current);
        });
        if (!window.isDestroyed() && !window.webContents.isDestroyed())
          window.webContents.send('task:update', { taskId, type: 'complete', result: updated.result });
        const session = findBuildSessionForTask(updated);
        notifyWebBuildChange(
          agent,
          session?.activeRunId
            ? {
                sessionId: session.id,
                taskId,
                runId: session.activeRunId,
                workspace: session.execution.workspaceRelativePath,
              }
            : undefined
        );
      } else if (op === 'budget') {
        checkBuildSession(task);
        const status = budgetStatus(task);
        const resume = input.resume === true;
        if (resume && (!status?.paused || isRunning(taskId)))
          throw Error('This task is no longer paused for tokens.');
        if (input.staged !== undefined) throw Error('A staged answer can only be used to start a new Build.');
        const change = checkBudgetChange(ctx, input.limit);
        const ceiling = spendingCeiling(change);
        if (ceiling !== undefined && status) {
          const committed = status.used + status.reserved;
          if (resume && ceiling < committed + (status.nextRequest || 1))
            throw Error('This allowance is still too small for the next request.');
          if (ceiling < committed) throw Error('The task cap must cover used and reserved tokens.');
        }
        if (resume && (!task.sessionId || task.result?.buildNoRequestsDispatched) && task.attachedFiles?.length) {
          ctx.require('upload');
          if (!trustedTools(ctx) && !task.attachedFiles.every((file) => ctx.ownsUpload?.(file)))
            throw Error('Resume this attached-file request on the original device or reattach the files.');
        }
        changeBudget(ctx, task.buildBudgetScopeId || taskId, change);
        if (resume) return await dispatch(ctx, input, task, true);
      } else throw Error('Unknown Build command.');
    } else throw Error('Unknown task command.');
    return { taskId };
  } finally {
    busy.delete(taskId);
  }
}
