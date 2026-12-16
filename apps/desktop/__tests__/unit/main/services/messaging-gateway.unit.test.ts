import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { ServerResponse, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  dir: '',
  approve: vi.fn(),
  observe: vi.fn(),
  deliver: vi.fn(),
  hook: vi.fn(),
}));
vi.mock('electron-store', async (original) => {
  const { default: Store } = await original<typeof import('electron-store')>();
  return {
    default: class extends Store {
      constructor(options: object) {
        super({ ...options, cwd: state.dir, projectName: 'fixture' });
      }
    },
  };
});
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
  app: { getPath: () => state.dir },
  dialog: { showMessageBox: state.approve },
}));
vi.mock('@main/store/agents', () => ({
  getDefaultAgentId: () => 'main',
  getAgent: (id: string) => ({ id }),
}));
vi.mock('@main/store/secureStorage', () => ({ getAppConnectorSecret: vi.fn(async () => 'test-only-token') }));
vi.mock('@main/store/taskHistory', () => ({ getTask: () => undefined }));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySessionByTaskId: () => undefined }));
vi.mock('@main/store/tokenUsage', () => ({ getTaskCost: () => ({ costUsd: 0 }) }));
vi.mock('@main/runtime/agent-engine', () => ({}));
vi.mock('@main/hooks/hook-runner', () => ({ runRuntimeHooks: state.hook }));
vi.mock('@main/services/subagents/subagent-spawn', () => ({}));
vi.mock('@main/services/subagents/subagent-control', () => ({}));
vi.mock('@main/services/harness-lab/recorded-builds', () => ({
  recordedBuilds: () => ({ messagingAttempt: state.observe }),
}));
vi.mock('@main/services/workboard-agent-tools', () => ({}));
vi.mock('@main/services/connector-outbound', () => ({}));
vi.mock('@main/services/node-commands', () => ({}));
vi.mock('@main/plugins/plugin-registry', () => ({
  listEnabledPluginToolContributions: () => [
    {
      id: 'plugin',
      name: 'notify',
      action: 'connector_send_message',
      defaults: { connector: 'telegram' },
    },
  ],
}));
vi.mock('@main/services/messaging-http', () => ({ messagingCredential: async () => 'test-token' }));
vi.mock('@main/services/messaging-actions', () => ({ executeMessagingAction: state.deliver }));
vi.mock('@main/services/user-presence', () => ({ getUserPresenceState: () => ({ active: true }) }));
beforeEach(() => {
  state.hook.mockReset().mockResolvedValue({ ok: true });
  state.deliver
    .mockReset()
    .mockResolvedValue({ detail: 'Accepted', deliveryStatus: 'sent', deliveryId: 'receipt' });
  vi.resetModules();
  state.dir = mkdtempSync(path.join(tmpdir(), 'app-connector-access-'));
  state.approve.mockReset().mockResolvedValue({ response: 1 });
  state.observe.mockReset();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected request')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(state.dir, { recursive: true, force: true });
});

async function fixture() {
  const { issueToolScope } = await import('@main/runtime/task-tool-scope');
  const { createNodeToolsApiServer } = await import('@main/node-tools-api');
  const { setGatewayConnectorExtensionConfig: save } = await import('@main/store/gatewayConnectorExtensions');
  const listen = createNodeToolsApiServer().listeners('request')[0];
  const lease = (agentId = 'main', build = true, incognito = false) =>
    issueToolScope({
      agentId,
      taskId: 'task',
      workspace: state.dir,
      build,
      incognito,
      allowUserQuestions: agentId === 'main',
    });
  async function post(token: string, route: string, body: object = {}) {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), {
      headers: { authorization: 'Bearer ' + token },
      method: 'POST',
      url: route.startsWith('/') ? route : '/messaging/' + route,
    }) as unknown as IncomingMessage;
    const res = new ServerResponse(req);
    let response: Record<string, unknown> = {};
    vi.spyOn(res, 'end').mockImplementation((chunk: unknown) => {
      response = JSON.parse(String(chunk));
      return res;
    });
    await listen(req, res);
    return { status: res.statusCode, ...response };
  }

  save({
    id: 'telegram',
    enabled: true,
    accountId: 'business',
    accessPolicyMode: 'allowlist',
    allowedUserIds: ['41', '42'],
    allowedGroupIds: ['-100'],
    contacts: [{ name: 'Ada', id: '41', kind: 'dm' }],
    metadata: { client_secret: 'private-information', mode: 'local' },
    accessByAgent: { child: 'read', writer: 'custom' },
    allowedActionsByAgent: { writer: ['send'] },
  });
  return { save, lease, post };
}
const select = { connector: 'telegram' };
const send = { ...select, recipient: 'Ada', action: 'send', args: { text: 'Hello' } };

