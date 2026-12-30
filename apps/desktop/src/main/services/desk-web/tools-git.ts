import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { BuildGitSummary } from '@accomplish/shared';
import * as git from '../build-mode/git-service';
import { stringField, type WebContext } from './context';
import { projectPath, segments } from './project-path';
import { readText } from './tools-files';

type Project = { agentId: string; relative: string; root: string; id: string };
type Input = Record<string, unknown>;
const exec = promisify(execFile);
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const revision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const stale = 'Git changed since this review. Refresh before continuing.';
const fallback = 'Review this operation in Git on the PC. Web could not verify the affected files safely.';
export const recoveryOps = new Set([
  'gitBackups',
  'gitReflog',
  'gitDiscardReview',
  'gitDiscard',
  'gitRestoreReview',
  'gitRestoreBackup',
  'gitDropStash',
  'gitApply',
]);

// Fixed read-only plumbing fills gaps in the desktop summaries (object identity,
// file modes and exact index contents). Only native desktop services make changes.
async function inspect(root: string, args: string[]) {
  try {
    const { stdout } = await exec('git', ['--no-optional-locks', '--literal-pathspecs', '-C', root, ...args], {
      timeout: 12000,
      windowsHide: true,
      maxBuffer: 512 * 1024,
      encoding: 'buffer',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' },
    });
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout);
  } catch {
    throw Error(fallback);
  }
}

async function current(root: string, summary: BuildGitSummary) {
  if (
    !summary.branch ||
    !summary.commit ||
    !revision.test(summary.commit) ||
    summary.conflictedCount ||
    [
      'MERGE_HEAD',
      'rebase-merge',
      'rebase-apply',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'BISECT_LOG',
      'sequencer',
      'index.lock',
    ].some((entry) => fs.lstatSync(path.join(root, '.git', entry), { throwIfNoEntry: false }))
  )
    throw Error(fallback);
  const [head, branch] = await Promise.all([
    inspect(root, ['rev-parse', '--verify', 'HEAD']),
    inspect(root, ['symbolic-ref', '--short', 'HEAD']),
  ]);
  if (summary.commit !== head.trim() || summary.branch !== branch.trim()) throw Error(stale);
}

async function readBlob(root: string, meta: string, file: string, index: boolean) {
  if (!meta) return null;
  const [attributes, name, ...extra] = meta.slice(0, -1).split('\t');
  const [mode, second, third] = attributes.split(' ');
  const oid = index ? second : third;
  if (
    !meta.endsWith('\0') ||
    extra.length ||
    name !== file ||
    !/^100(?:644|755)$/.test(mode) ||
    !revision.test(oid) ||
    (index ? third !== '0' : second !== 'blob')
  )
    throw Error(fallback);
  const text = await inspect(root, ['cat-file', 'blob', oid]);
  if (text.includes('\0')) throw Error(fallback);
  return text;
}

async function discardReview(p: Project, summary: BuildGitSummary, file: string) {
  const change = summary.files.find((f) => f.relativePath === file);
  // Desktop restore/clean accepts Git pathspecs. Restrict Web to literal files.
  if (
    !change ||
    change.originalPath ||
    file.length > 500 ||
    file.trim() !== file ||
    file.startsWith('-') ||
    /[\[\]*?]/.test(file)
  )
    throw Error(fallback);
  const [head, index] = await Promise.all([
    inspect(p.root, ['ls-tree', '-z', 'HEAD', '--', file]),
    inspect(p.root, ['ls-files', '--stage', '-z', '--', file]),
  ]);
  if ((change.untracked && (head || index)) || (!change.untracked && !head && !index)) throw Error(stale);
  const [committed, staged] = await Promise.all([
    readBlob(p.root, head, file, false),
    readBlob(p.root, index, file, true),
  ]);
  const absolute = projectPath(p.root, file, true);
  const stat = fs.lstatSync(absolute, { throwIfNoEntry: false, bigint: true });
  if (stat && (!stat.isFile() || stat.size > 512 * 1024)) throw Error(fallback);
  const working = stat ? readText(p.root, file).text : null;
  if (working?.includes('\0') || (committed === null && staged === null && working === null)) throw Error(fallback);
  const version = digest([
    p.id,
    file,
    summary.branch,
    summary.commit,
    change.indexStatus,
    change.workingTreeStatus,
    head,
    index,
    working,
    String(stat?.ino),
    String(stat?.mtimeNs),
  ]);
  return { file, version, committed, staged, working };
}

function verifyChange(root: string, file: string, action: string) {
  const parts = segments(file);
  let ancestor = root;
  for (const [i, part] of parts.entries()) {
    const target = path.join(ancestor, part);
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!stat) {
      if (action !== 'A') throw Error(stale);
      return;
    }
    if (stat.isSymbolicLink() || path.relative(target, fs.realpathSync.native(target))) throw Error(fallback);
    if (i === parts.length - 1) {
      // reset --hard may remove an ignored file that blocks an incoming tracked path.
      if (action === 'A' || !stat.isFile() || stat.nlink !== 1) throw Error(fallback);
    } else if (!stat.isDirectory()) throw Error(fallback);
    ancestor = target;
  }
}

