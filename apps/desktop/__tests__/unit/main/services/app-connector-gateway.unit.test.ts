import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { ServerResponse, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { APP_CONNECTOR_EXTENSION_CATALOG, appConnectorLabel } from '@shared/types/app-connectors';
import { isObservationTool, observedToolOutcome } from '@main/opencode/tool-outcome';
import { listAppConnectorActions } from '@main/services/app-connector-catalog';

const state = vi.hoisted(() => ({ dir: '', approve: vi.fn(), observe: vi.fn() }));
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
vi.mock('electron', () => ({ app: { getPath: () => state.dir }, dialog: { showMessageBox: state.approve } }));
vi.mock('@main/store/agents', () => ({
  getDefaultAgentId: () => 'main',
  getAgent: (id: string) => ({ id }),
}));
vi.mock('@main/store/secureStorage', () => ({ getAppConnectorSecret: vi.fn(async () => 'test-only-token') }));
vi.mock('@main/store/taskHistory', () => ({ getTask: () => undefined }));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySessionByTaskId: () => undefined }));
vi.mock('@main/store/tokenUsage', () => ({ getTaskCost: () => ({ costUsd: 0 }) }));
vi.mock('@main/runtime/agent-engine', () => ({}));
vi.mock('@main/hooks/hook-runner', () => ({ runRuntimeHooks: async () => ({ ok: true }) }));
vi.mock('@main/services/subagents/subagent-spawn', () => ({}));
vi.mock('@main/services/subagents/subagent-control', () => ({}));
vi.mock('@main/services/harness-lab/recorded-builds', () => ({
  recordedBuilds: () => ({ connectorAttempt: state.observe }),
}));
vi.mock('@main/services/workboard-agent-tools', () => ({}));
vi.mock('@main/services/connector-outbound', () => ({}));
vi.mock('@main/services/node-commands', () => ({}));
vi.mock('@main/plugins/plugin-registry', () => ({
  listEnabledPluginToolContributions: () => [
    {
      id: 'plugin',
      name: 'note',
      action: 'app_connector_execute',
      defaults: { connector: 'obsidian', action: 'write_note' },
    },
  ],
}));
beforeEach(() => {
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
  const { setAppConnectorExtensionConfig: save } = await import('@main/store/appConnectorExtensions');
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
      url: route.startsWith('/') ? route : '/app-connectors/' + route,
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
    id: 'obsidian',
    enabled: true,
    baseUrl: state.dir,
    notes: 'private note',
    accountId: 'business',
    accessByAgent: { child: 'read', writer: 'custom' },
    allowedActionsByAgent: { writer: ['write_note'] },
  });
  return { save, lease, post };
}
const write = { connector: 'obsidian', action: 'write_note', args: { path: 'report.md', content: 'ok' } };

it('binds Chat, Build and plugin calls to the task, filters discovery, and executes a real vault round trip', async () => {
  const { lease, post } = await fixture();
  for (const route of ['list', 'execute', 'discover'])
    expect((await post('', route, write)).status).toBe(403);
  const main = lease('main', false),
    child = lease('child'),
    writer = lease('writer'),
    outsider = lease('other');
  expect(await post(outsider.token, 'list', { agentId: 'main' })).toMatchObject({ connectors: [] });
  const inventory = await post(child.token, 'list');
  expect(inventory).toMatchObject({ connectors: [{ connectorId: 'obsidian', access: 'read' }] });
  expect(JSON.stringify(inventory)).not.toContain('private note');
  const discover = await post(child.token, 'discover', { connector: 'obsidian' });
  expect(discover).toMatchObject({
    actions: ['read_note', 'list_notes', 'search_notes'].map((action) => ({
      action,
      requiresApproval: false,
    })),
  });
  expect((await post(child.token, 'execute', { ...write, agentId: 'main' })).status).toBe(400);
  const plugin = { name: 'note', arguments: { args: write.args, agentId: 'main' } };
  expect((await post(child.token, '/plugins/tools/execute', plugin)).status).toBe(400);
  expect(state.approve).not.toHaveBeenCalled();
  expect((await post(main.token, 'execute', write)).status).toBe(200);
  expect(state.approve).toHaveBeenCalledTimes(1);
  expect(readFileSync(path.join(state.dir, 'report.md'), 'utf8')).toBe('ok');
  const read = { connector: 'obsidian', action: 'read_note', args: { path: 'report.md' } };
  expect(await post(child.token, 'execute', read)).toMatchObject({ status: 200, data: { content: 'ok' } });
  expect((await post(writer.token, 'execute', read)).status).toBe(400);
  expect((await post(writer.token, '/plugins/tools/execute', plugin)).status).toBe(200);
  expect(state.approve).toHaveBeenCalledTimes(1);
  child.revoke();
  expect((await post(child.token, 'list')).status).toBe(403);
});

