import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webProfiles, type ProjectCheckReport } from '@shared/types/desk-web';
import type { WebContext } from '@main/services/desk-web/context';
import { tools } from '@main/services/desk-web/tools';

// Keep real Web dispatch, syntax checks, Git index and path guards. The Windows
// runtime, shell, CLI and unrestricted project commands must never be reached.
const pc = vi.hoisted(() => ({
  workspace: vi.fn(),
  latest: vi.fn(),
  runtime: vi.fn(),
  privateLogs: vi.fn(),
  run: vi.fn(() => {
    throw Error('Unexpected unrestricted command');
  }),
}));
vi.mock('@main/services/build-mode/file-service', () => ({ resolveAgentWorkspaceRoot: pc.workspace }));
vi.mock('@main/services/build-mode/dev-process-manager', () => ({
  buildDevProcessManager: {
    getActiveSnapshot: pc.runtime,
    getProjectLogs: pc.privateLogs,
    startDevelopmentProcess: pc.run,
    runStartCommandOnce: pc.run,
    runBuildCommand: pc.run,
  },
}));
vi.mock('@main/services/build-mode/terminal-manager', () => ({
  buildTerminalManager: { createSession: pc.run, runCommand: pc.run },
}));
vi.mock('@main/services/build-mode/quality-checks', () => ({
  getLatestBuildQualityCheckRun: pc.latest,
  runBuildQualityChecks: pc.run,
}));
vi.mock('@main/services/build-mode/git-service', () => ({ readBuildGitSummary: pc.run }));
vi.mock('@main/services/build-mode/workspace-checkpoint', () => ({}));
vi.mock('@main/services/desk-web/tools-preview', () => ({}));
vi.mock('@main/store/buildModePresets', () => ({ listBuildModePresets: () => ({ presets: [] }) }));
vi.mock('@main/store/buildTaskHistory', () => ({}));
vi.mock('@main/store/appSettings', () => ({}));
vi.mock('@main/services/agent-context', () => ({}));
vi.mock('@main/services/model-providers', () => ({}));
vi.mock('@main/services/harness-lab/lab', () => ({}));

let temp: string;
let root: string;
let active: boolean;
let selected: string;
function context(grants: string[] = [...webProfiles.Build]) {
  return {
    grants,
    active: () => active,
    require(...keys: string[]) {
      if (!active) throw Error('Device revoked');
      for (const key of keys) if (!grants.includes(key)) throw Error('Missing ' + key);
    },
    project(id: string) {
      if (id !== 'approved') throw Error('Project unavailable');
      return { root: selected, agentId: 'owner' };
    },
  } as WebContext;
}
function send(operation: string, ctx = context(), fields = {}) {
  return tools(ctx, operation, { project: 'approved', ...fields });
}
function write(name: string, contents: string) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}
beforeEach(() => {
  temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-review-')));
  root = path.join(temp, 'project');
  fs.mkdirSync(root);
  active = true;
  selected = root;
  pc.workspace.mockReturnValue(temp);
  pc.latest.mockReturnValue(null);
  pc.runtime.mockResolvedValue({
    workspaceRoot: root,
    runtime: { status: 'running', raw: 'private' },
    logs: ['private output'],
  });
  pc.privateLogs.mockReturnValue(['private output']);
});
afterEach(() => {
  const commandCalls = pc.run.mock.calls.length;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  expect(commandCalls).toBe(0);
});

