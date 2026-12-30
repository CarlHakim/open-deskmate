/** No native interface or provider credentials belong in this contract. */
export const webPermissions = {
  history: 'Organise and delete chats',
  chat: 'Send messages and edit prompts',
  upload: 'Attach files',
  build: 'Start and steer builds',
  files: 'Browse and download project files',
  edit: 'Edit project files',
  inspect: 'Review project Git changes, check code and use the project console',
  preview: 'View project previews',
  input: 'Interact with previews',
  execute: 'Run project scripts and checks',
  terminal: 'Use a terminal',
  push: 'Publish Git changes',
  approve: 'Answer permission requests',
  increase: 'Raise token allowances',
  unlimited: 'Allow unlimited Build tokens',
  subagents: 'Delegate work',
  send: 'Send messages and external actions',
  lab: 'View Harness Lab and use permitted actions',
  trusted: 'Allow unrestricted PC execution',
} as const;
export type WebGrant = keyof typeof webPermissions;
export const webProfiles: Record<'Monitor' | 'Chat' | 'Build' | 'Trusted', WebGrant[]> = {
  Monitor: [],
  Chat: ['chat', 'upload', 'history'],
  Build: ['chat', 'upload', 'history', 'build', 'files', 'edit', 'inspect', 'preview', 'input'],
  Trusted: Object.keys(webPermissions) as WebGrant[],
};
export type WebProfile = keyof typeof webProfiles;
// Unrestricted worker processes cannot enforce individual tool restrictions.
// The project tools below use fixed, host-validated operations instead.
export const fullAgentGrants: readonly WebGrant[] = [
  'trusted',
  'files',
  'edit',
  'execute',
  'terminal',
  'push',
  'approve',
  'subagents',
  'send',
];
export type WebBuildView = 'files' | 'preview' | 'git' | 'terminal' | 'checks' | 'lab';
export interface ProjectCheckReport {
  checked: number;
  parsed: number;
  skipped: number;
  truncated: boolean;
  issues: { path: string; line?: number; problem: string }[];
}
export interface ProjectGitReport {
  repository: boolean;
  branch?: string;
  commit?: string;
  files: { path: string; status: string }[];
  truncated?: boolean;
  detail?: string;
}
export interface ProjectSummary {
  technologies?: string[];
  packageName?: string;
  packageVersion?: string;
  previous?: { status: string; startedAt: string; checks: { kind: string; status: string }[] };
}
export type WebBuildMode = 'project' | 'full' | 'locked';
export interface WebToolAccess {
  id: WebBuildView;
  label: string;
  mode: WebBuildMode;
  description: string;
  missing: WebGrant[];
}
export const projectReviewGrants: WebGrant[] = ['files', 'inspect'];
export const runtimeGrants: WebGrant[] = ['trusted', 'execute'];
export const gitGrants: WebGrant[] = ['trusted', 'files', 'execute'];
export const terminalGrants: WebGrant[] = ['trusted', 'terminal', 'execute'];
export function webBuildAccess(grants: readonly string[]): WebToolAccess[] {
  const missing = (keys: WebGrant[]) => keys.filter((key) => !grants.includes(key));
  const access = (
    id: WebBuildView,
    label: string,
    required: WebGrant[],
    description: string,
    advanced?: [WebGrant[], string]
  ): WebToolAccess => {
    if (advanced && !missing(advanced[0]).length)
      return { id, label, mode: 'full', description: advanced[1], missing: [] };
    const needs = missing(required);
    return { id, label, mode: needs.length ? 'locked' : 'project', description, missing: needs };
  };
  return [
    access(
      'files',
      'Files',
      ['files'],
      grants.includes('edit')
        ? 'Browse, search and edit shared files.'
        : 'Browse, search and download shared files.'
    ),
    access(
      'preview',
      'Preview',
      ['preview'],
      grants.includes('input')
        ? 'View and interact with a preview running on your PC.'
        : 'View a preview running on your PC.',
      [['preview', ...runtimeGrants], 'Start or stop the runtime, review logs and view the preview.']
    ),
    access('git', 'Git', projectReviewGrants, 'Review the branch and tracked file changes without running Git.', [
      gitGrants,
      'Inspect Git history and use permitted repository actions.',
    ]),
    access(
      'terminal',
      'Terminal',
      projectReviewGrants,
      'Use the project console for files, search, Git status and checks. No shell access.',
      [terminalGrants, 'Run commands on the Windows PC.']
    ),
    access(
      'checks',
      'Checks',
      projectReviewGrants,
      'Check source syntax and conflict markers. Review the latest PC check results.',
      [runtimeGrants, 'Run project scripts and review check results.']
    ),
    access('lab', 'Harness Lab', ['lab'], 'View experiments and results for this project.', [
      ['lab', 'trusted', 'approve'],
      'Manage experiments within your spending and execution permissions.',
    ]),
  ];
}
export interface WebSession {
  deviceId: string;
  name: string;
  grants: string[];
  profile: WebProfile;
}
export interface WebDevice extends WebSession {
  projects: string[];
  expires: number;
  lastSeen: number;
}
export interface WebProject {
  id: string;
  agentId: string;
  name: string;
  workspace?: boolean;
}
export interface WebBuildReview {
  id: string;
  project: string;
  agent: string;
  model: string;
  expires: number;
  prompt: string;
  change: string;
  check: string;
  files: string[];
  attachments: string[];
  stagedFiles?: string[];
  allowance: string;
  unrestricted: boolean;
}
export interface WebAdmin {
  enabled: boolean;
  plans?: WebBuildReview[];
  startedTaskId?: string;
  code?: string;
  until?: number;
  pending?: { id: string; name: string; check: string };
  devices: WebDevice[];
  projects: WebProject[];
  audit: { time: number; device: string; action: string }[];
}
export type WebAdminRequest =
  | { op: 'runPlan' | 'dismissPlan'; id: string }
  | { op: 'status' | 'code' | 'cancel' | 'disable' | 'enable' }
  | { op: 'revoke'; id: string }
  | { op: 'approve' | 'update'; id: string; profile: WebProfile; grants: string[]; projects: string[] };