async function restoreReview(p: Project, summary: BuildGitSummary, name: string) {
  if (
    !/^backup\/[A-Za-z0-9._/-]{1,190}$/.test(name) ||
    name.includes('..') ||
    summary.branch === name ||
    summary.hasChanges
  )
    throw Error('Choose a different backup with a clean working tree.');
  const { branches } = await git.listBuildGitBackupBranches(p.agentId, p.relative);
  const branch = branches.find((b) => b.name === name);
  if (!branch?.shortCommit) throw Error(stale);
  const [full, short, status, index] = await Promise.all([
    inspect(p.root, ['rev-parse', '--verify', 'refs/heads/' + name]),
    inspect(p.root, ['rev-parse', '--verify', name]),
    inspect(p.root, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']),
    inspect(p.root, ['ls-files', '-v', '-z']),
  ]);
  const target = full.trim();
  if (
    !revision.test(target) ||
    !target.startsWith(branch.shortCommit) ||
    full !== short ||
    status ||
    index.split('\0').some((line) => line && !line.startsWith('H '))
  )
    throw Error(fallback);
  if (target === summary.commit) throw Error('This branch is already at that backup.');
  const raw = await inspect(p.root, [
    'diff',
    '--raw',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--ignore-submodules=none',
    '--no-abbrev',
    '-z',
    'HEAD',
    target,
    '--',
  ]);
  const rows = raw.split('\0');
  if (rows.pop() !== '' || rows.length % 2 || rows.length > 1000) throw Error(fallback);
  const files = [];
  for (let i = 0; i < rows.length; i += 2) {
    const [before, after, , , action] = rows[i].slice(1).split(' ');
    const file = rows[i + 1];
    if (
      !['A', 'M', 'D'].includes(action) ||
      ![before, after].every((m) => ['100644', '100755', '000000'].includes(m))
    )
      throw Error(fallback);
    verifyChange(p.root, file, action);
    files.push({ file, action });
  }
  return { name, target, files, version: digest([p.id, summary.branch, summary.commit, name, target, raw]) };
}

export async function gitRecovery(
  ctx: WebContext,
  p: Project,
  summary: BuildGitSummary,
  op: string,
  input: Input,
  recheck: () => void
) {
  ctx.require('trusted', 'execute', 'files');
  if (!summary.isRepository || !recoveryOps.has(op)) throw Error(fallback);
  const { agentId: a, relative: rel } = p;
  if (op === 'gitBackups') return (await git.listBuildGitBackupBranches(a, rel)).branches;
  if (op === 'gitReflog')
    return (await git.listBuildGitReflog(a, rel)).entries.map((entry) => ({
      ...entry,
      message: entry.message.replace(/(https?:\/\/)[^\s/]+@/gi, '$1[hidden]@'),
    }));
  ctx.require('edit');
  if (op !== 'gitApply') ctx.require('approve');
  const review = op === 'gitDiscardReview' || op === 'gitRestoreReview';
  if (!review && input.confirm !== op) throw Error('Confirm this action first.');
  if (input.branch !== summary.branch || input.commit !== summary.commit) throw Error(stale);
  const value = stringField(input.value, 500);
  const validate = () => {
    recheck();
    ctx.require('trusted', 'execute', 'files', 'edit');
    if (op !== 'gitApply') ctx.require('approve');
  };
  await current(p.root, summary);
  validate();
  let result;
  if (op === 'gitDiscardReview' || op === 'gitDiscard') {
    const checked = await discardReview(p, summary, value);
    validate();
    if (review) return checked;
    if (input.version !== checked.version) throw Error(stale);
    result = await git.discardBuildGitChanges(a, rel, [value]);
  } else if (op === 'gitRestoreReview' || op === 'gitRestoreBackup') {
    const checked = await restoreReview(p, summary, value);
    await current(p.root, summary);
    validate();
    if (review) return checked;
    if (input.version !== checked.version) throw Error(stale);
    result = await git.restoreBuildGitBackupBranch(a, rel, value);
  } else {
    if (!/^stash@\{\d+\}$/.test(value)) throw Error('Choose a stash.');
    const { stashes, summary: latest } = await git.listBuildGitStashes(a, rel);
    if (latest.commit !== summary.commit || latest.branch !== summary.branch) throw Error(stale);
    const entry = stashes.find((s) => s.ref === value);
    if (!entry?.hash || !revision.test(entry.hash) || entry.hash !== input.stashHash) throw Error(stale);
    validate();
    result =
      op === 'gitApply' ? await git.applyBuildGitStash(a, rel, value) : await git.dropBuildGitStash(a, rel, value);
  }
  if (!result.ok) throw Error(result.message || fallback);
  return { message: result.message };
}
