import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { app } from 'electron';
import type { WebDevice, WebProject } from '@shared/types/desk-web';
import { listAgents } from '../../store/agents';
import { retainedBuildSessions } from '../../store/buildTaskHistory';
import { getTask, getTaskList, getTasks, type StoredTask } from '../../store/taskHistory';
import { resolveAgentWorkspaceRoot } from '../build-mode/file-service';
import { stringField, type WebContext } from './context';
import { registry } from './registry';
import { onDeviceClosed } from './events';
import { projectPath } from './project-path';
import { protectedUploads, WebUploadStore } from './upload-store';
import { forgetStagedAnswers, prepareAnswer, readAnswer, writeAnswer } from './staged-answer';
import { selectedBuild } from './build-history';

const maxFile = 24 * 1024 * 1024;
type Project = WebProject & { root: string };
let projectCache: { until: number; projects: Project[] } | undefined;
const incognito = new Map<string, string>();
let uploads: WebUploadStore | undefined;
let profileKey = '';
function uploadStore() {
  const profile = app.getPath('userData');
  const temp = app.getPath('temp');
  const key = JSON.stringify([profile, temp]);
  if (!uploads || key !== profileKey) {
    profileKey = key;
    uploads = new WebUploadStore(profile, temp, () => protectedUploads(getTasks()));
  }
  return uploads;
}

