import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { zipSync } from 'fflate';
import { projectPath } from '@main/services/desk-web/project-path';
import { browserPreset, savePresetInput, startEntries, maskOutput } from '@main/services/desk-web/tools-presets';
import type { BuildProjectPreset } from '@accomplish/shared';
import { listenerPid, permittedURL } from '@main/services/desk-web/tools-preview';
import { tools, closeWebTools } from '@main/services/desk-web/tools';
import type { WebContext } from '@main/services/desk-web/context';

const fakes = vi.hoisted(() => ({
  agentRoot: vi.fn(),
  gitStatus: vi.fn(),
  mismatch: vi.fn(),
  resolveMismatch: vi.fn(),
  presets: vi.fn(),
  writePreset: vi.fn(),
  push: vi.fn(),
  terminal: { createSession: vi.fn(), closeSession: vi.fn(), runCommand: vi.fn(), resizeSession: vi.fn() },
  runtime: vi.fn(),
  clearLogs: vi.fn(),
  preview: vi.fn(),
  lab: vi.fn(),
}));
vi.mock('electron', () => ({ BrowserWindow: vi.fn() }));
vi.mock('@main/services/build-mode/dev-process-manager', () => ({
  buildDevProcessManager: {
    getPreviewTarget: fakes.preview,
    getActiveSnapshot: fakes.runtime,
    clearLogs: fakes.clearLogs,
  },
}));
vi.mock('@main/services/build-mode/terminal-manager', () => ({ buildTerminalManager: fakes.terminal }));
vi.mock('@main/services/build-mode/file-service', () => ({ resolveAgentWorkspaceRoot: fakes.agentRoot }));
vi.mock('@main/services/build-mode/git-service', () => ({
  readBuildGitSummary: fakes.gitStatus,
  pushBuildGitBranch: fakes.push,
  readBuildGitMismatchSummary: fakes.mismatch,
  resolveBuildGitMismatch: fakes.resolveMismatch,
}));
vi.mock('@main/services/build-mode/quality-checks', () => ({}));
vi.mock('@main/services/build-mode/workspace-checkpoint', () => ({}));
vi.mock('@main/store/buildModePresets', () => ({
  listBuildModePresets: fakes.presets,
  upsertBuildModePreset: fakes.writePreset,
}));
vi.mock('@main/store/buildTaskHistory', () => ({}));
vi.mock('@main/store/appSettings', () => ({}));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForAgent: () => undefined }));
vi.mock('@main/services/model-providers', () => ({}));
vi.mock('@main/services/harness-lab/lab', () => ({ harnessLabCommand: fakes.lab }));

let tmp: string;
let root: string;
function context(grants: string[] = ['files', 'edit', 'upload'], deviceId = 'one') {
  return {
    active: () => true,
    deviceId,
    grants,
    projects: () => [{ agentId: 'example', id: 'approved' }],
    project: () => ({ root, agentId: 'example' }),
    require(...permissions: string[]) {
      for (const p of permissions) if (!grants.includes(p)) throw Error('Missing ' + p);
    },
  } as unknown as WebContext;
}
function request(op: string, input: Record<string, unknown> = {}, ctx = context()) {
  return tools(ctx, op, { project: 'approved', ...input });
}

beforeEach(() => {
  vi.clearAllMocks();
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-tools-')));
  root = path.join(tmp, 'approved');
  fs.mkdirSync(root);
  fakes.agentRoot.mockReturnValue(root);
});
afterEach(() => {
  closeWebTools('one');
  fs.rmSync(tmp, { force: true, recursive: true });
});