it('does not silently switch accounts and respects manual binding', async () => {
  const { save, lease, post } = await fixture();
  const { token } = lease();
  save({ id: 'obsidian', instanceId: 'personal', enabled: true, baseUrl: state.dir, accountId: 'personal' });
  expect(await post(token, 'execute', write)).toMatchObject({
    status: 400,
    detail: expect.stringMatching(/Multiple/),
  });
  expect((await post(token, 'execute', { ...write, connectorInstanceId: 'missing' })).status).toBe(400);
  expect(
    (await post(token, 'execute', { ...write, connectorInstanceId: 'default', accountId: 'personal' }))
      .status,
  ).toBe(400);
  expect(await post(token, 'execute', { ...write, accountId: 'personal' })).toMatchObject({
    connectorInstanceId: 'personal',
  });
  save({ id: 'obsidian', instanceId: 'personal', autoBindTools: false });
  expect(await post(token, 'list')).toMatchObject({ connectors: [{ instanceId: 'default' }] });
  expect((await post(token, 'discover', { connector: 'obsidian', accountId: 'personal' })).status).toBe(400);
  expect(
    (await post(token, 'discover', { connector: 'obsidian', connectorInstanceId: 'personal' })).status,
  ).toBe(200);
});

it('fails closed on refusal, cancellation and authorization changes during approval', async () => {
  const { save, lease, post } = await fixture();
  const main = lease();
  state.approve.mockResolvedValueOnce({ response: 0 });
  expect((await post(main.token, 'execute', write)).status).toBe(400);
  state.approve.mockImplementationOnce(() => {
    main.revoke();
    return { response: 1 };
  });
  expect((await post(main.token, 'execute', write)).status).toBe(403);
  state.approve.mockImplementationOnce(() => {
    save({ id: 'obsidian', enabled: false });
    return { response: 1 };
  });
  expect((await post(lease().token, 'execute', write)).status).toBe(400);
  expect(existsSync(path.join(state.dir, 'report.md'))).toBe(false);
});