export type WebCall = <T = unknown>(op: string, input?: Record<string, unknown>) => Promise<T>;
export interface WebRequest {
  op: string;
  input: Record<string, unknown>;
  id: string;
}

// Decide consistently which operations can run again after a lost reply.
const queries = new Set([
  'activity',
  'catalog',
  'usage',
  'history',
  'agent.avatar',
  'search',
  'read',
  'media',
  'draft',
  'download',
  'folders',
  'work.list',
  'work.manage',
  'work.budget',
  'work.assignees',
  'work.read',
  'memory.list',
  'task.pending',
  'context',
  'delivery.targets',
  'queue.messages',
  'queue.helpers',
  'assist.automation',
  'scope.list',
  'scope.read',
  'scope.result',
  'tools.projectGit',
  'tools.projectChecks',
  'tools.projectSummary',
  ...'tree read download zip search runtime logs frame presets checks git gitDiscardReview gitBackups gitRestoreReview gitReflog diff conflicts stashes checkpoints checkpointDiff terminalOutput terminals lab fingerprint clipboard'
    .split(' ')
    .map((op) => 'tools.' + op),
]);
const ephemeral = new Set(['tools.previewInput', 'tools.previewOpen', 'tools.previewClose', 'tools.previewResize']);
export function webRequestType(op: string): 'query' | 'ephemeral' | 'change' {
  return op === 'action.result' || queries.has(op) ? 'query' : ephemeral.has(op) ? 'ephemeral' : 'change';
}
export interface WebUpdate {
  revision: number;
  agentRevision: number;
  reset?: boolean;
}
