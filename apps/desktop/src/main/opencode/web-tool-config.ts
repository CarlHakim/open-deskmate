import type { OllamaToolMode, PermissionPolicySettings } from '@accomplish/shared';

// Restricted devices never use the deferred desktop registry to find project
// files. Keep the fixed project operations independent of shell access.
export function webAgentTools(
  mode: 'read' | 'edit' | undefined,
  questions: boolean,
  settings: PermissionPolicySettings,
  ollama?: OllamaToolMode,
  inspect = false
) {
  const blocked = new Set(settings.runtime.blockedToolNames.map((k) => k.trim().toLowerCase()));
  const allowed = new Set(settings.runtime.allowedToolNames.map((k) => k.trim().toLowerCase()));
  const permits = (tool: string) =>
    !blocked.has(tool) && (settings.runtime.defaultToolDecision !== 'deny' || allowed.has(tool));
  const read = !!mode && ollama !== 'off' && ollama !== 'internet' && permits('read');
  const edit =
    read &&
    mode === 'edit' &&
    ollama !== 'workspace-read' &&
    settings.file.allowWorkspaceWritesWithoutPrompt &&
    permits('edit');
  return {
    '*': false,
    read,
    edit,
    write: edit && permits('write'),
    project_list: read && !blocked.has('list') && !blocked.has('glob') && permits('project_list'),
    project_search: read && !blocked.has('grep') && permits('project_search'),
    project_check: read && inspect && permits('project_check'),
    project_git_status: read && inspect && !blocked.has('git') && permits('project_git_status'),
    'ask-user-question_ask': questions && permits('ask-user-question_ask'),
  };
}

// The process-specific bearer and loopback port must never be written to
// disk. OpenCode substitutes both from the child process environment.
export const projectServerConfig = {
  type: 'remote' as const,
  url: '{env:OPENDESKMATE_WEB_PROJECT_URL}',
  headers: { Authorization: 'Bearer {env:OPENDESKMATE_WEB_PROJECT_KEY}' },
  enabled: true,
  oauth: false,
  timeout: 15000,
};