describe('project files', () => {
  it.each([
    '../outside',
    'C:/path',
    '\\\\share\\file',
    'dir/../name',
    'dir/.env.local',
    'file:stream',
    'CON.txt',
    '.git/config',
    'track.',
    'dir/COM1',
    'root~1/private',
    'node_modules/lib',
    'a\\..\\x',
  ])('blocks %s', (name) => {
    expect(() => projectPath(root, name, true)).toThrow();
  });
  it('detects a folder replaced with a junction and a hard-linked file', async () => {
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(outside);
    const secret = path.join(outside, 'notes.txt');
    fs.writeFileSync(secret, 'private');
    fs.symlinkSync(outside, path.join(root, 'junction'), 'junction');
    fs.linkSync(secret, path.join(root, 'linked'));
    await expect(request('read', { path: 'linked' })).rejects.toThrow();
    await expect(request('read', { path: 'junction/notes.txt' })).rejects.toThrow();
    await expect(request('create', { path: 'junction/new' })).rejects.toThrow();
    expect(fs.readdirSync(outside)).toEqual(['notes.txt']);
  });
  it('preserves the newer PC version on conflict and accepts a reviewed revision', async () => {
    const name = path.join(root, 'task.md');
    fs.writeFileSync(name, '\ufefffirst\r\n');
    const initial = (await request('read', { path: 'task.md' })) as { text: string; version: string };
    expect(initial.text).toBe('\ufefffirst\r\n');
    fs.writeFileSync(name, 'PC');
    const input = { path: 'task.md', text: 'Web', version: initial.version };
    const conflict = (await request('save', input)) as { version: string };
    expect(conflict).toMatchObject({ conflict: true, text: 'PC' });
    expect(fs.readFileSync(name, 'utf8')).toBe('PC');
    await expect(request('save', { ...input, version: conflict.version })).resolves.toMatchObject({
      conflict: false,
      text: 'Web',
    });
    expect(fs.readFileSync(name, 'utf8')).toBe('Web');
  });
  it('keeps secrets out of tree, search and exported archives', async () => {
    fs.writeFileSync(path.join(root, '.env'), 'needle');
    fs.writeFileSync(path.join(root, 'note.txt'), 'needle');
    expect(await request('tree')).toEqual([{ name: 'note.txt', folder: false }]);
    expect(await request('search', { query: 'need' })).toEqual([{ name: 'note.txt', line: 'needle' }]);
    const archive = (await request('zip')) as { data: string };
    await request('unzip', { ...archive, path: 'copy' });
    expect(fs.readdirSync(path.join(root, 'copy'))).toEqual(['note.txt']);
    await expect(request('unzip', { ...archive, path: 'copy' })).rejects.toThrow(/new folder/);
  });
  it('rejects archive traversal before writing and refuses uploads without consent', async () => {
    const data = Buffer.from(zipSync({ '../escaped': new Uint8Array([0]) })).toString('base64');
    await expect(request('unzip', { path: 'copy', data })).rejects.toThrow();
    await expect(request('upload', { path: 'file', data }, context(['files', 'edit']))).rejects.toThrow(/upload/);
    await expect(request('create', { path: 'file' }, context(['files']))).rejects.toThrow(/edit/);
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it('denies a project outside the agent workspace even with grants', async () => {
    fakes.agentRoot.mockReturnValue(path.join(tmp, 'other'));
    await expect(request('tree')).rejects.toThrow(/inside/);
  });
});

describe('project preview', () => {
  it('allows only the single loopback port and rejects redirects, credentials and other schemes', () => {
    for (const url of ['http://127.0.0.1:3100/', 'ws://127.0.0.1:3100/socket'])
      expect(permittedURL(url, 3100)).toBe(true);
    for (const url of [
      'http://127.0.0.1:3101/',
      'http://name@127.0.0.1:3100',
      'file:///c:/private',
      'https://outside.test',
      'http://127.0.0.1:3100@outside.test',
      'data:text/html,test',
    ])
      expect(permittedURL(url, 3100)).toBe(false);
  });
  it('requires one Windows listening PID, never a log or an established peer', () => {
    const peer = 'TCP 127.0.0.1:3100 127.0.0.1:51009 ESTABLISHED 5';
    const listener = 'TCP    127.0.0.1:3100   0.0.0.0:0   LISTENING   123';
    expect(listenerPid('Started http://127.0.0.1:3100/', 3100)).toBeUndefined();
    expect(listenerPid(peer, 3100)).toBeUndefined();
    expect(listenerPid(peer + '\r\n' + listener, 3100)).toBe(123);
    expect(listenerPid(listener + '\nTCP 0.0.0.0:3100 0.0.0.0:0 LISTENING 456', 3100)).toBeUndefined();
  });
  it('blocks stale input and a different project runtime', async () => {
    const ctx = context(['preview', 'input']);
    fakes.preview.mockReturnValue({ root: tmp });
    await expect(request('previewOpen', {}, ctx)).rejects.toThrow(/project/);
    await expect(request('previewInput', { id: 'gone', kind: 'tap', x: 0.2, y: 0.1 }, ctx)).rejects.toThrow(
      /Reopen/
    );
  });
});

describe('project clipboard and runtime controls', () => {
  async function pasteInput(mode: 'copy' | 'cut', file: string, next: string) {
    const { version } = (await request('clipboard', { mode, path: file })) as { version: string };
    return { mode, path: file, next, confirm: next, version };
  }
  it.each(['copy', 'cut'] as const)(
    'supports %s of an individual file and a folder including binary and empty entries',
    async (mode) => {
      fs.mkdirSync(path.join(root, 'src', 'empty'), { recursive: true });
      fs.writeFileSync(path.join(root, 'src', 'note.txt'), 'note');
      fs.writeFileSync(path.join(root, 'src', 'binary'), Buffer.from([0, 5, 0]));
      await request('paste', await pasteInput(mode, 'src/note.txt', 'moved.txt'));
      expect(fs.readFileSync(path.join(root, 'moved.txt'), 'utf8')).toBe('note');
      expect(fs.existsSync(path.join(root, 'src', 'note.txt'))).toBe(mode === 'copy');
      await request('paste', await pasteInput(mode, 'src', 'out'));
      expect(fs.readFileSync(path.join(root, 'out', 'binary'))).toEqual(Buffer.from([0, 5, 0]));
      expect(fs.existsSync(path.join(root, 'out', 'empty'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'src'))).toBe(mode === 'copy');
    }
  );
  it('refuses changed contents, cross-device pastes, existing destinations and recursive copies', async () => {
    fs.mkdirSync(path.join(root, 'src'));
    const source = path.join(root, 'src', 'note.txt');
    fs.writeFileSync(source, 'initial');
    fs.writeFileSync(path.join(root, 'target'), 'untouched');
    const cut = await pasteInput('cut', 'src', 'target');
    await expect(request('paste', cut)).rejects.toThrow(/exists/);
    await expect(request('paste', { ...cut, confirm: false })).rejects.toThrow(/Confirm/);
    await expect(request('paste', cut, context(['files', 'edit'], 'other'))).rejects.toThrow(/changed/);
    await expect(request('paste', await pasteInput('copy', 'src', 'src/more'))).rejects.toThrow(/inside itself/);
    fs.writeFileSync(source, 'local edit');
    await expect(request('paste', cut)).rejects.toThrow(/changed/);
    expect(fs.readFileSync(source, 'utf8')).toBe('local edit');
    expect(fs.readFileSync(path.join(root, 'target'), 'utf8')).toBe('untouched');
  });
  it('rechecks source and destination links and refuses protected descendants', async () => {
    const dir = path.join(root, 'src');
    fs.mkdirSync(dir);
    const input = await pasteInput('cut', 'src', 'link/moved');
    fs.symlinkSync(tmp, path.join(root, 'link'), 'junction');
    await expect(request('paste', input)).rejects.toThrow();
    fs.symlinkSync(tmp, path.join(dir, 'link'), 'junction');
    await expect(request('clipboard', { path: 'src', mode: 'copy' })).rejects.toThrow();
    fs.mkdirSync(path.join(root, 'protected'));
    fs.writeFileSync(path.join(root, 'protected', '.env'), 'private');
    await expect(request('clipboard', { path: 'protected', mode: 'cut' })).rejects.toThrow();
    await expect(request('paste', input, context(['files']))).rejects.toThrow(/edit/);
    expect(fs.existsSync(path.join(tmp, 'moved'))).toBe(false);
  });
  it('returns a bounded package and Next fingerprint without discovering parent Git or exposing hidden files', async () => {
    const ctx = context(['files', 'trusted', 'execute']);
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'app', version: '1.0', dependencies: { next: '1' } })
    );
    fs.mkdirSync(path.join(root, '.next'));
    const build = path.join(root, '.next', 'BUILD_ID');
    fs.writeFileSync(build, 'abc123');
    await expect(request('fingerprint', {}, ctx)).resolves.toMatchObject({
      packageName: 'app',
      packageVersion: '1.0',
      next: { isNextProject: true, buildId: 'abc123' },
      git: { available: false },
    });
    expect(fakes.gitStatus).not.toHaveBeenCalled();
    await expect(request('fingerprint', {}, context(['files']))).rejects.toThrow(/trusted/);
    fs.linkSync(build, path.join(root, 'hard'));
    await expect(request('fingerprint', {}, ctx)).rejects.toThrow();
  });
  it('requires explicit agent-wide clearance and a current runtime before clearing logs', async () => {
    const grants = ['preview', 'trusted', 'execute', 'edit'];
    const ctx = context(grants);
    fakes.runtime.mockResolvedValue({ workspaceRoot: root, runtime: { startedAt: 'now' } });
    const input = { startedAt: 'now', confirm: 'clearLogs' };
    await expect(request('clearLogs', input, context(['preview', 'trusted', 'execute']))).rejects.toThrow(/edit/);
    await expect(request('clearLogs', { ...input, confirm: false }, ctx)).rejects.toThrow(/Confirm/);
    await expect(request('clearLogs', { ...input, startedAt: 'old' }, ctx)).rejects.toThrow(/changed/);
    fakes.agentRoot.mockReturnValue(tmp);
    await expect(request('clearLogs', input, ctx)).rejects.toThrow(/whole agent workspace/);
    expect(fakes.clearLogs).not.toHaveBeenCalled();
    fakes.agentRoot.mockReturnValue(root);
    await request('clearLogs', input, ctx);
    expect(fakes.clearLogs).toHaveBeenCalledWith('example');
  });
});