it('binds every route, including plugins and the old shortcut, to the actual live task', async () => {
  const { post, lease } = await fixture();
  for (const path of ['list', 'execute', 'discover', '/connectors/send-message']) {
    expect((await post('', path, send)).status).toBe(403);
  }
  expect(await post(lease('other').token, 'list', { agentId: 'main' })).toMatchObject({ connectors: [] });
  const child = lease('child');
  expect(await post(child.token, 'list')).toMatchObject({
    connectors: [{ connector: 'telegram', access: 'read' }],
  });
  const inventory = await post(child.token, 'discover', select);
  expect(JSON.stringify(inventory)).not.toContain('private-information');
  expect(JSON.stringify(inventory)).not.toContain('"action":"send"');
  expect(await post(child.token, 'execute', { ...send, agentId: 'main' })).toMatchObject({ status: 400 });
  expect(await post(child.token, '/connectors/send-message', { ...send, text: 'send' })).toMatchObject({
    status: 400,
  });
  const plugin = { name: 'notify', arguments: { ...send, text: 'Hi', agentId: 'main' } };
  expect(await post(child.token, '/plugins/tools/execute', plugin)).toMatchObject({ status: 400 });
  expect(state.deliver).not.toHaveBeenCalled();
  child.revoke();
  expect(await post(child.token, 'list')).toMatchObject({ status: 403 });
  expect(await post(lease().token, '/plugins/tools/execute', plugin)).toMatchObject({ status: 200 });
  expect(state.approve).toHaveBeenCalledTimes(1);
});

it('refuses ambiguous, unlisted, mislabeled and nonexistent recipients or instances before delivery', async () => {
  const { post, lease, save } = await fixture();
  const task = lease();
  for (const patch of [
    { recipient: undefined },
    { recipient: 'Missing' },
    { targetId: '41' },
    { recipient: undefined, targetKind: 'channel', targetId: '41' },
    { accountId: 'unknown' },
    { connectorInstanceId: 'unknown' },
    { recipient: undefined, targetKind: 'dm', targetId: '43' },
  ]) {
    expect(await post(task.token, 'execute', { ...send, ...patch })).toMatchObject({ status: 400 });
  }
  save({ id: 'telegram', instanceId: 'work', enabled: true, allowedUserIds: ['41'] });
  expect(await post(task.token, 'execute', send)).toMatchObject({
    status: 400,
    detail: expect.stringMatching(/several/i),
  });
  expect(state.approve).not.toHaveBeenCalled();
  expect(state.deliver).not.toHaveBeenCalled();
  expect(await post(task.token, 'execute', { ...send, accountId: 'business' })).toMatchObject({
    status: 200,
    targetId: '41',
    targetKind: 'dm',
  });
});

