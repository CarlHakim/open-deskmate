import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BuildScopeRecord, TaskConfig } from '@accomplish/shared';
import { getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint } from './workspace-checkpoint';

type Snapshot = { files: [string, string][]; limited: boolean };
type Boundary = { root: string; dir: string; edits: string[]; before: Snapshot };
const generated = new Set(['.git', 'node_modules', '.next', '.venv', '__pycache__', 'dist', 'build', 'coverage', '.cache', '.turbo']);
const maximumEntries = 24_000;

/** Metadata includes hidden project files; directory links are observed without following them. */
async function snapshot(root: string, checkpoint: string): Promise<Snapshot> {
  const result: Snapshot = { files: [], limited: false };
  const queue = [''];
  const deadline = Date.now() + 5000;
  for (let i = 0; i < queue.length; i++) {
    const relative = queue[i], directory = path.join(root, relative);
    if (await fs.realpath(directory) !== directory) throw new Error('The project moved during its edit-scope check.');
    const children: import('node:fs').Dirent[] = [];
    for await (const child of await fs.opendir(directory)) {
      if (children.length + result.files.length + queue.length >= maximumEntries || Date.now() > deadline) {
        result.limited = true; break;
      }
      children.push(child);
    }
    children.sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
    for (let j = 0; j < children.length; j += 32) {
      if (result.files.length + queue.length >= maximumEntries || Date.now() > deadline) {
        result.limited = true; return result;
      }
      const entries = await Promise.all(children.slice(j, j + 32).map(async child => {
        const name = relative ? relative + '/' + child.name : child.name;
        if (child.isDirectory()) { if (!generated.has(child.name) && path.join(root, name) !== checkpoint) queue.push(name); return; }
        try {
          const stat = await fs.lstat(path.join(root, name), { bigint: true });
          return [name, [stat.dev, stat.ino, stat.mode, stat.size, stat.ctimeNs, stat.mtimeNs].join(':')] as [string, string];
        } catch { result.limited = true; }
      }));
      for (const entry of entries) if (entry) result.files.push(entry);
    }
  }
  return result;
}

export async function prepareEditBoundary(config: TaskConfig, existingOnly = false): Promise<Boundary | undefined> {
  if (!config.buildMode || config.privacyMode === 'incognito' || config.parentTaskId || !config.buildBaselineId ||
    !sharedWorkspaceCheckpoint(config.buildBaselineId, config.buildBudgetScopeId, config.workingDirectory)) return;
  const dir = getWorkspaceCheckpointDirectory(config.buildBaselineId);
  let scope: BuildScopeRecord;
  try { scope = JSON.parse(await fs.readFile(path.join(dir, 'task-scope.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (!Array.isArray(scope.editPaths)) return;
  const root = await fs.realpath(config.workingDirectory!);
  const file = path.join(dir, 'edit-boundary-baseline.json');
  let before: Snapshot;
  try { before = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (existingOnly || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    before = await snapshot(root, dir);
    await fs.writeFile(file, JSON.stringify(before), { mode: 0o600, flag: 'wx', flush: true });
  }
  return { dir, root, edits: scope.editPaths, before };
}

export async function inspectEditBoundary(boundary: Boundary) {
  const approved = new Set(boundary.edits);
  try {
    const extra: unknown = JSON.parse(await fs.readFile(path.join(boundary.dir, 'approved-edit-additions.json'), 'utf8'));
    if (!Array.isArray(extra) || extra.length > 64 || !extra.every(item => typeof item === 'string')) throw new Error('Invalid approved file additions.');
    extra.forEach(item => approved.add(item));
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const before = new Map(boundary.before.files);
  const after = await snapshot(boundary.root, boundary.dir);
  const current = new Map(after.files);
  const changed = [...new Set([...before.keys(), ...current.keys()])].filter(name => !approved.has(name)
    && (!boundary.before.limited || before.has(name)) && (!after.limited || current.has(name))
    && before.get(name) !== current.get(name)).sort();
  const limited = boundary.before.limited || after.limited;
  if (!changed.length && !limited) return;
  const fingerprint = createHash('sha256').update(JSON.stringify([limited, changed.map(name => [name, current.get(name) ?? null])])).digest('hex');
  const parts = changed.length ? ['Review ' + changed.length + ' file(s) that changed outside the approved edit list: ' + changed.slice(0, 12).join(', ')
    + (changed.length > 12 ? ', and ' + (changed.length - 12) + ' more.' : '.') + ' Other workspace activity may have contributed.'] : [];
  if (limited) parts.push('The project scan reached its limit or a file was unavailable. Review the remaining project changes.');
  return { fingerprint, explanation: parts.join(' ') };
}
