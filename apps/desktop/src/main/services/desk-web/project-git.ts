import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { WebContext } from './context';
import { projectReviewGrants } from '@shared/types/desk-web';
import { segments } from './project-path';

type Summary = {
  repository: boolean;
  branch?: string;
  commit?: string;
  files: Array<{ path: string; status: 'Modified' | 'Deleted' | 'Conflict' }>;
  truncated?: boolean;
  detail: string;
};

const MiB = 1024 * 1024;
const scanning = new Set<string>();
const scope =
  'Tracked files compared with the staging area. Excludes staged and untracked changes. Text line endings are normalised.';

// Unlike the desktop Git panel, this reader never starts Git or loads a
// repository config, filter, executable, object database or worktree pointer.
function directory(file: string) {
  const stat = fs.lstatSync(file, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(file, fs.realpathSync.native(file)))
    throw Error('A project folder was redirected.');
  return stat;
}

// "root" is either the approved project or its verified .git directory.
// Validate the full relative path before inspecting any part of it. A missing
// parent means a deletion, but a redirected parent must never imply deletion.
function read(root: string, name: string, limit: number): Buffer | undefined {
  const parts = segments(name);
  let file = root;
  directory(root);
  for (const part of parts.slice(0, -1)) {
    file = path.join(file, part);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return;
    directory(file);
  }
  file = path.join(file, parts[parts.length - 1]);
  const before = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!before) return;
  if (!before.isFile() || before.nlink !== 1n || before.size > limit)
    throw Error('File is unavailable for review.');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (
      !opened.isFile() ||
      opened.nlink !== 1n ||
      opened.dev !== before.dev ||
      opened.ino !== before.ino ||
      opened.size !== before.size ||
      path.relative(file, fs.realpathSync.native(file))
    )
      throw Error('File changed during review.');
    const bytes = Buffer.alloc(Number(opened.size));
    if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) throw Error('Refresh this review.');
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

function head(git: string) {
  const contents = read(git, 'HEAD', 1024)?.toString('utf8').trim();
  const id = /^[a-f0-9]{40}$/;
  if (contents && id.test(contents)) return { commit: contents };
  const branch = contents?.match(/^ref: refs\/heads\/([\w./-]+)$/)?.[1];
  if (!branch) throw Error('Unsupported HEAD.');
  const ref = 'refs/heads/' + branch;
  let commit = read(git, ref, 128)?.toString('utf8').trim();
  if (!commit) {
    const packed = read(git, 'packed-refs', MiB)?.toString('utf8').split(/\r?\n/);
    commit = packed?.find((line) => line.slice(40) === ' ' + ref)?.slice(0, 40);
  }
  if (commit && !id.test(commit)) throw Error('Unsupported ref.');
  return { branch, commit };
}

function hashBlob(data: Buffer) {
  return createHash('sha1')
    .update('blob ' + data.length + '\0')
    .update(data)
    .digest('hex');
}