export function startWebUploadCleanup(): () => void {
  const cleanup = () => {
    try {
      uploadStore().cleanup();
    } catch {
      console.warn('[Web] Upload cleanup deferred. Storage or task history unavailable.');
    }
  };
  cleanup();
  const timer = setInterval(cleanup, 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

export function saveLegacyWebUpload(name: string, data: Buffer): string {
  if (data.length > 20 * 1024 * 1024) throw Error('Attachment exceeds 20 MiB.');
  return uploadStore().save('upload-' + name, data).file;
}
onDeviceClosed((id) => {
  for (const [task, device] of incognito) if (device === id) incognito.delete(task);
  forgetStagedAnswers(id);
  uploads?.revoke(id);
});
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
};
function real(file: string) {
  const resolved = fs.realpathSync.native(file);
  if (path.relative(resolved, file) !== '' || fs.lstatSync(file).isSymbolicLink())
    throw new Error('Links and redirected directories cannot be accessed remotely.');
  return resolved;
}
function asProject(agentId: string, root: string, name: string): Project {
  const id = createHash('sha256')
    .update(agentId + '\0' + root)
    .digest('hex')
    .slice(0, 32);
  return { id, root, agentId, name };
}
function workspace(agentId: string) {
  if (!listAgents().some((a) => a.id === agentId)) throw new Error('Unknown agent.');
  return real(resolveAgentWorkspaceRoot(agentId));
}
export function availableProjects(): Project[] {
  if (projectCache && Date.now() < projectCache.until) return projectCache.projects;
  const projects = new Map<string, Project>();
  const add = (p: Project) => projects.set(p.id, p);
  const recent = getTaskList().filter((t) => t.buildMode && t.buildWorkspaceRelativePath);
  const retained = retainedBuildSessions();
  for (const agent of listAgents()) {
    try {
      const base = real(resolveAgentWorkspaceRoot(agent.id));
      add({ ...asProject(agent.id, base, agent.name + ' workspace (all subfolders)'), workspace: true });
      const names = new Set(
        fs
          .readdirSync(base, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
          .map((d) => d.name)
      );
      for (const task of recent) {
        if (task.agentId === agent.id && task.buildWorkspaceRelativePath)
          names.add(task.buildWorkspaceRelativePath);
      }
      // Older Builds may be nested below a shared project after the general
      // history limit drops their task. Apply the same path checks below.
      for (const session of retained) {
        if (session.agentId === agent.id && session.runs.length && session.execution.workspaceRelativePath)
          names.add(session.execution.workspaceRelativePath);
      }
      for (const name of names) {
        const root = path.resolve(base, name);
        if (!inside(base, root) || root === base) continue;
        try {
          const relative = path.relative(base, root);
          const checked = projectPath(base, relative.split(path.sep).join('/'));
          if (fs.statSync(checked).isDirectory()) add(asProject(agent.id, checked, relative));
        } catch {
          /* Missing or redirected workspace. */
        }
      }
    } catch {
      /* Keep other agents usable if a workspace drive is absent. */
    }
  }
  projectCache = { until: Date.now() + 10000, projects: [...projects.values()] };
  return projectCache.projects;
}

export function projectFor(task: StoredTask, projects: WebProject[]) {
  if (!task.buildMode && !task.workingDirectory) return;
  const agentId = task.agentId;
  if (!agentId) return;
  const base = resolveAgentWorkspaceRoot(agentId);
  const target = path.resolve(base, task.buildWorkspaceRelativePath || task.workingDirectory || '.');
  if (!inside(base, target)) return;
  const id = asProject(agentId, target, '').id;
  return projects.find((p) => p.id === id);
}

export function contextFor(device: WebDevice): WebContext {
  let allowed: Project[] | undefined;
  let source: Project[] | undefined;
  let buildRuns: Set<string | undefined> | undefined;
  const active = () => registry().active(device);
  const projects = () => {
    if (!allowed || source !== projectCache?.projects) {
      const all = availableProjects();
      source = all;
      const roots = all.filter((p) => device.projects.includes(p.id));
      allowed = device.projects.includes('*')
        ? all
        : all.filter((p) => roots.some((r) => p.agentId === r.agentId && inside(r.root, p.root)));
    }
    return allowed;
  };
  const require = (...keys: string[]) => {
    if (!active() || keys.some((k) => !device.grants.includes(k)))
      throw new Error('This device does not have permission. Review its access on the PC.');
  };
  return {
    deviceId: device.deviceId,
    grants: device.grants.slice(),
    active,
    require,
    projects: () => projects().map(({ root: _root, ...rest }) => ({ ...rest, workspace: !!rest.workspace })),
    project(id) {
      require();
      const p = projects().find((x) => x.id === id);
      if (!p) throw new Error('Project access is unavailable.');
      const base = workspace(p.agentId);
      if (!inside(base, real(p.root)) || !fs.statSync(p.root).isDirectory())
        throw new Error('Project access is unavailable.');
      const relative = path.relative(base, p.root);
      if (relative) projectPath(base, relative.split(path.sep).join('/'));
      return { root: p.root, agentId: p.agentId };
    },
    visible(task) {
      if (!active() || task.hiddenFromHistory) return false;
      if (task.privacyMode === 'incognito') return incognito.get(task.id) === device.deviceId;
      if (task.buildMode) return !!projectFor(task, projects());
      // Older Builds may lack a mode flag. Raw consumers (e.g. search)
      // must not expose one as an unrestricted chat before project checks.
      buildRuns ??= new Set(retainedBuildSessions().flatMap((s) => s.runs.map((r) => r.taskId)));
      return !task.buildBudgetScopeId && !buildRuns.has(task.id);
    },
    privateTask(id) {
      require();
      incognito.set(id, device.deviceId);
    },
    ownsUpload(file: string) {
      if (!active() || !device.grants.includes('upload')) return false;
      return !!uploadStore().find(device.deviceId, path.basename(path.dirname(file)), file);
    },
    upload(id) {
      require('upload');
      const file = uploadStore().find(device.deviceId, id);
      if (!file) throw new Error('Please attach that file again.');
      return file;
    },
  };
}

export function visibleTask(ctx: WebContext, id: unknown) {
  const taskId = stringField(id);
  const saved = getTask(taskId, undefined, 'web');
  const task = selectedBuild(ctx, taskId, saved);
  if (!task || task.parentTaskId || task.hiddenFromHistory || !ctx.visible(task)) throw new Error('This task is unavailable.');
  return task;
}

function safeName(value: unknown) {
  const name = stringField(value, 120);
  if (
    name.trim() !== name ||
    /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
    /^\./.test(name) ||
    /\.$/.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
  )
    throw new Error('Choose a simple Windows file or folder name.');
  return name;
}

export async function createProject(ctx: WebContext, input: Record<string, unknown>) {
  ctx.require('build', 'edit');
  const agentId = stringField(input.agentId);
  const root = workspace(agentId);
  const base = ctx.project(asProject(agentId, root, '').id);
  if (!base || !ctx.active()) throw new Error('Access has changed.');
  const handoff =
    input.taskId !== undefined ||
    input.messageId !== undefined ||
    input.source !== undefined ||
    input.includeAssets === true;
  if (handoff) ctx.require('files');
  const answer = handoff ? prepareAnswer(visibleTask(ctx, input.taskId), agentId, input) : undefined;
  const name = safeName(input.name);
  const dest = projectPath(base.root, name, true);
  try {
    fs.mkdirSync(dest, { recursive: false });
  } catch {
    throw new Error('Choose a new, unused folder name. Existing folders are kept.');
  }
  projectCache = undefined;
  const { root: _root, ...project } = asProject(agentId, real(dest), name);
  if (!answer) return project;
  return { ...project, ...(await writeAnswer(ctx, project.id, dest, answer)) };
}

export function resolveStagedAnswer(ctx: WebContext, projectId: unknown, staged: unknown) {
  return readAnswer(ctx, projectId, staged, visibleTask);
}

export function uploadFile(ctx: WebContext, input: Record<string, unknown>) {
  ctx.require('upload');
  const name = safeName(input.name);
  const data = Buffer.from(stringField(input.data, Math.ceil(maxFile / 3) * 4), 'base64');
  if (!data.length || data.length > maxFile) throw new Error('Upload a file up to 24 MiB.');
  const { id } = uploadStore().save(name, data, ctx.deviceId);
  return { id };
}
export function downloadFile(ctx: WebContext, input: Record<string, unknown>) {
  ctx.require('files');
  const task = visibleTask(ctx, input.taskId);
  if (!task.agentId) throw new Error('No workspace.');
  const project = projectFor(task, ctx.projects()) ?? asProject(task.agentId, workspace(task.agentId), '');
  const { root } = ctx.project(project.id);
  const file = path.resolve(root, stringField(input.path, 2048));
  if (!inside(root, file) || /[:]/.test(path.relative(root, file)))
    throw new Error('File is outside this project.');
  projectPath(root, path.relative(root, file).split(path.sep).join('/'));
  const stat = fs.statSync(real(file));
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxFile)
    throw new Error('Choose a regular file up to 24 MiB.');
  return { name: path.basename(file), data: fs.readFileSync(file).toString('base64') };
}
