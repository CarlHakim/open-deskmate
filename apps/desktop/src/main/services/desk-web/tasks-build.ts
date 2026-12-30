import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {
  DEFAULT_BUILD_TOKEN_LIMIT,
  validBuildBudget,
  type BuildBudgetPolicy,
  type BuildDeliverable,
  type TaskConfig,
} from '@accomplish/shared';
import type { StoredTask } from '../../store/taskHistory';
import { getBuildTokenBudget, setBuildTokenBudget } from '../build-mode/token-budget';
import { captureWorkspaceBaseline, resolveAgentWorkspaceRoot } from '../build-mode/file-service';
import { inspectBuildScope } from '../build-mode/scope-inspection';
import { findBuildInputs, saveBuildScope, unavailableBuildInputs } from '../build-mode/task-scope';
import {
  approvedBuildInstructions,
  inferBuildDeliverables,
  needsBuildScopeReview,
  resolveBuildInputs,
} from '../../../renderer/lib/build-task-scope';
import { getBuildUsageStop, isBuildBudgetPause, requestBound } from '../../../renderer/lib/build-usage-stop';
import type { WebAllowance } from '../../../renderer/lib/web-build-budget';
import { stringField, type WebContext } from './context';
import { projectPath, segments } from './project-path';

export function budgetStatus(task: StoredTask) {
  if (!task.buildMode) return null;
  const budget = getBuildTokenBudget(task.buildBudgetScopeId || task.id);
  const reason = getBuildUsageStop(task);
  return { ...budget, paused: isBuildBudgetPause(reason), nextRequest: requestBound(reason) };
}

function policyAccess(ctx: WebContext, mode: BuildBudgetPolicy['mode']) {
  if (mode === 'auto') ctx.require('increase');
  if (mode === 'unlimited' || mode === 'warn') ctx.require('increase', 'unlimited');
}

export function checkBudgetChange(ctx: WebContext, value: unknown, initial = false): WebAllowance {
  if (value === null) {
    policyAccess(ctx, 'unlimited');
    return null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) throw Error('Enter a positive whole number of tokens.');
    if (!initial || value > DEFAULT_BUILD_TOKEN_LIMIT) ctx.require('increase');
    return value;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Choose a Build allowance mode and amount.');
  const policy = { ...value } as BuildBudgetPolicy;
  const keys = ['mode', 'limit'];
  if (policy.mode !== 'unlimited') keys.push('warnings');
  if (policy.mode === 'auto') keys.push('increment', 'maximum', 'notify');
  if (Object.keys(policy).some((key) => !keys.includes(key)) || !validBuildBudget(policy))
    throw Error('Enter positive whole tokens. The maximum must cover the starting limit.');
  policyAccess(ctx, policy.mode);
  if (policy.mode === 'fixed' && (!initial || policy.limit > DEFAULT_BUILD_TOKEN_LIMIT)) ctx.require('increase');
  return policy;
}

export function changeBudget(ctx: WebContext, scope: string, value: unknown, initial = false) {
  const checked = checkBudgetChange(ctx, value, initial);
  return setBuildTokenBudget(scope, checked ?? { mode: 'unlimited', limit: getBuildTokenBudget(scope).limit });
}

export function checkBudgetAccess(ctx: WebContext, task: StoredTask) {
  const mode = budgetStatus(task)?.policy?.mode;
  if (mode) policyAccess(ctx, mode);
}

export function buildProject(ctx: WebContext, agentId: string, id: unknown, previous?: StoredTask) {
  ctx.require('build', 'files');
  const projectId = stringField(id);
  const project = ctx.project(projectId);
  if (agentId !== project.agentId) throw Error('Choose a project belonging to this agent.');
  const agentRoot = resolveAgentWorkspaceRoot(agentId);
  const relative = path.relative(agentRoot, project.root);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw Error('Choose a project inside the agent workspace.');
  if (previous) {
    const saved = path.resolve(agentRoot, previous.buildWorkspaceRelativePath || previous.workingDirectory || '.');
    if (path.relative(saved, project.root) !== '') throw Error('Choose the original project for this Build task.');
  }
  return { projectId, root: project.root, agentRoot, relative: relative.split(path.sep).join('/') || '.' };
}

