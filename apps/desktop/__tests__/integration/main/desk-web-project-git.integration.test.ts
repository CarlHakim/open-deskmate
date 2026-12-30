import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebContext } from '@main/services/desk-web/context';
import { projectGit } from '@main/services/desk-web/project-git';

let temp: string;
let root: string;
const file = (name: string) => path.join(root, name);
const write = (name: string, value: string | Buffer) => fs.writeFileSync(file(name), value);
// Only fixture creation uses Git. No credentials, global settings or remote service.
function git(...args: string[]) {
  return runGit('', ...args);
}
function runGit(input: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  return execFileSync('git', args, {
    cwd: root,
    input,
    env: {
      ...env,
      HOME: temp,
      USERPROFILE: temp,
      XDG_CONFIG_HOME: temp,
      GIT_CONFIG_GLOBAL: path.join(temp, 'empty'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Test',
      GIT_COMMITTER_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}

function context(allowed = true) {
  return {
    require(...keys: string[]) {
      if (!allowed || keys.some((key) => key !== 'files' && key !== 'inspect')) throw Error('Missing permission');
    },
    project(id: string) {
      if (id !== 'approved') throw Error('Project unavailable');
      return { agentId: 'agent', root };
    },
  } as WebContext;
}

beforeEach(() => {
  temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-project-git-')));
  root = path.join(temp, 'project');
  fs.mkdirSync(root);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(temp, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
});

function init() {
  git('init', '-q', '-b', 'features/current');
  fs.mkdirSync(file('docs'));
  write('docs/notes.txt', 'notes\n');
  write('tracked.txt', 'one\n');
  write('unchanged.txt', 'untouched\n');
  git('add', '.');
}

describe('restricted project Git review', () => {
  it('only compares the approved working tree to the index and reads packed and detached refs', async () => {
    init();
    git('commit', '-qm', 'Fixture');
    const commit = git('rev-parse', 'HEAD');
    git('pack-refs', '--all');
    write('tracked.txt', 'staged only\n');
    git('add', 'tracked.txt');
    write('untracked.txt', 'local');
    write('unchanged.txt', 'untouched\r\n');
    expect(await projectGit(context(), 'approved')).toMatchObject({
      repository: true,
      branch: 'features/current',
      commit,
      files: [],
    });
    write('tracked.txt', 'same length\n');
    fs.unlinkSync(file('docs/notes.txt'));
    fs.rmdirSync(file('docs'));
    // Neither the config nor custom driver settings should be needed to read the index.
    write('.git/config', 'unparseable configuration');
    write('.git/HEAD', commit + '\n');
    const before = fs.readFileSync(file('.git/index'));
    const review = await projectGit(context(), 'approved');
    expect(review.branch).toBeUndefined();
    expect(review.commit).toBe(commit);
    expect(review.files).toEqual([
      { path: 'docs/notes.txt', status: 'Deleted' },
      { path: 'tracked.txt', status: 'Modified' },
    ]);
    expect(fs.readFileSync(file('.git/index'))).toEqual(before);
  });

  it('requires file permission, respects project selection, and does not search parent folders', async () => {
    await expect(projectGit(context(false), 'approved')).rejects.toThrow('Missing permission');
    await expect(projectGit(context(), 'unapproved')).rejects.toThrow('Project unavailable');
    fs.mkdirSync(path.join(temp, '.git'));
    expect(await projectGit(context(), 'approved')).toMatchObject({ repository: false, files: [] });
    git('init', '-q', '-b', 'main');
    expect(await projectGit(context(), 'approved')).toMatchObject({ repository: true, branch: 'main', files: [] });
  });

  it('reports an unresolved merge once and bounds large results', async () => {
    init();
    const oid = git('rev-parse', ':tracked.txt');
    const conflicts = [1, 2, 3].map((stage) => '100644 ' + oid + ' ' + stage + '\tconflict.txt');
    const extra = Array.from({ length: 205 }, (_, i) => '100644 ' + oid + '\tmissing' + i + '.txt');
    runGit([...conflicts, ...extra, ''].join('\n'), 'update-index', '--index-info');
    const review = await projectGit(context(), 'approved');
    expect(review.truncated).toBe(true);
    expect(review.files).toHaveLength(200);
    expect(review.files.filter((entry) => entry.status === 'Conflict')).toEqual([
      { path: 'conflict.txt', status: 'Conflict' },
    ]);
  });

  it('omits sensitive, linked and oversized files even when their names are already tracked', async () => {
    init();
    write('.env.local', 'private');
    git('add', '-f', '.env.local');
    fs.unlinkSync(file('.env.local'));
    const elsewhere = path.join(temp, 'elsewhere');
    fs.renameSync(file('docs'), elsewhere);
    fs.symlinkSync(elsewhere, file('docs'), 'junction');
    fs.linkSync(file('tracked.txt'), path.join(temp, 'other'));
    write('unchanged.txt', Buffer.alloc(2 * 1024 * 1024 + 1));
    const opened = vi.spyOn(fs, 'openSync');
    const result = await projectGit(context(), 'approved');
    expect(result).toMatchObject({ files: [], truncated: true });
    expect(JSON.stringify(result)).not.toContain('.env');
    for (const [location] of opened.mock.calls)
      expect([file('.git/HEAD'), file('.git/index')]).toContain(String(location));
  });

  it('rejects redirected metadata and never follows a linked worktree', async () => {
    init();
    fs.linkSync(file('.git/index'), path.join(temp, 'index'));
    await expect(projectGit(context(), 'approved')).rejects.toThrow('Cannot safely review');
    const other = path.join(temp, 'external');
    fs.renameSync(file('.git'), other);
    write('.git', 'gitdir: ../external');
    await expect(projectGit(context(), 'approved')).rejects.toThrow('Cannot safely review');
    fs.unlinkSync(file('.git'));
    fs.symlinkSync(other, file('.git'), 'junction');
    await expect(projectGit(context(), 'approved')).rejects.toThrow('Cannot safely review');
  });

  it('rejects indirect refs, unsupported index versions and damaged checksums', async () => {
    init();
    const head = fs.readFileSync(file('.git/HEAD'));
    write('.git/HEAD', 'ref: refs/heads/../../../outside');
    await expect(projectGit(context(), 'approved')).rejects.toThrow('Cannot safely review');
    write('.git/HEAD', head);
    git('update-index', '--index-version', '4');
    await expect(projectGit(context(), 'approved')).rejects.toThrow('Cannot safely review');
    git('update-index', '--index-version', '2');
    const data = fs.readFileSync(file('.git/index'));
    data[data.length - 1] ^= 1;
    write('.git/index', data);
    await expect(projectGit(context(), 'approved')).rejects.toThrow('Cannot safely review');
  });

  it('discards the scan after a grant change, project switch or an index update', async () => {
    init();
    const first = context();
    const pending = projectGit(first, 'approved');
    first.require = context(false).require;
    await expect(pending).rejects.toThrow('Missing permission');
    const second = context();
    const switched = projectGit(second, 'approved');
    second.project = () => ({ root: temp, agentId: 'agent' });
    await expect(switched).rejects.toThrow('Cannot safely review');
    const stale = projectGit(context(), 'approved');
    write('.git/index', 'stale');
    await expect(stale).rejects.toThrow('Cannot safely review');
  });
});