describe('restricted developer actions', () => {
  const permissions: Record<string, string[]> = {
    files: [
      'tree',
      'clipboard',
      'paste',
      'fingerprint',
      'read',
      'download',
      'zip',
      'search',
      'save',
      'create',
      'rename',
      'delete',
      'checkpoints',
      'checkpointResolve',
      'checkpointDiff',
    ],
    upload: ['upload', 'unzip'],
    trusted: [
      'git',
      'diff',
      'conflicts',
      'stashes',
      'gitStage',
      'gitDiscardReview',
      'gitDiscard',
      'gitBackups',
      'gitRestoreReview',
      'gitRestoreBackup',
      'gitReflog',
      'gitDropStash',
      'gitCommit',
      'gitMerge',
      'gitPull',
      'gitCreate',
      'gitSwitch',
      'gitInit',
      'gitStash',
      'gitApply',
      'gitFetch',
      'gitPush',
      'gitPr',
      'terminalCreate',
      'terminals',
      'terminalOutput',
      'terminalRun',
      'terminalInput',
      'terminalResize',
      'terminalClear',
      'terminalClose',
      'terminalStop',
      'start',
      'stop',
      'build',
      'restart',
      'checks',
      'runChecks',
      'presets',
      'presetDelete',
      'presetSave',
      'runOnce',
      'gitBackup',
      'gitMergeUpstream',
      'gitAbortMerge',
      'gitCheckout',
    ],
    preview: ['previewOpen', 'previewClose', 'previewResize', 'previewInput', 'frame', 'runtime', 'logs'],
    lab: ['lab', 'labCommand'],
  };
  it.each(Object.entries(permissions).flatMap(([grant, ops]) => ops.map((op) => ({ op, grant }))))(
    'requires $grant for $op before accessing the service',
    async ({ op, grant }) => {
      await expect(request(op, {}, context([]))).rejects.toThrow('Missing ' + grant);
    }
  );
  it('keeps terminal sessions private and closes them on revocation', async () => {
    const grants = ['terminal', 'execute', 'trusted'];
    const ctx = context(grants);
    const input = { confirm: 'terminalCreate' };
    await expect(request('terminalCreate', input, context(['terminal', 'execute']))).rejects.toThrow(/trusted/);
    fakes.terminal.createSession.mockResolvedValue({ activeSessionId: 'example' });
    fakes.terminal.closeSession.mockResolvedValue({});
    await request('terminalCreate', input, ctx);
    const size = { id: 'example', cols: 80, rows: 24 };
    await expect(request('terminalResize', size, context(grants, 'two'))).rejects.toThrow(/this device/);
    await expect(request('terminalResize', { ...size, cols: 0 }, ctx)).rejects.toThrow(/columns/);
    await expect(request('terminalResize', { ...size, rows: 9.5 }, ctx)).rejects.toThrow(/columns/);
    expect(fakes.terminal.resizeSession).not.toHaveBeenCalled();
    await request('terminalResize', size, ctx);
    expect(fakes.terminal.resizeSession).toHaveBeenCalledWith('example', 'example', 80, 24);
    await expect(
      request('terminalRun', { id: 'example', command: 'echo hi' }, context(grants, 'two'))
    ).rejects.toThrow(/this device/);
    expect(fakes.terminal.runCommand).not.toHaveBeenCalled();
    closeWebTools('one');
    expect(fakes.terminal.closeSession).toHaveBeenCalledWith('example', 'example');
  });
  it('requires push permission, confirmation and the reviewed revision', async () => {
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'config'), '[core]\n');
    await expect(request('git', {}, context(['trusted', 'files', 'execute']))).rejects.toThrow(
      /complete repository/
    );
    expect(fakes.gitStatus).not.toHaveBeenCalled();
    fs.mkdirSync(path.join(root, '.git', 'objects'));
    fs.mkdirSync(path.join(root, '.git', 'refs'));
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fakes.gitStatus.mockResolvedValue({ branch: 'main', commit: 'ok', files: [] });
    const grants = ['files', 'trusted', 'execute', 'edit'];
    const ctx = context([...grants, 'push']);
    const input = { branch: 'main', commit: 'ok', confirm: 'gitPush' };
    await expect(request('gitPush', input, context(grants))).rejects.toThrow(/push/);
    await expect(request('gitPush', { ...input, confirm: false }, ctx)).rejects.toThrow(/Confirm/);
    await expect(request('gitPush', { ...input, commit: 'other' }, ctx)).rejects.toThrow(/changed/);
    expect(fakes.push).not.toHaveBeenCalled();
    fakes.mismatch.mockResolvedValue({
      branch: 'main',
      summary: { commit: 'ok' },
      upstream: 'origin/main',
      canMerge: true,
      remoteCommits: [{ hash: 'new' }],
    });
    const merge = { ...input, confirm: 'gitMergeUpstream', upstream: 'origin/main', head: 'old' };
    await expect(request('gitMergeUpstream', merge, ctx)).rejects.toThrow(/upstream/);
    expect(fakes.resolveMismatch).not.toHaveBeenCalled();
    fakes.resolveMismatch.mockResolvedValue({ ok: true, message: 'merged' });
    await request('gitMergeUpstream', { ...merge, head: 'new' }, ctx);
    expect(fakes.resolveMismatch).toHaveBeenCalledWith('example', '.', { action: 'merge', createBackup: true });
  });
  it('prevents a changed token limit or missing allowance grant from starting a trial', async () => {
    fakes.lab.mockResolvedValue({ trials: [{ id: 'one', kind: 'prompt', tokenLimit: 3000 }] });
    const req = { action: 'run', confirm: 'run', id: 'one', tokenLimit: 50 };
    const grants = ['lab', 'trusted', 'approve'];
    await expect(request('labCommand', req, context(grants))).rejects.toThrow(/increase/);
    await expect(request('labCommand', req, context([...grants, 'increase']))).rejects.toThrow(/allowance/);
    expect(fakes.lab.mock.calls.map((args) => args[4])).toEqual([{ action: 'view' }, { action: 'view' }]);
  });
  it('scopes lab metrics to a trusted device with history and file access', async () => {
    fakes.lab.mockResolvedValue({ trials: [] });
    const input = { action: 'compareRecorded', confirm: 'compareRecorded', left: 'a', right: 'b' };
    const manager = ['lab', 'trusted', 'approve', 'files'];
    await expect(request('labCommand', input, context(manager))).rejects.toThrow(/history/);
    await request('labCommand', input, context([...manager, 'history']));
    expect(fakes.lab.mock.calls.at(-1)?.[4]).toEqual({ action: 'compareRecorded', left: 'a', right: 'b' });
  });
});

