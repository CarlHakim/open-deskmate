import path from 'node:path';
import fs from 'node:fs';
import { projectPath } from '../services/desk-web/project-path';
import type { ToolPolicy } from '../services/desk-web/tasks-policy';

export function webToolEnabled(policy: ToolPolicy, name: string, effective?: Record<string, boolean>) {
  if (effective && (effective[name] ?? effective['*']) === false) return false;
  if (name === 'ask-user-question_ask') return true;
  if (!policy.root) return false;
  if (name === 'project_check' || name === 'project_git_status') return policy.inspect === true;
  return (
    name === 'read' ||
    name === 'project_list' ||
    name === 'project_search' ||
    (policy.edit && (name === 'write' || name === 'edit'))
  );
}

// The v2 host runs this check on every call in addition to filtering the
// advertised tool catalogue. Unknown tools and argument formats fail closed.
export function checkWebTool(policy: ToolPolicy, name: string, input: Record<string, unknown>, directory: string) {
  if (!webToolEnabled(policy, name)) throw Error('This tool is unavailable to this device.');
  if (name === 'ask-user-question_ask') return;
  if (name === 'project_check' || name === 'project_git_status') {
    if (!policy.root || path.relative(policy.root, directory) !== '' || Object.keys(input).length)
      throw Error('Use the active project only.');
    return;
  }
  if (name === 'project_list' || name === 'project_search') {
    if (!policy.root || path.relative(policy.root, directory) !== '') throw Error('Choose an accessible project.');
    // The local service validates every path again against its own fixed project.
    if (input.path !== undefined && input.path !== '.' && input.path !== '') {
      if (typeof input.path !== 'string' || !fs.lstatSync(projectPath(policy.root, input.path)).isDirectory())
        throw Error('Choose a visible project folder.');
    }
    return;
  }
  const target = input.path ?? input.filePath;
  if (
    !policy.root ||
    typeof target !== 'string' ||
    (input.path != null && input.filePath != null) ||
    path.relative(policy.root, directory) !== '' ||
    target.split(/[\\/]/).includes('..') ||
    /^(?:[\\/]{2}|[a-z]:(?![\\/]))/i.test(target)
  )
    throw Error('Choose a file inside the selected project.');
  const absolute = path.resolve(directory, target);
  const relative = path.relative(policy.root, absolute).split(path.sep).join('/');
  const checked = projectPath(policy.root, relative, name === 'write');
  if (path.relative(checked, absolute) !== '' || fs.lstatSync(checked, { throwIfNoEntry: false })?.isDirectory()) {
    throw Error('Choose a regular file inside the selected project.');
  }
}

export async function assertWebProjectAccess() {
  const url = process.env.OPENDESKMATE_WEB_PROJECT_URL;
  const key = process.env.OPENDESKMATE_WEB_PROJECT_KEY;
  if (url && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(url) && key) {
    try {
      const response = await fetch(new URL('/access', url), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { Authorization: 'Bearer ' + key },
      });
      if (response.status === 204) return;
    } catch {
      /* A closed or unreachable host cannot authorise filesystem access. */
    }
  }
  throw Error('Project access changed or the run ended. Check permissions on the PC.');
}
