import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PermissionPolicySettings } from '@accomplish/shared';
import { fullAgentGrants, webProfiles } from '@shared/types/desk-web';
import { webAgentTools, projectServerConfig } from '@main/opencode/web-tool-config';
import { assertWebProjectAccess, checkWebTool, webToolEnabled } from '@main/opencode/web-tools';
import { startWebProjectServer } from '@main/opencode/web-project-server';
import {
  buildActionRecovery,
  isGeneralBuildAction,
  loadBuildRecoveryState,
  recordFailedBuildAction,
} from '@main/opencode/build-action-recovery';
import { webConfig, getWebRun, checkLiveAccess, type WebRun } from '@main/services/desk-web/tasks-policy';
import type { WebContext } from '@main/services/desk-web/context';
import { invalidateDevice } from '@main/services/desk-web/events';

type Lease = Awaited<ReturnType<typeof startWebProjectServer>>;
let temp: string;
let root: string;
let active: boolean;
let current: string;
let server: Lease | undefined;
const settings: PermissionPolicySettings = {
  file: { allowWorkspaceWritesWithoutPrompt: true, allowTaskScopedAllowAll: false, defaultDecision: 'prompt' },
  runtime: {
    defaultToolDecision: 'prompt',
    defaultQuestionDecision: 'prompt',
    blockedToolNames: [],
    allowedToolNames: [],
  },
  audit: { maxEntries: 100 },
};
function device(grants: string[] = webProfiles.Build): WebContext {
  return {
    deviceId: 'phone',
    grants,
    active: () => active,
    project: () => ({ root: current, agentId: 'agent' }),
    require: (...all) => {
      if (!active || !all.every((g) => grants.includes(g))) throw Error('denied');
    },
    visible: () => true,
    projects: () => [{ id: 'selected', agentId: 'agent', name: 'project' }],
    privateTask: vi.fn(),
    upload: vi.fn(),
  };
}
function project(grants: string[] = webProfiles.Build): WebRun {
  return getWebRun(
    webConfig(
      device(grants),
      { prompt: 'test', agentId: 'agent', workingDirectory: root, buildMode: true },
      'selected'
    )
  )!;
}
async function rpc(method: string, params: unknown = {}, headers: Record<string, string> = {}) {
  const { url, key } = server!;
  return fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', method, id: 1, params }),
  });
}
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  expect(r.status).toBe(200);
  const { result } = await r.json();
  if (result.isError) throw Error(result.content[0].text);
  return JSON.parse(result.content[0].text);
}
function connect(s: Lease) {
  vi.stubEnv('OPENDESKMATE_WEB_PROJECT_URL', s.url);
  vi.stubEnv('OPENDESKMATE_WEB_PROJECT_KEY', s.key);
}
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-agent-'));
  root = current = path.join(temp, 'project');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'test.ts'), 'First line\nconst test = "ReleaseCandidate";');
  fs.writeFileSync(path.join(root, 'readme.md'), 'hello');
  active = true;
});
afterEach(() => {
  server?.close();
  server = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(temp, { recursive: true, force: true });
});