describe('restricted Web Build routes', () => {
  it.each(['projectChecks', 'projectSummary', 'projectGit'])(
    '%s requires explicit review and file grants for this project',
    async (operation) => {
      const oldBuild = context(['chat', 'history', 'upload', 'build', 'files', 'edit', 'preview', 'input']);
      await expect(send(operation, oldBuild, { grants: ['inspect'], trusted: true })).rejects.toThrow(
        'Missing inspect'
      );
      await expect(send(operation, context(['inspect']))).rejects.toThrow('Missing files');
      await expect(send(operation, context(), { project: 'another' })).rejects.toThrow('Project unavailable');
      expect(pc.latest).not.toHaveBeenCalled();
      await expect(send(operation, context(['files', 'inspect']))).resolves.toBeTruthy();
      active = false;
      await expect(send(operation)).rejects.toThrow();
    }
  );

  it('lets the Build profile review a branch while blocking unrestricted routes and raw logs', async () => {
    write('.git/HEAD', 'ref: refs/heads/example\n');
    const review = await send('projectGit');
    expect(review).toMatchObject({ repository: true, branch: 'example', files: [] });
    expect(await send('runtime')).toEqual({ status: 'running', canClear: false });
    for (const operation of [
      'logs',
      'clearLogs',
      'git',
      'checks',
      'runChecks',
      'runOnce',
      'build',
      'start',
      'terminalCreate',
      'terminalRun',
    ])
      await expect(send(operation, context(), { confirm: operation })).rejects.toThrow(/Missing/);
    expect(pc.privateLogs).not.toHaveBeenCalled();
    expect(pc.run).not.toHaveBeenCalled();
  });

  it('exposes only package identity and same-project check statuses, without source, diagnostics or command output', async () => {
    write(
      'package.json',
      '\uFEFF' +
        JSON.stringify({ name: 'fixture', version: '1.2.3', scripts: { test: 'private' }, credentials: 'private' })
    );
    const last = {
      workspaceRoot: root,
      status: 'failed',
      startedAt: '2026-01-02T03:04:05.000Z',
      summary: 'private',
      checks: [
        {
          kind: 'lint',
          status: 'failed',
          command: 'private',
          output: 'private',
          summary: 'private',
          artifactPath: 'private',
        },
      ],
    };
    pc.latest.mockReturnValue(last);
    expect(await send('projectSummary')).toEqual({
      packageName: 'fixture',
      packageVersion: '1.2.3',
      previous: { status: 'failed', startedAt: last.startedAt, checks: [{ kind: 'lint', status: 'failed' }] },
    });
    expect(pc.latest).toHaveBeenCalledWith('owner', 'project');
    pc.latest.mockReturnValue({ ...last, workspaceRoot: temp });
    expect(await send('projectSummary')).toEqual({ packageName: 'fixture', packageVersion: '1.2.3' });
    write('package.json', JSON.stringify({
      dependencies: { react: '^19', 'private-client': 'file:private' },
      devDependencies: { typescript: '5' }, scripts: { start: 'never expose this' },
    }));
    expect(await send('projectSummary')).toEqual({ technologies: ['React', 'TypeScript'] });
    write('package.json', '{bad}');
    expect(await send('projectSummary')).toEqual({});
    expect(pc.privateLogs).not.toHaveBeenCalled();
  });

  it('parses JSON and TypeScript, recognises conflicts, and never invokes project scripts or code', async () => {
    const marker = path.join(temp, 'must-not-execute');
    write('package.json', JSON.stringify({ scripts: { test: 'node test.cjs', build: 'node test.cjs' } }));
    write('test.cjs', 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ',"executed");');
    write('src/view.tsx', 'export const view = (name:string) => <p>{name}</p>;');
    write('src/broken.ts', 'const valid = 1;\nconst broken: string = ; // private detail');
    write('src/broken.json', '{"private": }');
    write('src/conflict.md', 'a\nb\n<<<<<<< HEAD\nprivate');
    write('tsconfig.json', '{ // permitted comments\n}');
    const report = (await send('projectChecks')) as ProjectCheckReport;
    expect(report).toMatchObject({ checked: 7, parsed: 5, truncated: false });
    expect(report.issues).toHaveLength(3);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'src/broken.ts',
          line: 2,
          problem: expect.stringMatching(/^Parser error/),
        }),
        expect.objectContaining({ path: 'src/broken.json', problem: 'Invalid JSON' }),
        expect.objectContaining({
          path: 'src/conflict.md',
          line: 3,
          problem: 'Possible unresolved merge conflict',
        }),
      ])
    );
    expect(JSON.stringify(report)).not.toContain('private');
    expect(fs.existsSync(marker)).toBe(false);
    expect(pc.run).not.toHaveBeenCalled();
  });

  it('does not open protected files, unsupported types, hidden folders, junctions or hard links', async () => {
    const outside = path.join(temp, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'private.ts'), 'const invalid = ;');
    fs.symlinkSync(outside, path.join(root, 'redirect'), 'junction');
    fs.linkSync(path.join(outside, 'private.ts'), path.join(root, 'linked.ts'));
    for (const name of [
      '.env.json',
      '.ssh/key.json',
      '.git/notes.ts',
      'node_modules/pkg/code.ts',
      'unsupported.exe',
    ])
      write(name, '<<<<<<< HEAD\nprivate');
    write('large.js', '!'.repeat(256 * 1024 + 1));
    write('safe.ts', 'const answer: number = 42;');
    const opened = vi.spyOn(fs, 'openSync');
    const report = (await send('projectChecks')) as ProjectCheckReport;
    expect(report).toMatchObject({ checked: 1, parsed: 1, issues: [], truncated: false });
    const openedUnderTemp = opened.mock.calls.map(([p]) => String(p)).filter((p) => p.startsWith(temp));
    expect(openedUnderTemp).toEqual([path.join(root, 'safe.ts')]);
    fs.linkSync(path.join(outside, 'private.ts'), path.join(root, 'package.json'));
    expect(await send('projectSummary')).toEqual({});
  });

  it('discards a pending report when the device is revoked or the approved project changes', async () => {
    write('bad.ts', 'const data = ;');
    const pending = send('projectChecks');
    active = false;
    await expect(pending).rejects.toThrow(/revoked|access/i);
    active = true;
    const stale = send('projectChecks');
    selected = temp;
    await expect(stale).rejects.toThrow(/access/i);
    selected = root;
    expect(await send('projectChecks')).toMatchObject({ checked: 1 });
  });
});
