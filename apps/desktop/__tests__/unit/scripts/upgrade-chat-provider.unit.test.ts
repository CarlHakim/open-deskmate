import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createUpgradeSeedProvider, rejectProxyTunnel } = require('../../../scripts/upgrade-chat-provider.cjs');
let sandbox: string;
let fixture: Awaited<ReturnType<typeof createUpgradeSeedProvider>>;
const prompt = 'Release fixture question';
const workspace = 'release test workspace';
const page = { evaluate: (fn: (value: unknown) => unknown, arg: unknown) => fn(arg) };

beforeEach(async () => {
  sandbox = await mkdtemp(path.join(tmpdir(), 'upgrade-chat-provider-'));
  fixture = await createUpgradeSeedProvider(sandbox);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await fixture.close();
  await rm(sandbox, { recursive: true, force: true });
});

it.runIf(process.platform === 'win32')('initializes the same empty database the installed CLI checks before its next launch', async () => {
  const modules = path.join(sandbox, 'resources', 'app.asar.unpacked', 'node_modules');
  await mkdir(modules, { recursive: true });
  await symlink(path.dirname(require.resolve('opencode-ai/package.json')), path.join(modules, 'opencode-ai'),
    process.platform === 'win32' ? 'junction' : 'dir');
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, USERPROFILE: sandbox, HOME: sandbox,
    TEMP: sandbox, TMP: sandbox, TMPDIR: sandbox, ...fixture.env, OPENCODE_CONFIG_CONTENT: '{"enabled_providers":[]}',
  };
  await fixture.prepareRuntime(path.join(sandbox, 'OpenDeskmate.exe'), env);
  const cli = path.join(modules, 'opencode-ai', 'bin', 'opencode.exe');
  const result = await promisify(execFile)(cli, ['session', 'list', '--standalone', '--format', 'json'],
    { env, cwd: sandbox, windowsHide: true, timeout: 30000 });
  expect(result.stderr).not.toMatch(/database migration/i);
  expect(JSON.parse(result.stdout)).toEqual([]);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(env.OPENCODE_DB, { readOnly: true });
  try {
    expect(db.prepare('SELECT count(*) AS turns FROM session_message').get()?.turns).toBe(0);
  } finally { db.close(); }
}, 60000);

it('tolerates a proxy client resetting its CONNECT socket while the 403 is being written', () => {
  const socket = Object.assign(new EventEmitter(), { destroy: vi.fn(), end: vi.fn() });
  socket.end.mockImplementation(() => {
    socket.emit('error', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }));
  });
  rejectProxyTunnel({}, socket);
  expect(socket.end).toHaveBeenCalledWith('HTTP/1.1 403 Forbidden\r\n\r\n');
  expect(socket.destroy).toHaveBeenCalledOnce();
});

it('refuses to dispatch when an archived title generator could use a saved provider key', async () => {
  const startTask = vi.fn();
  vi.stubGlobal('window', { accomplish: { getAllApiKeys: async () => ({ google: { exists: true } }), startTask } });
  await expect(fixture.seedReleaseConversation({ page, workspace, prompt })).rejects.toThrow('no stored provider keys');
  expect(startTask).not.toHaveBeenCalled();
});

it('requires its own loopback answer in persisted history', async () => {
  let baseUrl = '';
  let stored: { id: string; messages: { type: string; content: string }[] };
  vi.stubGlobal('window', { accomplish: {
    getAllApiKeys: async () => ({}), upsertAgent: vi.fn(),
    setModelContextLimitOverride: vi.fn(), setSelectedModel: vi.fn(),
    setOllamaConfig: async (value: { baseUrl: string }) => { baseUrl = value.baseUrl; },
    startTask: async () => {
      const request = await fetch(baseUrl + '/v1/chat/completions', { method: 'POST',
        body: JSON.stringify({ model: 'fixture', messages: [{ role: 'user', content: prompt }] }) });
      expect(request.ok).toBe(true);
      const result = await request.json();
      stored = { id: 'release-task', messages: [{ type: 'user', content: prompt }, { type: 'assistant', content: result.choices[0].message.content }] };
      return stored;
    },
    getTask: async () => stored,
  } });
  const result = await fixture.seedReleaseConversation({ page, prompt, workspace, waitForCompletedTask: (read: () => unknown) => read() });
  expect(result.task.messages[1].content).toBe(result.answer);
  expect(JSON.parse(fixture.env.OPENCODE_CONFIG_CONTENT).enabled_providers).toEqual(['ollama']);
  expect((await fetch(baseUrl + '/v1/chat/completions', { method: 'POST',
    body: JSON.stringify({ model: 'fixture', messages: [{ role: 'user', content: 'other history' }] }) })).status).toBe(400);
  expect((await fetch(baseUrl + '/npm/private-package')).status).toBe(403);
});
