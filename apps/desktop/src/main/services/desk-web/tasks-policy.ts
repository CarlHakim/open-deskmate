import type { TaskConfig } from '@accomplish/shared';
import {
  fullAgentGrants,
  projectReviewGrants,
  type ProjectCheckReport,
  type ProjectGitReport,
} from '@shared/types/desk-web';
import type { WebContext } from './context';

// An unrestricted CLI can call Git, start programs or contact external
// services independently of the MCP tool names. Require the complete set.
export const trustedTools = (ctx: WebContext) => fullAgentGrants.every((grant) => ctx.grants.includes(grant));

export type ToolPolicy = { root?: string; edit: boolean; inspect?: true };
export type WebRun = {
  deviceId: string;
  tools?: ToolPolicy;
  check: () => void;
  inspect?: (op: 'tree' | 'search', input: Record<string, unknown>) => Promise<unknown>;
  review?: (op: 'check' | 'git_status') => Promise<ProjectCheckReport | ProjectGitReport>;
};
// Object spread preserves this main-process-only marker. It cannot be
// supplied by browser JSON or revived from a stored conversation.
const webRun = Symbol('webRun');
export function getWebRun(config?: TaskConfig | null): WebRun | undefined {
  return (config as (TaskConfig & { [webRun]?: WebRun }) | undefined)?.[webRun];
}

export function webConfig(ctx: WebContext, config: TaskConfig, projectId?: string): TaskConfig {
  const project = projectId ? ctx.project(projectId) : undefined;
  const root = ctx.grants.includes('files') ? project?.root : undefined;
  const tools: ToolPolicy | undefined = trustedTools(ctx)
    ? undefined
    : { root, edit: !!root && ctx.grants.includes('edit') };
  if (tools?.root && config.buildMode && projectReviewGrants.every((grant) => ctx.grants.includes(grant)))
    tools.inspect = true;
  const check = () => {
    if (!ctx.active()) throw Error('This device is no longer paired.');
    if (tools?.root) ctx.require('files');
    if (tools?.edit) ctx.require('edit');
    if (projectId) {
      const current = ctx.project(projectId);
      if (current.agentId !== config.agentId || current.root !== config.workingDirectory) {
        throw Error('The selected project changed. Select it again.');
      }
    }
  };
  check();
  const run: WebRun = { deviceId: ctx.deviceId, tools, check };
  if (tools?.root) {
    const root = tools.root;
    run.inspect = async (op, input) => {
      if (op !== 'tree' && op !== 'search') throw Error('Unsupported project operation.');
      const { fileTools } = await import('./tools-files');
      check();
      return fileTools(ctx, root, op, input);
    };
    if (tools.inspect && projectId) {
      run.review = async (op) => {
        const verify = () => {
          check();
          ctx.require(...projectReviewGrants);
        };
        verify();
        if (op === 'check') {
          const { projectChecks } = await import('./project-checks');
          verify();
          const result = await projectChecks(ctx, projectId, root);
          verify();
          return result;
        }
        if (op === 'git_status') {
          const { projectGit } = await import('./project-git');
          verify();
          const result = await projectGit(ctx, projectId);
          verify();
          return result;
        }
        throw Error('Unsupported project review.');
      };
    }
  }
  return Object.assign(config, { [webRun]: run });
}

// A more limited device may monitor or stop a desktop run. It cannot
// inject instructions into a worker with more power than its own.
export function checkLiveAccess(ctx: WebContext, config?: TaskConfig | null) {
  const run = getWebRun(config);
  run?.check();
  const policy = run?.tools;
  if (policy?.inspect) ctx.require(...projectReviewGrants);
  if (!policy && trustedTools(ctx)) return;
  if (!policy) throw Error('This task uses full desktop tools. Respond on a trusted device.');
  if (policy.root) {
    ctx.require('files');
    if (!ctx.projects().some((p) => p.agentId === config?.agentId && ctx.project(p.id).root === policy.root))
      throw Error('This project is unavailable.');
  }
  if (policy.edit) ctx.require('edit');
}