it('retries a transient read once, never repeats a write and asks before raw API calls', async () => {
  const { save, lease, post } = await fixture();
  save({ id: 'github', enabled: true, accessByAgent: { main: 'write' } });
  const { token } = lease();
  const fetchMock = vi.mocked(fetch);
  fetchMock.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(Response.json([]));
  expect(await post(token, 'execute', { connector: 'github', action: 'list_repositories' })).toMatchObject({
    status: 200,
    retried: true,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
  const failed = await post(token, 'execute', {
    connector: 'github',
    action: 'create_issue',
    args: { owner: 'org', repo: 'repo', title: 'example' },
  });
  expect(failed).toMatchObject({ status: 400, detail: expect.stringMatching(/503/) });
  expect(fetchMock).toHaveBeenCalledTimes(3);
  state.approve.mockResolvedValueOnce({ response: 0 });
  expect(
    (await post(token, 'execute', { connector: 'github', action: 'request', args: { path: '/user' } }))
      .status,
  ).toBe(400);
  expect(state.approve).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('omits incognito activity and scopes the prompt to permitted auto-bound app IDs', async () => {
  const { lease, post } = await fixture();
  const { connectorPrompt } = await import('@main/services/app-connector-awareness');
  expect(connectorPrompt('main', false)).toContain('obsidian(ask)');
  expect(connectorPrompt('child', true)).toContain('desktop_full');
  expect(connectorPrompt('main', false)).not.toContain('business');
  expect(connectorPrompt('other', false)).toBe('');
  await post(lease('main', true, true).token, 'execute', write);
  expect((await import('@main/services/app-connector-activity')).recentActions('obsidian')).toHaveLength(0);
  expect(state.observe).not.toHaveBeenCalled();
});

it('recognizes connector reads and validates matching provider receipts before reporting success', () => {
  const name = 'node-tools_app_connector_execute';
  for (const { id } of APP_CONNECTOR_EXTENSION_CATALOG)
    for (const spec of listAppConnectorActions(id)) {
      expect(isObservationTool(name, spec), spec.action).toBe(spec.risk === 'read');
    }
  expect(appConnectorLabel(name, { connector: 'github', action: 'list_branches' })).toContain('GitHub');
  const receipt = {
    connector: 'obsidian',
    connectorInstanceId: 'default',
    action: 'write_note',
    detail: 'saved',
  };
  const outcome = (data: unknown) =>
    observedToolOutcome({ status: 'completed', input: write, output: JSON.stringify(data) }, name);
  expect(outcome(receipt).status).toBe('completed');
  expect(outcome({ ...receipt, connector: 'gmail' }).status).toBe('error');
  expect(outcome({ error: 'declined' }).status).toBe('error');
});

it('offers only usable actions to background agents and distinguishes mistakes from attempted delivery', async () => {
  const { save, lease, post } = await fixture();
  save({ id: 'gmail', enabled: true, accessByAgent: { child: 'ask' } });
  const child = lease('child').token;
  expect((await post(child, 'discover', { connector: 'gmail', action: 'send_message' })).status).toBe(400);
  expect((await post(child, 'discover', { connector: 'gmail', action: 'list_messages' })).status).toBe(200);
  const target = { connector: 'gmail', action: 'send_message' };
  const token = lease().token;
  for (const args of [
    {},
    { raw: 'YWJj' },
    { raw: 'YWJj', to: 'a@example.org' },
    { to: 'a@example.org', subject: 'hello', text: 'Hi', html: 'different' },
  ]) {
    expect(await post(token, 'execute', { ...target, args })).toMatchObject({
      status: 400,
      detail: expect.stringMatching(/^Not executed/),
      recovery: expect.stringContaining('app_connector_discover'),
    });
  }
  expect(state.approve).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  state.approve.mockResolvedValueOnce({ response: 0 });
  expect(
    await post(token, 'execute', { ...target, args: { to: 'a@example.org', subject: 'hello', text: 'Hi' } }),
  ).toMatchObject({
    status: 400,
    detail: expect.stringMatching(/^Not executed/),
    recovery: expect.stringContaining('Respect the decision'),
  });
  expect(state.approve.mock.calls[0][0].detail).toContain('a@example.org');
  expect(fetch).not.toHaveBeenCalled();
});

it('expires successful probes, clears them on credential changes, and only verifies delivered webhooks', async () => {
  const { recordConnectionTest, withConnectionHealth, invalidateConnection } = await import(
    '@main/services/app-connector-activity'
  );
  const status = {
    connectorId: 'email-triggers',
    runtimeKey: 'email-triggers',
    running: true,
    configured: true,
    mode: 'webhook',
  } as const;
  const result = { ...status, ok: true, detail: 'Configured' };
  recordConnectionTest(result);
  expect(withConnectionHealth(status).health).toBe('unverified');
  recordConnectionTest(result, true);
  expect(withConnectionHealth(status).health).toBe('verified');
  expect(withConnectionHealth({ ...status, running: false, health: 'disabled' }).health).toBe('disabled');
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
  try {
    expect(withConnectionHealth(status).health).toBe('unverified');
  } finally {
    later.mockRestore();
  }
  recordConnectionTest({ ...result, ok: false }, true);
  expect(withConnectionHealth(status).health).toBe('failed');
  invalidateConnection(status.runtimeKey);
  expect(withConnectionHealth(status).health).toBe('unverified');
});

it('matches only known browser hosts and separates Google editors when measuring tool selection', async () => {
  const { appForBrowserVisit } = await import('@main/services/app-connector-awareness');
  expect(appForBrowserVisit({ url: 'https://docs.google.com/spreadsheets/d/example' })).toBe('google-sheets');
  expect(appForBrowserVisit({ url: 'https://docs.google.com/presentation/d/example' })).toBe('google-slides');
  expect(appForBrowserVisit({ url: 'https://docs.google.com/document/d/example' })).toBe('google-docs');
  expect(appForBrowserVisit({ url: 'https://other.invalid/github.com' })).toBeUndefined();
  expect(appForBrowserVisit({ url: 'invalid' })).toBeUndefined();
});