type Plan = { change: string; check: string; files: string[]; inspected: string[] };
type Prepared = { config: Partial<TaskConfig> } | { plan: Plan };

export function planFields(raw: unknown) {
  const approval = raw as Record<string, unknown>;
  const change = stringField(approval?.change, 4000);
  const check = stringField(approval?.check, 2000);
  if (!Array.isArray(approval.files) || !approval.files.length || approval.files.length > 32)
    throw Error('Choose up to 32 files for the approved change.');
  return { change, check, files: approval.files.map((file) => stringField(file, 400)) };
}

// Use the same bounded inspection, immutable checkpoint and output verification
// as desktop Build. An open-ended prompt spends no tokens before scope review.
export async function prepareBuild(
  ctx: WebContext,
  input: Record<string, unknown>,
  config: TaskConfig,
  previous?: StoredTask,
  reviewed?: () => void,
  stagedFiles: string[] = []
): Promise<Prepared> {
  const agentId = config.agentId!;
  const { root, relative, agentRoot } = buildProject(ctx, agentId, input.projectId, previous);
  const scope = previous?.buildBudgetScopeId || previous?.id || randomUUID();
  const base = {
    buildMode: true,
    workingDirectory: root,
    buildWorkspaceRelativePath: relative,
    buildBudgetScopeId: scope,
  };
  if (previous) checkBudgetAccess(ctx, previous);
  if (input.approved === undefined && needsBuildScopeReview(config.prompt)) {
    const { suggestions, inspected } = await inspectBuildScope(agentRoot, root);
    const first = suggestions[0];
    return {
      plan: { inspected, change: first?.change ?? '', check: first?.check ?? '', files: first ? [first.file] : [] },
    };
  }

  let objective = config.prompt.slice(0, 4000);
  let criteria: string | undefined;
  let files = inferBuildDeliverables(config.prompt);
  let instructions = '';
  if (input.approved !== undefined) {
    if (reviewed) reviewed();
    else ctx.require('approve');
    const approval = planFields(input.approved);
    objective = approval.change;
    criteria = approval.check;
    files = approval.files.map((name): BuildDeliverable => {
      const target = projectPath(root, name, true);
      return { path: name, operation: fs.existsSync(target) ? 'update' : 'create' };
    });
    instructions = approvedBuildInstructions({ change: objective, check: criteria, files });
  }
  for (const file of files) segments(file.path);
  const { sources, issue, guidance } = await resolveBuildInputs(
    {
      prompt: config.prompt,
      hasAttachments: !!config.attachedFiles?.length || !!stagedFiles.length,
      workspaceAttachments: stagedFiles,
    },
    async (paths) => unavailableBuildInputs(root, paths),
    (names) => findBuildInputs(root, names)
  );
  if (issue) throw Error(issue);
  for (const file of sources) projectPath(root, file);
  if (!ctx.active() || ctx.project(stringField(input.projectId)).root !== root)
    throw Error('This project is no longer available.');
  if (!previous && input.limit !== undefined) changeBudget(ctx, scope, input.limit, true);
  else getBuildTokenBudget(scope);
  const baseline =
    config.privacyMode === 'incognito' ? undefined : await captureWorkspaceBaseline(agentId, relative, scope);
  reviewed?.();
  if (baseline) {
    const outputs = files.map((file) => file.path);
    saveBuildScope(baseline.baselineId, scope, root, {
      objective,
      criteria,
      sourceFiles: sources,
      outputs,
      ...(criteria && { editPaths: outputs }),
    });
  }
  return {
    config: {
      ...base,
      buildBaselineId: baseline?.baselineId,
      buildRequestId: randomUUID(),
      buildDeliverables: files.length ? files : undefined,
      systemPromptAppend: [instructions, guidance].filter(Boolean).join('\n'),
    },
  };
}