describe('project-scoped OpenCode tools', () => {
  it('lets a scoped agent inspect a failure without clearing it or treating a lookup as a mutation', () => {
    const guard = buildActionRecovery(temp, root, () => undefined);
    guard.before('run', 'previous', 'other_action', {});
    expect(recordFailedBuildAction(temp, root, 'run', 'previous', 'other_action', {})).toBe('review');
    const before = loadBuildRecoveryState(temp, 'run');
    expect(before.ambiguous).toHaveLength(1);
    vi.stubEnv('OPENDESKMATE_WEB_PROJECT_URL', 'http://127.0.0.1:7777/mcp');
    for (const name of ['project_list', 'project_search', 'project_check', 'project_git_status']) {
      expect(isGeneralBuildAction(name, {})).toBe(false);
      expect(isGeneralBuildAction(name, {}, false)).toBe(true);
      guard.before('run', name, name, {});
      guard.after('run', name, name, { output: 'limited scan' });
    }
    expect(loadBuildRecoveryState(temp, 'run')).toEqual(before);
    expect(() => guard.before('run', 'other', 'project_delete', {})).toThrow('held');
  });
  it('lets Build locate and search files when unrelated desktop grants are off', () => {
    for (const grant of fullAgentGrants.filter((g) => g !== 'files' && g !== 'edit')) {
      const policy = project(webProfiles.Trusted.filter((g) => g !== grant)).tools!;
      const enabled = ['read', 'write', 'edit', 'ask-user-question_ask', 'project_list', 'project_search'];
      for (const name of enabled) expect(webToolEnabled(policy, name)).toBe(true);
      for (const name of ['glob', 'grep', 'bash', 'shell', 'project_delete', 'project_read', 'execute', 'subagent'])
        expect(webToolEnabled(policy, name)).toBe(false);
    }
    const readonly = project(['files', 'build']).tools!;
    expect(webToolEnabled(readonly, 'project_search')).toBe(true);
    expect(webToolEnabled(readonly, 'write')).toBe(false);
    expect(webToolEnabled({ edit: false }, 'project_list')).toBe(false);
    for (const name of ['project_list', 'project_search']) {
      expect(() => checkWebTool(readonly, name, {}, root)).not.toThrow();
      expect(() => checkWebTool(readonly, name, { path: 'src' }, root)).not.toThrow();
      expect(() => checkWebTool(readonly, name, { path: '../private' }, root)).toThrow();
      expect(() => checkWebTool(readonly, name, { path: 'src/test.ts' }, root)).toThrow();
      expect(() => checkWebTool(readonly, name, {}, temp)).toThrow();
    }
  });
  it('honours model file limits, blocked tools and workspace write policy', () => {
    const policy = project().tools!;
    const readOnly = webAgentTools('edit', true, settings, 'workspace-read');
    expect(readOnly).toMatchObject({
      read: true,
      project_list: true,
      project_search: true,
      edit: false,
      write: false,
    });
    expect(webToolEnabled(policy, 'write', readOnly)).toBe(false);
    expect(webToolEnabled(policy, 'project_search', readOnly)).toBe(true);
    const denied = webAgentTools('edit', true, {
      ...settings,
      runtime: { ...settings.runtime, blockedToolNames: ['grep', 'edit'] },
    });
    expect(denied).toMatchObject({ project_list: true, project_search: false, edit: false, write: false });
    expect(webToolEnabled(policy, 'project_search', denied)).toBe(false);
    for (const mode of ['off', 'internet'] as const) {
      expect(webAgentTools('edit', false, settings, mode)).toMatchObject({
        read: false,
        project_list: false,
        project_search: false,
        write: false,
      });
    }
    const askFirst = webAgentTools('edit', true, {
      ...settings,
      file: { ...settings.file, allowWorkspaceWritesWithoutPrompt: false },
    });
    expect(askFirst).toMatchObject({ read: true, edit: false, write: false });
    expect(webAgentTools('edit', true, settings, 'workspace-edit')).toMatchObject({
      read: true,
      edit: true,
      write: true,
      project_list: true,
      project_search: true,
    });
  });
  it('exposes just two MCP tools in the project and reuses the filtered Web search', async () => {
    server = await startWebProjectServer(project(['build', 'files', 'edit']));
    connect(server);
    expect(JSON.stringify(projectServerConfig)).not.toContain(server.key);
    await expect(assertWebProjectAccess()).resolves.toBeUndefined();
    const init = await rpc('initialize', { protocolVersion: '2025-11-25' });
    expect((await init.json()).result.protocolVersion).toBe('2025-11-25');
    expect((await rpc('notifications/initialized')).status).toBe(202);
    const list = await rpc('tools/list');
    expect((await list.json()).result.tools.map((t: { name: string }) => t.name)).toEqual(['list', 'search']);
    await expect(call('check')).rejects.toThrow('Review unavailable');
    await expect(call('git_status')).rejects.toThrow('Review unavailable');
    expect((await call('list')).entries).toEqual([
      { name: 'src', folder: true },
      { name: 'readme.md', folder: false },
    ]);
    expect((await call('list', { path: 'src' })).entries).toEqual([{ name: 'src/test.ts', folder: false }]);
    expect((await call('search', { query: 'releasecandidate' })).entries).toEqual([
      { name: 'src/test.ts', line: 'const test = "ReleaseCandidate";' },
    ]);
    expect((await call('search', { query: 'test.ts' })).entries).toEqual([{ name: 'src/test.ts' }]);
    expect((await call('search', { query: 'test.ts', path: '.' })).entries).toHaveLength(1);
    expect((await call('search', { query: 'readme', path: 'src' })).entries).toEqual([]);
  });
  it('only offers read-only project reviews in Build with both grants and local tool permission', () => {
    const policy = project(['files', 'inspect', 'build']).tools!;
    const chat = getWebRun(
      webConfig(device(), { prompt: 'question', agentId: 'agent', workingDirectory: root }, 'selected')
    )!;
    const denied = webAgentTools(
      'edit',
      true,
      {
        ...settings,
        runtime: { ...settings.runtime, blockedToolNames: ['git', 'project_check'] },
      },
      'workspace-edit',
      true
    );
    for (const name of ['project_check', 'project_git_status']) {
      expect(webToolEnabled(policy, name, webAgentTools('read', false, settings, 'workspace-read', true))).toBe(
        true
      );
      expect(webToolEnabled(policy, name, webAgentTools('edit', true, settings, 'workspace-edit'))).toBe(false);
      expect(webToolEnabled(policy, name, webAgentTools('read', true, settings, 'off', true))).toBe(false);
      expect(webToolEnabled(policy, name, denied)).toBe(false);
      expect(webToolEnabled(chat.tools!, name)).toBe(false);
      expect(() => checkWebTool(policy, name, {}, root)).not.toThrow();
      expect(() => checkWebTool(policy, name, { path: '../other' }, root)).toThrow();
      expect(() => checkWebTool(policy, name, {}, temp)).toThrow();
      for (const missing of ['files', 'inspect']) {
        expect(() =>
          checkWebTool(project(webProfiles.Build.filter((g) => g !== missing)).tools!, name, {}, root)
        ).toThrow();
      }
    }
  });
  it('runs static checks and Git review for the selected project only, rechecking inspection access', async () => {
    const grants = [...webProfiles.Build];
    server = await startWebProjectServer(project(grants));
    fs.writeFileSync(path.join(root, 'bad.json'), '{');
    const list = await rpc('tools/list');
    expect((await list.json()).result.tools.map((t: { name: string }) => t.name)).toEqual([
      'list',
      'search',
      'check',
      'git_status',
    ]);
    expect((await call('check')).issues).toContainEqual(
      expect.objectContaining({ path: 'bad.json', problem: 'Invalid JSON' })
    );
    expect((await call('git_status')).repository).toBe(false);
    for (const name of ['check', 'git_status'])
      await expect(call(name, { path: temp })).rejects.toThrow('Review unavailable');
    grants.splice(grants.indexOf('inspect'), 1);
    for (const name of ['check', 'git_status']) await expect(call(name)).rejects.toThrow('Review unavailable');
    expect((await call('list')).entries.length).toBeGreaterThan(0);
  });
  it('prevents steering a worker with more inspection access, including from an otherwise fully trusted device', () => {
    const config = webConfig(
      device(),
      { prompt: 'test', agentId: 'agent', workingDirectory: root, buildMode: true },
      'selected'
    );
    expect(() => checkLiveAccess(device(), config)).not.toThrow();
    expect(() => checkLiveAccess({ ...device(webProfiles.Trusted), projects: () => [] }, config)).toThrow(
      'unavailable'
    );
    for (const grants of [webProfiles.Build, webProfiles.Trusted]) {
      expect(() => checkLiveAccess(device(grants.filter((g) => g !== 'inspect')), config)).toThrow('denied');
    }
    active = false;
    expect(() => checkLiveAccess(device(), config)).toThrow('no longer paired');
  });
  it('does not disclose linked, private or excluded paths or accept an alternate project', async () => {
    fs.writeFileSync(path.join(temp, 'private.txt'), 'hidden-message');
    fs.writeFileSync(path.join(root, '.env'), 'hidden-message');
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.writeFileSync(path.join(root, 'node_modules', 'module.js'), 'hidden-message');
    fs.linkSync(path.join(temp, 'private.txt'), path.join(root, 'linked.txt'));
    fs.symlinkSync(temp, path.join(root, 'redirect'), process.platform === 'win32' ? 'junction' : 'dir');
    server = await startWebProjectServer(project());
    expect((await call('list')).entries.map((e: { name: string }) => e.name)).toEqual(['src', 'readme.md']);
    expect((await call('search', { query: 'hidden-message' })).entries).toEqual([]);
    expect((await call('search', { query: 'linked' })).entries).toEqual([]);
    for (const path of ['..', '../', 'redirect', 'node_modules', '.env', 'C:/Windows', temp, 'src/test.ts'])
      await expect(call('list', { path })).rejects.toThrow('visible project folder');
    await expect(call('search', { query: 'test', root: temp })).rejects.toThrow('visible project folder');
    await expect(call('search', { query: 'x'.repeat(161) })).rejects.toThrow('visible project folder');
    await expect(call('delete', { path: 'readme.md' })).rejects.toThrow('visible project folder');
    expect(fs.readFileSync(path.join(root, 'readme.md'), 'utf8')).toBe('hello');
  });
  it('limits pages without losing the next file', async () => {
    for (let i = 0; i < 110; i++)
      fs.writeFileSync(path.join(root, 'src', String(i).padStart(3, '0') + '.txt'), 'hello');
    server = await startWebProjectServer(project());
    const first = await call('list', { path: 'src' });
    expect(first.nextOffset).toBe(100);
    const second = await call('list', { path: 'src', offset: first.nextOffset });
    expect(second.entries[0].name).toBe('src/100.txt');
    expect((await call('search', { query: 'hello' })).limited).toBe(true);
  });
  it('rejects browser requests, unrelated runs, stale grants and disabled profiles', async () => {
    server = await startWebProjectServer(project());
    connect(server);
    expect((await rpc('tools/list', {}, { Origin: 'http://127.0.0.1' })).status).toBe(403);
    const other = await startWebProjectServer(project());
    try {
      expect((await rpc('tools/list', {}, { Authorization: 'Bearer ' + other.key })).status).toBe(403);
    } finally {
      other.close();
    }
    current = temp;
    expect((await rpc('tools/list')).status).toBe(403);
    current = root;
    active = false;
    await expect(assertWebProjectAccess()).rejects.toThrow('Project access changed');
    expect((await rpc('tools/list')).status).toBe(403);
  });
  it('fails closed if a selected project is swapped out or the PC changes permissions', async () => {
    server = await startWebProjectServer(project());
    connect(server);
    fs.renameSync(root, path.join(temp, 'original'));
    fs.mkdirSync(root);
    expect((await rpc('tools/list')).status).toBe(403);
    await expect(assertWebProjectAccess()).rejects.toThrow('Project access changed');
    server.close();
    server = await startWebProjectServer(project());
    connect(server);
    invalidateDevice('different phone');
    await expect(assertWebProjectAccess()).resolves.toBeUndefined();
    invalidateDevice('phone');
    await expect(assertWebProjectAccess()).rejects.toThrow('Project access changed');
  });
});
