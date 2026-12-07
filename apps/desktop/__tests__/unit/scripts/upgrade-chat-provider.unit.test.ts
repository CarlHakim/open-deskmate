import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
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