it('distinguishes requested messages from proactive notifications and shares duplicate prevention across aliases', async () => {
  const { post, lease } = await fixture();
  const task = lease();
  expect(await post(task.token, 'execute', { ...send, proactive: true })).toMatchObject({ status: 400 });
  expect(await post(task.token, 'execute', send)).toMatchObject({
    status: 200,
    deliveryStatus: 'sent',
    deliveryId: 'receipt',
  });
  expect(
    await post(task.token, '/connectors/send-message', { ...select, text: 'Hello', recipient: 'Ada' }),
  ).toMatchObject({ duplicatePrevented: true });
  expect(state.approve).toHaveBeenCalledTimes(1);
  expect(state.deliver).toHaveBeenCalledTimes(1);
  expect(state.observe.mock.calls.map((args) => args[1])).toContain('duplicate');
  expect(JSON.stringify(state.observe.mock.calls)).not.toContain('Hello');
});
it('checks consent and changes of destination while approval is open', async () => {
  const { post, lease, save } = await fixture();
  const task = lease();
  state.approve.mockResolvedValueOnce({ response: 0 });
  expect(await post(task.token, 'execute', send)).toMatchObject({
    status: 400,
    detail: expect.stringMatching(/declined/),
  });
  state.approve.mockImplementationOnce(async () => {
    save({ id: 'telegram', contacts: [{ name: 'Ada', kind: 'dm', id: '42' }] });
    return { response: 1 };
  });
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 400 });
  state.approve.mockImplementationOnce(async () => {
    task.revoke();
    return { response: 1 };
  });
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 403 });
  expect(state.deliver).not.toHaveBeenCalled();
});
it('prevents silent successes and blind retries of uncertain sends', async () => {
  const { post, lease } = await fixture();
  const task = lease();
  state.deliver.mockResolvedValueOnce({
    deliveryId: 'failed',
    deliveryStatus: 'silenced',
    detail: 'Suppressed',
  });
  expect(await post(task.token, 'execute', send)).toMatchObject({
    status: 400,
    detail: expect.stringMatching(/silenced/),
  });
  expect(await post(task.token, 'execute', send)).toMatchObject({
    status: 400,
    detail: expect.stringMatching(/uncertain/),
  });
  expect(state.deliver).toHaveBeenCalledTimes(1);
});
it('keeps secrets encrypted in storage and masked when editing', async () => {
  await fixture();
  const { getGatewayConnectorExtensionConfig } = await import('@main/store/gatewayConnectorExtensions');
  const { publicMessagingConfig, restoreSavedSecrets } = await import('@main/store/messaging-secrets');
  const config = getGatewayConnectorExtensionConfig('telegram');
  expect(config.metadata?.client_secret).toBe('private-information');
  const displayed = publicMessagingConfig(config);
  expect(displayed.metadata?.mode).toBe('local');
  expect(displayed.metadata?.client_secret).not.toBe('private-information');
  expect(restoreSavedSecrets(displayed.metadata!, config.metadata)).toEqual(config.metadata);
  expect(readFileSync(path.join(state.dir, 'gateway-connector-extensions.json'), 'utf8')).not.toContain(
    'private-information',
  );
});
it('checks encrypted schedules at delivery time and never replays them', async () => {
  const { post, lease, save } = await fixture();
  const task = lease();
  const { runDueMessages, listMessagingSchedules } = await import('@main/services/messaging-schedules');
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const schedule = (delay: number) =>
      post(task.token, 'execute', {
        ...send,
        action: 'schedule',
        args: { text: 'secret-message', at: new Date(now + delay).toISOString() },
      });
    await schedule(10000);
    await schedule(20000);
    await schedule(30000);
    const cancel = listMessagingSchedules().find((s) => s.at === new Date(now + 30000).toISOString());
    expect(cancel?.status).toBe('pending');
    expect(
      await post(task.token, 'execute', {
        ...select,
        action: 'cancel_schedule',
        args: { deliveryId: cancel!.id },
      }),
    ).toMatchObject({ deliveryStatus: 'cancelled' });
    expect(readFileSync(path.join(state.dir, 'messaging-schedules.json'), 'utf8')).not.toContain(
      'secret-message',
    );
    clock.mockReturnValue(now + 11000);
    await runDueMessages();
    await runDueMessages();
    expect(state.deliver).toHaveBeenCalledTimes(1);
    save({ id: 'telegram', accessByAgent: { main: 'read' } });
    clock.mockReturnValue(now + 40000);
    await runDueMessages();
    expect(state.deliver).toHaveBeenCalledTimes(1);
    expect(
      listMessagingSchedules()
        .map((s) => s.status)
        .sort(),
    ).toEqual(['cancelled', 'failed', 'sent']);
  } finally {
    clock.mockRestore();
  }
});
it('keeps private receipts off disk, disables private schedules and releases receipts on close', async () => {
  const { post, lease } = await fixture();
  const task = lease('main', true, true);
  expect(await post(task.token, 'execute', { ...send, action: 'schedule' })).toMatchObject({ status: 400 });
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 200 });
  expect(state.deliver).toHaveBeenCalledWith(expect.objectContaining({ incognito: true }));
  expect(state.observe).not.toHaveBeenCalled();
  const store = await import('@main/store/connectorDeliveries');
  store.createConnectorDeliveryRecord({
    id: 'private',
    taskId: 'task',
    connectorId: 'telegram',
    connectorInstanceId: 'default',
    metadata: { incognito: 'true' },
    textPreview: 'private',
    originalLength: 7,
    filteredLength: 7,
    chunks: [],
  });
  expect(store.getConnectorDelivery('private')).toBeDefined();
  expect(store.listConnectorDeliveries()).toEqual([]);
  task.revoke();
  expect(store.getConnectorDelivery('private')).toBeUndefined();
});
it('restricts local uploads and attachment downloads to the selected workspace and task', async () => {
  await fixture();
  const { messagingMedia, rememberDownload, downloadChunk } = await import('@main/services/messaging-media');
  writeFileSync(path.join(state.dir, 'demo.txt'), 'safe');
  writeFileSync(path.join(state.dir, '.env'), 'hidden');
  for (const filePath of ['../other.txt', '.env'])
    await expect(messagingMedia({ filePath }, state.dir)).rejects.toThrow();
  const { args } = await messagingMedia({ filePath: 'demo.txt' }, state.dir);
  const scope = new AbortController();
  const download = rememberDownload('owner', args, scope.signal);
  expect(() => downloadChunk('other', download.attachmentId, 0)).toThrow();
  expect(downloadChunk('owner', download.attachmentId, 0).base64).toBe(
    Buffer.from('safe').toString('base64'),
  );
  scope.abort();
  expect(() => downloadChunk('owner', download.attachmentId, 0)).toThrow();
});

