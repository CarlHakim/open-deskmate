import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gzip, gunzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import type { BuildWorkspaceBaselineCaptureResult } from '@accomplish/shared';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const compress = promisify(gzip);

export interface BaselineFileRecord {
  content: string;
  truncated: boolean;
  /** Binary/oversized files can be reviewed without storing or rewriting their bytes. */
  opaqueFingerprint?: string;
}
export interface WorkspaceBaselineSnapshot {
  id: string;
  agentId: string;
  scopeId?: string;
  workspaceRoot: string;
  workspaceRelativePath: string;
  createdAt: string;
  files: Map<string, BaselineFileRecord>;
  totalBytes: number;
}

interface Metadata extends Omit<WorkspaceBaselineSnapshot, 'files'> { fileCount: number }
export interface WorkspaceWriteReceipt {
  relativePath: string;
  before: string | null;
  after: string | null;
  verified: boolean;
  observed?: boolean;
}

export function getWorkspaceCheckpointDirectory(id: string): string {
  if (!uuid.test(id)) throw new Error('Invalid workspace checkpoint ID.');
  return path.join(app.getPath('userData'), 'build-checkpoints', id);
}

function atomicWrite(target: string, value: string | Buffer): void {
  const temp = target + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, value, { mode: 0o600, flag: 'wx', flush: true });
  fs.renameSync(temp, target);
}

// The Build changes view polls frequently. Keep its latest immutable baseline
// in memory; every pending checkpoint remains recoverable from disk.
let lastSnapshot: WorkspaceBaselineSnapshot | undefined;
type WriteHistory = Map<string, WorkspaceWriteReceipt & { last: WorkspaceWriteReceipt }>;
let lastWrites: { id: string; names: string[]; entries: WriteHistory } | undefined;

export async function saveWorkspaceCheckpoint(snapshot: WorkspaceBaselineSnapshot): Promise<void> {
  const dir = getWorkspaceCheckpointDirectory(snapshot.id);
  fs.mkdirSync(path.join(dir, 'writes'), { recursive: true, mode: 0o700 });
  const { files, ...fields } = snapshot;
  atomicWrite(path.join(dir, 'baseline.gz'), await compress(JSON.stringify([...files]), { level: 1 }));
  atomicWrite(path.join(dir, 'metadata.json'), JSON.stringify({ ...fields, fileCount: files.size }));
  lastSnapshot = snapshot;
}

function readMetadata(id: string): Metadata | undefined {
  if (!uuid.test(id)) return;
  const filename = path.join(getWorkspaceCheckpointDirectory(id), 'metadata.json');
  if (fs.existsSync(filename)) return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

/** Children sharing the original workspace contribute to its Undo, even when
 * the child runs under a different agent. Worktree changes stay independent. */
export function sharedWorkspaceCheckpoint(
  id: string | undefined, scope: string | undefined, workingDirectory: string | undefined,
): string | undefined {
  if (!id || !scope || !workingDirectory) return;
  const meta = readMetadata(id);
  if (meta?.scopeId === scope && path.relative(meta.workspaceRoot, path.resolve(workingDirectory)) === '') return id;
}

export function loadWorkspaceCheckpoint(id: string): WorkspaceBaselineSnapshot | undefined {
  if (lastSnapshot?.id === id) return lastSnapshot;
  const metadata = readMetadata(id);
  if (!metadata) return;
  const raw = fs.readFileSync(path.join(getWorkspaceCheckpointDirectory(id), 'baseline.gz'));
  lastSnapshot = { ...metadata, files: new Map(JSON.parse(gunzipSync(raw).toString('utf8'))) };
  return lastSnapshot;
}

export function dropWorkspaceCheckpoint(id: string): void {
  fs.rmSync(getWorkspaceCheckpointDirectory(id), { recursive: true, force: true });
  if (lastSnapshot?.id === id) lastSnapshot = undefined;
  if (lastWrites?.id === id) lastWrites = undefined;
}

export function readCheckpointReviewFiles(id: string): string[] {
  const filename = path.join(getWorkspaceCheckpointDirectory(id), 'review.json');
  return fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : [];
}

export function saveCheckpointReviewFiles(id: string, files: string[]): void {
  atomicWrite(path.join(getWorkspaceCheckpointDirectory(id), 'review.json'), JSON.stringify(files));
}

export function pendingCheckpoints(agentId: string, root: string, scopeId: string): BuildWorkspaceBaselineCaptureResult[] {
  const dir = path.join(app.getPath('userData'), 'build-checkpoints');
  if (!scopeId || !fs.existsSync(dir)) return [];
  const results: BuildWorkspaceBaselineCaptureResult[] = [];
  for (const id of fs.readdirSync(dir)) {
    const meta = readMetadata(id);
    if (meta?.agentId !== agentId || meta.workspaceRoot !== root || meta.scopeId !== scopeId) continue;
    results.push({ baselineId: id, capturedAt: meta.createdAt, fileCount: meta.fileCount, totalBytes: meta.totalBytes, reviewFiles: readCheckpointReviewFiles(id) });
  }
  return results.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

/** Missing or discontinuous evidence can only mark a path for review. */
export function checkpointWrites(id: string): WriteHistory {
  const dir = path.join(getWorkspaceCheckpointDirectory(id), 'writes');
  const names = fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort();
  const previous = lastWrites?.id === id && lastWrites.names.every((name, i) => names[i] === name)
    ? lastWrites : undefined;
  if (previous?.names.length === names.length) return previous.entries;
  const entries: WriteHistory = new Map(previous?.entries);
  for (const name of names.slice(previous?.names.length ?? 0)) {
    const record: WorkspaceWriteReceipt = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    if (typeof record.relativePath !== 'string' || (record.before !== null && typeof record.before !== 'string')
      || (record.after !== null && typeof record.after !== 'string') || typeof record.verified !== 'boolean') {
      throw new Error('Unreadable file change record. Workspace contents have been preserved.');
    }
    const priorWrite = entries.get(record.relativePath);
    entries.set(record.relativePath, priorWrite ? {
      ...record, last: record, before: priorWrite.before,
      verified: priorWrite.verified && record.verified && priorWrite.after === record.before,
    } : { ...record, last: record });
  }
  lastWrites = { id, names, entries };
  return entries;
}