describe('protected preset editor', () => {
  const preset: BuildProjectPreset = {
    id: 'a',
    agentId: 'example',
    workspaceRelativePath: '.',
    name: 'Project',
    createdAt: '1',
    updatedAt: '2',
    commands: {
      startCommand: 'npm start',
      startEntries: [
        { command: 'npm start', role: 'preview' },
        { command: 'worker', role: 'worker' },
      ],
      testCommand: 'npm test',
      buildCommand: 'tool --token=hidden-value',
    },
    activeEnvProfileId: 'dev',
    envProfiles: [{ id: 'dev', name: 'Development', variables: { API_KEY: 'hidden-value', MODE: 'test' } }],
  };
  it('never sends stored values or protected commands to the form and keeps grouped commands intact', () => {
    const safe = browserPreset(preset);
    expect(JSON.stringify(safe)).not.toContain('hidden-value');
    expect(safe.profiles[0].keys).toContain('API_KEY');
    expect(maskOutput([preset])('value hidden-value')).toBe('value [hidden]');
    const edited = savePresetInput('example', '.', preset, {
      name: 'Renamed',
      testCommand: 'vitest',
      startCommand: 'other',
      buildCommand: 'other',
    });
    expect(edited.commands?.startEntries).toEqual(preset.commands.startEntries);
    expect(edited.commands?.buildCommand).toBe(preset.commands.buildCommand);
    expect(edited.envProfiles).toEqual(preset.envProfiles);
    expect(() =>
      startEntries(root, {
        ...preset,
        commands: { startEntries: [{ command: 'worker', workspaceRelativePath: '../outside' }] },
      })
    ).toThrow();
  });
  it('requires explicit replacement, rejects protected system keys and preserves other values', () => {
    const input = { name: 'Project', profile: 'dev', variable: 'API_KEY', replacement: 'new-value' };
    expect(() => savePresetInput('example', '.', preset, input)).toThrow(/Confirm/);
    expect(() => savePresetInput('example', '.', preset, { ...input, variable: 'NODE_OPTIONS' })).toThrow(/system/);
    const edited = savePresetInput('example', '.', preset, { ...input, replace: 'API_KEY' });
    expect(edited.envProfiles?.[0].variables).toEqual({ MODE: 'test', API_KEY: 'new-value' });
    expect(preset.envProfiles[0].variables.API_KEY).toBe('hidden-value');
  });
  it('rejects concurrent preset edits before changing the store', async () => {
    fakes.presets.mockReturnValue({ presets: [preset] });
    const ctx = context(['trusted', 'execute', 'edit']);
    await expect(
      request('presetSave', { preset: 'a', updatedAt: '1', name: 'old', confirm: 'presetSave' }, ctx)
    ).rejects.toThrow(/changed/);
    expect(fakes.writePreset).not.toHaveBeenCalled();
  });
});