function sameBlob(data: Buffer, oid: string) {
  if (hashBlob(data) === oid) return true;
  // A Windows checkout may use CRLF while the index stores LF.
  if (data.includes(0) || !data.includes('\r\n')) return false;
  return hashBlob(Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')) === oid;
}

// Standard Git index versions 2 and 3, SHA-1 object identifiers. A mandatory
// extension (e.g. split index) changes the meaning of this data, so decline
// the whole comparison rather than presenting a misleading empty list.
function indexEntries(data: Buffer) {
  const end = data.length - 20;
  if (end < 12 || data.toString('latin1', 0, 4) !== 'DIRC') throw Error('Invalid index.');
  const version = data.readUInt32BE(4);
  const count = data.readUInt32BE(8);
  if (
    (version !== 2 && version !== 3) ||
    count > 32768 ||
    !createHash('sha1').update(data.subarray(0, end)).digest().equals(data.subarray(end))
  )
    throw Error('Unsupported index.');
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const entries = [];
  let offset = 12;
  for (let i = 0; i < count; i++) {
    if (offset + 62 >= end) throw Error('Incomplete entry.');
    const flags = data.readUInt16BE(offset + 60);
    if (version === 2 && flags & 0x4000) throw Error('Invalid flags.');
    const start = offset + (flags & 0x4000 ? 64 : 62);
    const nul = data.indexOf(0, start);
    if (nul <= start || nul >= end || Math.min(4095, nul - start) !== (flags & 4095)) throw Error('Bad path.');
    entries.push({
      name: decoder.decode(data.subarray(start, nul)),
      mode: data.readUInt32BE(offset + 24),
      oid: data.toString('hex', offset + 40, offset + 60),
      conflict: !!(flags & 0x3000),
      extended: !!(flags & 0x4000),
    });
    offset += Math.ceil((nul + 1 - offset) / 8) * 8;
  }
  while (offset < end) {
    if (offset + 8 > end || data[offset] < 65 || data[offset] > 90) throw Error('Unsupported extension.');
    offset += 8 + data.readUInt32BE(offset + 4);
  }
  if (offset !== end) throw Error('Invalid index length.');
  return entries;
}

export async function projectGit(ctx: WebContext, projectId: string): Promise<Summary> {
  ctx.require(...projectReviewGrants);
  const { root, agentId } = ctx.project(projectId);
  const git = path.join(root, '.git');
  if (scanning.has(root)) throw Error('A project review is already running. Refresh in a moment.');
  scanning.add(root);
  try {
    const base = directory(root);
    if (!fs.lstatSync(git, { throwIfNoEntry: false }))
      return { repository: false, files: [], detail: 'No Git repository at the root of this project.' };
    const metadata = directory(git);
    const check = () => {
      ctx.require(...projectReviewGrants);
      const current = ctx.project(projectId);
      if (current.root !== root || current.agentId !== agentId) throw Error('Project access changed.');
      const projectStat = directory(root);
      const gitStat = directory(git);
      if (
        base.dev !== projectStat.dev ||
        base.ino !== projectStat.ino ||
        metadata.dev !== gitStat.dev ||
        metadata.ino !== gitStat.ino
      )
        throw Error('Project changed.');
    };
    const revision = head(git);
    const summary: Summary = { repository: true, ...revision, files: [], detail: scope };
    const index = read(git, 'index', 4 * MiB);
    if (!index && !revision.commit) return { ...summary, detail: 'No commits or tracked files yet.' };
    if (!index) throw Error('Missing index.');
    const entries = indexEntries(index);
    const conflicts = new Set<string>();
    let remaining = 32 * MiB;
    const until = performance.now() + 5000;
    let yieldAt = 0;
    for (const [i, entry] of entries.entries()) {
      if (i >= 4000 || summary.files.length >= 200 || remaining <= 0 || performance.now() > until) {
        summary.truncated = true;
        break;
      }
      if (performance.now() >= yieldAt) {
        await setImmediate();
        check();
        yieldAt = performance.now() + 8;
      }
      const { name, mode, conflict, extended, oid } = entry;
      if (extended || (mode !== 0o100644 && mode !== 0o100755)) {
        summary.truncated = true;
        continue;
      }
      if (conflicts.has(name)) continue;
      try {
        const bytes = read(root, name, Math.min(remaining, 2 * MiB));
        remaining -= bytes?.length ?? 0;
        if (conflict) {
          conflicts.add(name);
          summary.files.push({ path: name, status: 'Conflict' });
        } else if (!bytes) summary.files.push({ path: name, status: 'Deleted' });
        else if (!sameBlob(bytes, oid)) summary.files.push({ path: name, status: 'Modified' });
      } catch {
        // Never disclose a protected or unsafe filename, even in an error.
        summary.truncated = true;
      }
    }
    check();
    const after = head(git);
    if (
      after.commit !== revision.commit ||
      after.branch !== revision.branch ||
      !read(git, 'index', 4 * MiB)?.equals(index)
    )
      throw Error('Refresh the Git review.');
    if (summary.truncated) summary.detail += ' Some files were skipped for safety or size limits.';
    return summary;
  } catch {
    // Filesystem errors can include the private absolute path or a raw ref.
    ctx.require(...projectReviewGrants);
    throw Error('Cannot safely review this repository. Refresh or use Git on the PC.');
  } finally {
    scanning.delete(root);
  }
}