it('filters account restrictions on targetless reads and never reinterprets a known DM as a channel', async () => {
  const { post, lease, save } = await fixture();
  const task = lease();
  save({ id: 'telegram', accessPolicyMode: 'open' });
  expect(
    await post(task.token, 'execute', {
      ...send,
      recipient: undefined,
      targetKind: 'channel',
      targetId: '41',
    }),
  ).toMatchObject({ status: 400 });
  save({ id: 'telegram', allowedAccountIds: ['personal'] });
  expect(await post(task.token, 'list')).toMatchObject({ connectors: [] });
  expect(await post(task.token, 'execute', { ...select, action: 'list_contacts' })).toMatchObject({
    status: 400,
  });
  expect(state.deliver).not.toHaveBeenCalled();
});
it('grants only selected actions to custom agents and applies notification limits to unattended tasks', async () => {
  const { post, lease, save } = await fixture();
  const task = lease('writer');
  expect(await post(task.token, 'discover', select)).toMatchObject({ actions: [{ action: 'send' }] });
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 400 });
  save({ id: 'telegram', notifications: 'always' });
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 200 });
  expect(state.approve).not.toHaveBeenCalled();
  expect(await post(task.token, 'execute', { ...select, action: 'list_contacts' })).toMatchObject({
    status: 400,
  });
  expect(state.deliver).toHaveBeenCalledTimes(1);
});

it('prevents hook changes to the chosen destination and hides message content from hooks', async () => {
  const { post, lease } = await fixture();
  const task = lease();
  state.hook.mockResolvedValueOnce({
    ok: true,
    inputPatch: { targetKind: 'dm', targetId: '42', recipient: undefined },
  });
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 403 });
  expect(state.deliver).not.toHaveBeenCalled();
  expect(await post(task.token, 'execute', send)).toMatchObject({ status: 200, targetId: '41' });
  expect(JSON.stringify(state.hook.mock.calls)).not.toContain('Hello');
});
it('refuses extra recipients, malformed account IDs and action aliases before any effects', async () => {
  const { post, lease } = await fixture();
  const task = lease();
  for (const input of [
    { ...send, action: 'messaging_send' },
    { ...send, accountId: 'business ' },
    { ...select, action: 'list_contacts', recipient: 'Ada' },
  ]) {
    expect(await post(task.token, 'execute', input)).toMatchObject({ status: 400 });
  }
  expect(state.deliver).not.toHaveBeenCalled();
});
