import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitRecovery } from '@main/services/desk-web/tools-git';
import { readBuildGitSummary, listBuildGitStashes } from '@main/services/build-mode/git-service';
import type { WebContext } from '@main/services/desk-web/context';

const fixture = vi.hoisted(() => ({ root: '' }));
vi.mock('@main/services/build-mode/file-service', () => ({ resolvePathInWorkspace: () => fixture.root }));
vi.mock('@main/services/build-mode/workspace-checkpoint', () => ({}));
// Only the temporary local Git repo is exercised. Desktop summaries optionally
// probe gh, which must never touch a developer's real account in a test.
vi.mock('child_process', async (load) => {
  const cp = await load<typeof import('node:child_process')>();
  return {
    ...cp,
    spawn: (cmd: string, args: string[], options: import('node:child_process').SpawnOptions) => {
      if (cmd === 'gh')
        return cp.spawn(process.execPath, ['-e', 'process.exit(1)'], { cwd: fixture.root, windowsHide: true });
      if (cmd !== 'git' || args.some((a) => ['fetch', 'push', 'pull', 'clone'].includes(a)))
        throw Error('Unexpected non-fixture command.');
      return cp.spawn(cmd, args, { ...options, cwd: fixture.root });
    },
  };
});

let temp: string;
const file = (name: string) => path.join(fixture.root, name);
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: fixture.root, encoding: 'utf8', windowsHide: true }).trim();
const write = (name: string, text: string) => fs.writeFileSync(file(name), text);
const read = (name: string) => fs.readFileSync(file(name), 'utf8');
const scopes = ['trusted', 'files', 'execute', 'edit', 'approve'];
const run = async (op: string, value: string, data: Record<string, unknown> = {}, grants = scopes) => {
  const ctx = {
    require(...permissions: string[]) {
      for (const key of permissions) if (!grants.includes(key)) throw Error('Missing ' + key);
    },
  } as unknown as WebContext;
  const project = { agentId: 'example', relative: '.', id: 'local', root: fixture.root };
  const summary = await readBuildGitSummary('example', '.', { lightweight: true });
  return gitRecovery(
    ctx,
    project,
    summary,
    op,
    { value, branch: summary.branch, commit: summary.commit, confirm: op, ...data },
    () => {}
  );
};
beforeEach(() => {
  temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-git-')));
  fixture.root = path.join(temp, 'repo');
  fs.mkdirSync(fixture.root);
  for (const [key, value] of Object.entries({
    HOME: temp,
    USERPROFILE: temp,
    XDG_CONFIG_HOME: temp,
    GH_CONFIG_DIR: temp,
    GIT_CONFIG_GLOBAL: path.join(temp, 'empty'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Testing',
    GIT_COMMITTER_NAME: 'Testing',
    GIT_AUTHOR_EMAIL: 'local@example.invalid',
    GIT_COMMITTER_EMAIL: 'local@example.invalid',
  }))
    vi.stubEnv(key, value);
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'])
    vi.stubEnv(name, undefined);
  git('init', '-q', '-b', 'main');
  write('one.txt', 'first');
  write('two.txt', 'unchanged');
  write('.gitignore', 'private.txt\n');
  git('add', '.');
  git('commit', '-qm', 'Initial fixture');
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(temp, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
});

describe('Web Git local recovery', () => {
  it('reviews both staged and unstaged contents, refuses a stale change and discards only the reviewed file', async () => {
    write('one.txt', 'index');
    git('add', 'one.txt');
    write('one.txt', 'working');
    write('two.txt', 'keep');
    const review = (await run('gitDiscardReview', 'one.txt')) as { version: string };
    expect(review).toMatchObject({ committed: 'first', working: 'working', staged: 'index' });
    await expect(run('gitDiscard', 'one.txt', { version: review.version, confirm: false })).rejects.toThrow(
      /Confirm/
    );
    await expect(run('gitDiscard', 'one.txt', { version: review.version }, scopes.slice(0, -1))).rejects.toThrow(
      /approve/
    );
    write('one.txt', 'changed again');
    await expect(run('gitDiscard', 'one.txt', { version: review.version })).rejects.toThrow(/changed/);
    expect(read('one.txt')).toBe('changed again');
    const fresh = (await run('gitDiscardReview', 'one.txt')) as { version: string };
    await run('gitDiscard', 'one.txt', { version: fresh.version });
    expect(read('one.txt')).toBe('first');
    expect(read('two.txt')).toBe('keep');
    expect(git('diff', '--cached', '--name-only')).toBe('');
  }, 60000);
  it('detects untracked removal and rejects pathspecs, links and binary files', async () => {
    write('scratch.txt', 'disposable');
    write('a[1].txt', 'private');
    write('binary.txt', '\0\0');
    fs.linkSync(file('two.txt'), file('alias.txt'));
    for (const name of ['a[1].txt', 'binary.txt', 'alias.txt'])
      await expect(run('gitDiscardReview', name)).rejects.toThrow();
    const review = (await run('gitDiscardReview', 'scratch.txt')) as { version: string };
    expect(review).toMatchObject({ committed: null, staged: null, working: 'disposable' });
    await run('gitDiscard', 'scratch.txt', { version: review.version });
    expect(fs.existsSync(file('scratch.txt'))).toBe(false);
    expect(read('a[1].txt')).toBe('private');
  }, 60000);
  it('blocks shifted stash references, applies without dropping and deletes only a confirmed stash', async () => {
    write('one.txt', 'older stash');
    git('stash', 'push', '-qm', 'older');
    const older = git('rev-parse', 'stash@{0}');
    write('one.txt', 'newer stash');
    git('stash', 'push', '-qm', 'newer');
    await expect(run('gitDropStash', 'stash@{0}', { stashHash: older })).rejects.toThrow(/changed/);
    await expect(run('gitApply', 'stash@{0}', { stashHash: older })).rejects.toThrow(/changed/);
    const newest = git('rev-parse', 'stash@{0}');
    await run('gitApply', 'stash@{0}', { stashHash: newest });
    expect(read('one.txt')).toBe('newer stash');
    expect((await listBuildGitStashes('example')).stashes).toHaveLength(2);
    await run('gitDropStash', 'stash@{1}', { stashHash: older });
    expect(git('rev-parse', 'stash@{0}')).toBe(newest);
    expect(git('stash', 'list').split('\n')).toHaveLength(1);
  }, 80000);
  it('requires a clean project and a stable backup, restores with safety branch and shows the reflog', async () => {
    const initial = git('rev-parse', 'HEAD');
    git('branch', 'backup/first');
    write('one.txt', 'later');
    git('commit', '-qam', 'Second fixture');
    const later = git('rev-parse', 'HEAD');
    const backups = await run('gitBackups', '');
    expect(backups).toMatchObject([{ name: 'backup/first' }]);
    const preview = (await run('gitRestoreReview', 'backup/first')) as { version: string };
    expect(preview).toMatchObject({ target: initial, files: [{ file: 'one.txt', action: 'M' }] });
    write('two.txt', 'preserve');
    await expect(run('gitRestoreBackup', 'backup/first', { version: preview.version })).rejects.toThrow(/clean/);
    write('two.txt', 'unchanged');
    git('branch', '-f', 'backup/first', later);
    await expect(run('gitRestoreBackup', 'backup/first', { version: preview.version })).rejects.toThrow();
    expect(git('rev-parse', 'HEAD')).toBe(later);
    git('branch', '-f', 'backup/first', initial);
    await run('gitRestoreBackup', 'backup/first', { version: preview.version });
    expect(git('rev-parse', 'HEAD')).toBe(initial);
    expect(git('branch', '--list', 'backup/*', '--format=%(objectname)')).toContain(later);
    expect(await run('gitReflog', '')).toEqual(expect.arrayContaining([expect.objectContaining({ hash: later })]));
  }, 80000);
  it('never restores over an ignored local file', async () => {
    write('private.txt', 'part of old tree');
    git('add', '-f', 'private.txt');
    git('commit', '-qm', 'Tracked file');
    git('branch', 'backup/tracked');
    git('rm', '-q', 'private.txt');
    git('commit', '-qm', 'Stop tracking');
    write('private.txt', 'local only');
    await expect(run('gitRestoreReview', 'backup/tracked')).rejects.toThrow();
    expect(read('private.txt')).toBe('local only');
  }, 60000);
});
