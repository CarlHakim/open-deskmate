import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BuildInputMatches, BuildScopeRecord, TaskConfig, TaskMessage, TaskResult } from '@accomplish/shared';
import { getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint } from './workspace-checkpoint';
import { activeSourcePaths, unavailableSourceFiles } from '../../opencode/approved-source-files';

function workspacePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512 || /[<>:"|?*\x00-\x1f]/.test(value)) throw new Error('Invalid scoped workspace path.');
  const normalized = value.replace(/\\/g, '/');
  if (normalized.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Use workspace-relative input and output paths.');
  return normalized;
}

function safeList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error('Too many files in the Build scope.');
  return [...new Set(value.map(workspacePath))];
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > max) throw new Error('Invalid Build scope description.');
  return value.trim();
}

/** Check file metadata without opening the documents or substituting same-named siblings. */
export function unavailableBuildInputs(workspace: string, value: unknown, limit = 20): string[] {
  return unavailableSourceFiles(workspace, safeList(value, limit));
}

/** Search project filenames only. A partial search cannot establish uniqueness. */
export async function findBuildInputs(workspace: string, value: unknown): Promise<BuildInputMatches> {
  const names = safeList(value, 40);
  if (names.some(name => name.includes('/'))) throw new Error('Expected filenames without directories.');
  const matches: Record<string, string[]> = Object.create(null);
  const key = (name: string) => process.platform === 'win32' ? name.toLowerCase() : name;
  const wanted = new Map<string, string[]>();
  for (const name of names) {
    const paths = wanted.get(key(name)) ?? [];
    matches[name] = paths;
    wanted.set(key(name), paths);
  }
  const root = await fs.promises.realpath(workspace);
  if (!wanted.size) return { matches, complete: true };
  const queue = [''];
  const deadline = Date.now() + 1500;
  let remaining = 30000;
  let complete = true;
  const ignored = new Set(['node_modules', 'vendor', 'dist', 'build', 'coverage', 'target', '__pycache__']);
  async function visit(folder: string) {
    const directory = path.join(root, folder);
    try {
      if (path.relative(directory, await fs.promises.realpath(directory))) { complete = false; return; }
      for await (const entry of await fs.promises.opendir(directory, { bufferSize: 128 })) {
        if (--remaining < 0 || Date.now() > deadline) { complete = false; return; }
        if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
        const relative = folder ? folder + '/' + entry.name : entry.name;
        if (relative.length > 400 || /[<>:"|?*\\\x00-\x1f]/.test(relative)) { complete = false; continue; }
        if (entry.isDirectory() && !ignored.has(entry.name.toLowerCase())) {
          if (queue.length < 2000) queue.push(relative);
          else complete = false;
        } else if (entry.isFile()) {
          const paths = wanted.get(key(entry.name));
          if (paths && paths.length < 10 && !unavailableSourceFiles(root, [relative]).length) paths.push(relative);
        }
      }
    } catch { complete = false; }
  }
  // Keep the walk breadth-first with bounded concurrency, including on slow drives.
  for (let start = 0; start < queue.length;) {
    if (remaining <= 0 || Date.now() > deadline) return { matches, complete: false };
    const batch = queue.slice(start, start + 8);
    await Promise.all(batch.map(visit));
    start += batch.length;
  }
  for (const paths of wanted.values()) paths.sort();
  return { matches, complete };
}

export function saveBuildScope(checkpoint: string, scope: string, workspace: string, input: unknown): void {
  if (!sharedWorkspaceCheckpoint(checkpoint, scope, workspace)) throw new Error('The task scope does not match this workspace checkpoint.');
  if (!input || typeof input !== 'object') throw new Error('Invalid Build scope.');
  const raw = input as Record<string, unknown>;
  const record: BuildScopeRecord = {
    objective: text(raw.objective, 4000), criteria: raw.criteria ? text(raw.criteria, 2000) : undefined,
    sourceFiles: safeList(raw.sourceFiles, 20), outputs: safeList(raw.outputs, 32),
    ...(raw.editPaths !== undefined && {editPaths: safeList(raw.editPaths, 64)}),
  };
  const root = fs.realpathSync(workspace);
  const unavailable = unavailableBuildInputs(root, record.sourceFiles);
  if (unavailable.length) throw new Error('The selected input is unavailable: ' + unavailable.join(', '));
  const filename = path.join(getWorkspaceCheckpointDirectory(checkpoint), 'task-scope.json');
  // An approved checkpoint is immutable; only a new request can replace its file list.
  fs.writeFileSync(filename, JSON.stringify({ ...record, workspace: root }), { flag: 'wx', mode: 0o600, flush: true });
}

export function recordBuildScopeAmendment(checkpoint: string | undefined, scope: string | undefined, workspace: string | undefined, correction: string) {
  if (!checkpoint || !sharedWorkspaceCheckpoint(checkpoint, scope, workspace)) return;
  const dir = getWorkspaceCheckpointDirectory(checkpoint);
  if (!fs.existsSync(path.join(dir, 'task-scope.json'))) return;
  const changes = [...correction.matchAll(/^(Use source|Allow reference):[ \t]*([^\r\n]+)$/gim)].map(match => ({
    path: workspacePath(match[2].trim()), replace: match[1].toLowerCase() === 'use source',
  }));
  if (changes.length) {
    if (unavailableBuildInputs(workspace!, changes.map(change => change.path), 64).length) throw new Error('Choose a regular workspace file for the new source.');
    const changedFile = path.join(dir, 'approved-source-changes.json');
    const previous: unknown = fs.existsSync(changedFile) ? JSON.parse(fs.readFileSync(changedFile, 'utf8')) : [];
    if (!Array.isArray(previous) || previous.length + changes.length > 64) throw new Error('The task supports up to 64 source corrections.');
    const temp = changedFile + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temp, JSON.stringify([...previous, ...changes]), { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, changedFile);
  }
  const additions = [...correction.matchAll(/^Allow edit:\s*([^\r\n]+)$/gim)].map(match => workspacePath(match[1].trim()));
  if (additions.length) {
    const addedFile = path.join(dir, 'approved-edit-additions.json');
    const existing = fs.existsSync(addedFile) ? safeList(JSON.parse(fs.readFileSync(addedFile, 'utf8')), 64) : [];
    const next = safeList([...new Set([...existing, ...additions])], 64);
    const temp = addedFile + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(temp, addedFile);
  }
  const file = path.join(dir, 'task-scope-amendments.json');
  const current: string[] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  // Full corrections stay in conversation history. Keep a bounded recap for compaction and resume.
  const next = [...current.slice(-3), correction.slice(0, 1000)];
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
  fs.renameSync(temp, file);
}

export class MissingBuildInputError extends Error {
  constructor(readonly paths: string[]) {
    super('Build paused because a selected input is unavailable: ' + paths.join(', ') + '. Restore it before continuing, or start a new turn with a replacement.');
  }
}

export function getBuildReviewRequirement(config: TaskConfig): Pick<NonNullable<TaskResult['buildReview']>, 'checkpoint' | 'criterion'> | undefined {
  if (!config.buildMode || config.privacyMode === 'incognito' || config.parentTaskId || !config.buildBaselineId
      || !sharedWorkspaceCheckpoint(config.buildBaselineId, config.buildBudgetScopeId, config.workingDirectory)) return;
  const file = path.join(getWorkspaceCheckpointDirectory(config.buildBaselineId), 'task-scope.json');
  if (!fs.existsSync(file)) return;
  const scope = JSON.parse(fs.readFileSync(file, 'utf8')) as BuildScopeRecord;
  const missing = unavailableBuildInputs(config.workingDirectory!, activeSourcePaths(safeList(scope.sourceFiles, 20), file), 84);
  if (missing.length) throw new MissingBuildInputError(missing);
  if (scope.criteria?.trim()) return { checkpoint: config.buildBaselineId, criterion: scope.criteria.trim() };
}

export function buildAnswerDigest(messages: TaskMessage[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].type === 'user') break;
    if (messages[i].type === 'assistant' && messages[i].content.trim()) {
      return createHash('sha256').update(messages[i].id).update('\0').update(messages[i].content).digest('hex');
    }
  }
}
