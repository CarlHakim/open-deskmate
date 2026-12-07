import { mkdtempSync, rmSync } from 'node:fs';
import { ServerResponse, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ dir: '', hook: vi.fn(), lookup: vi.fn(), board: vi.fn(), spawn: vi.fn() }));
vi.mock('electron-store', async original => {
  const { default: Store } = await original<typeof import('electron-store')>();
  return { default: class extends Store { constructor(options: object) { super({ ...options, cwd: state.dir, projectName: 'fixture' }); } } };
});
vi.mock('electron', () => ({ app: { getPath: () => state.dir }, BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('@main/store/taskHistory', () => ({ getTask: state.lookup }));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySessionByTaskId: () => undefined }));
vi.mock('@main/store/tokenUsage', () => ({ getTaskCost: () => ({ costUsd: 0 }) }));
vi.mock('@main/runtime/agent-engine', () => ({}));
vi.mock('@main/runtime/task-runtime-messaging', () => ({ emitTaskActivityEvent: () => {} }));
vi.mock('@main/hooks/hook-runner', () => ({ runRuntimeHooks: state.hook }));
vi.mock('@main/services/subagents/subagent-spawn', () => ({ spawnSubagent: state.spawn }));
vi.mock('@main/services/harness-lab/recorded-builds', () => ({ recordedBuilds: () => [] }));
vi.mock('@main/services/workboard-agent-tools', () => ({ executeWorkboardAgentTool: state.board }));
vi.mock('@main/services/connector-outbound', () => ({}));
vi.mock('@main/services/node-commands', () => ({}));
vi.mock('@main/services/app-connector-runtimes', () => ({}));
vi.mock('@main/plugins/plugin-registry', () => ({ listEnabledPluginToolContributions: () => [
  { id: 'testing', name: 'delegate', action: 'subagent_spawn', defaults: { parentTaskId: 'default-other' } },
] }));

beforeEach(() => {
  vi.resetModules();
  state.dir = mkdtempSync(path.join(tmpdir(), 'node-tools-scope-'));
  state.hook.mockReset().mockResolvedValue({ ok: true });
  state.lookup.mockReset();
  state.spawn.mockReset().mockResolvedValue({ status: 'accepted' });
  state.board.mockReset().mockReturnValue({ ok: true });
});
afterEach(() => rmSync(state.dir, { recursive: true, force: true }));

async function fixture() {
  const registry = await import('@main/store/subagentRegistry');
  const { issueToolScope } = await import('@main/runtime/task-tool-scope');
  const { createNodeToolsApiServer } = await import('@main/node-tools-api');
  const server = createNodeToolsApiServer();
  const listen = server.listeners('request')[0];
  const now = new Date().toISOString();
  for (const [runId, parentTaskId] of [['one', 'parent'], ['two', 'parent'], ['other', 'elsewhere']]) {
    registry.registerSubagentRun({ runId, parentTaskId, parentAgentId: 'owner', childAgentId: 'writer',
      childTaskId: runId + '-task', childSessionKey: runId, task: 'Fixture ' + runId,
      depth: 1, mode: 'run', status: 'running', createdAt: now, updatedAt: now });
  }
  const lease = (taskId: string) => issueToolScope({ taskId, agentId: 'owner', build: true, workspace: state.dir });
  // Invoke the same listener registered by the native server without opening a socket.
  async function post(token: string, route: string, body: object) {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), {
      headers: { authorization: 'Bearer ' + token }, method: 'POST', url: route.startsWith('/') ? route : '/subagents/' + route,
    }) as unknown as IncomingMessage;
    const res = new ServerResponse(req);
    let response: Record<string, unknown> = {};
    vi.spyOn(res, 'end').mockImplementation((chunk: unknown) => { response = JSON.parse(String(chunk)); return res; });
    await listen(req, res);
    return { status: res.statusCode, response };
  }
  return { registry, lease, post };
}

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { release, promise };
}

it('routes overlapping siblings to their own progress and rejects conflicting selectors', async () => {
  const { registry, lease, post } = await fixture();
  const one = lease('one-task'), two = lease('two-task'), parent = lease('parent');
  const reached = barrier(), resume = barrier();
  state.hook.mockImplementation(async ({ event, input }) => {
    if (event === 'before_node_tool' && input.title === 'first') { reached.release(); await resume.promise; }
    return { ok: true };
  });
  const first = post(one.token, 'progress', { title: 'first', parentTaskId: 'elsewhere', taskId: 'two-task' });
  await reached.promise;
  expect(await post(two.token, 'progress', { childTaskId: 'two-task', title: 'second' }))
    .toMatchObject({ status: 200, response: { run: { runId: 'two' } } });
  resume.release();
  expect(await first).toMatchObject({ status: 200, response: { run: { runId: 'one' } } });
  expect((await post(one.token, 'progress', { childTaskId: 'two-task', title: 'unauthorized' })).status).toBe(404);
  expect((await post(parent.token, 'progress', { childTaskId: 'two-task', runId: 'one', title: 'conflicting' })).status).toBe(404);
  expect(registry.getSubagentRun('one')?.progressEvents?.map(e => e.title)).toEqual(['first']);
  expect(registry.getSubagentRun('two')?.progressEvents?.map(e => e.title)).toEqual(['second']);
});

it('checks single and multiple run selectors independently before reading or receiving results', async () => {
  const { registry, lease, post } = await fixture();
  const parent = lease('parent');
  for (const id of ['one', 'two', 'other']) registry.patchSubagentRun(id, { status: 'done', finalReport: id + ' result',
    resultDelivery: { state: 'ready', updatedAt: new Date().toISOString() } });
  for (const ids of [{ runId: 'other', runIds: ['one'] }, { runId: 'one', runIds: ['two', 'other'] }]) {
    expect(await post(parent.token, 'wait-many', ids)).toEqual({ status: 404, response: { error: 'subagent_not_found_in_current_task' } });
  }
  expect(registry.getSubagentRun('one')?.resultDelivery?.state).toBe('ready');
  expect(await post(parent.token, 'wait-many', { runId: 'one', runIds: ['two', 'one'] }))
    .toMatchObject({ status: 200, response: { completed: true, runs: [{ finalReport: 'two result' }, { finalReport: 'one result' }] } });
  expect(registry.getSubagentRun('one')?.resultDelivery?.state).toBe('received');
  expect(registry.getSubagentRun('other')?.resultDelivery?.state).toBe('ready');
});

it.each(['wait', 'wait-many'])('cancels a running %s immediately when the task lease is revoked', async route => {
  const { registry, lease, post } = await fixture();
  const owner = lease('parent');
  const readStarted = barrier();
  state.lookup.mockImplementationOnce(() => { readStarted.release(); });
  const waiting = post(owner.token, route, { runId: 'one', runIds: ['one', 'two'], timeoutMs: 120_000, pollIntervalMs: 5_000 });
  await readStarted.promise;
  registry.patchSubagentRun('one', { resultDelivery: { state: 'ready', updatedAt: new Date().toISOString() } });
  owner.revoke();
  expect(await waiting).toEqual({ status: 403, response: { error: 'subagent_task_context_required' } });
  expect(registry.getSubagentRun('one')?.resultDelivery?.state).toBe('ready');
  expect((await post(owner.token, 'list', {})).status).toBe(403);
}, 8_000);

it.each(['get', 'list', 'wait', 'wait-many'])('withholds %s results and acknowledgements when revoked during its final hook', async route => {
  const { registry, lease, post } = await fixture();
  const owner = lease('parent');
  registry.patchSubagentRun('one', { status: 'done', finalReport: 'Private fixture report', resultDelivery: {
    state: 'ready', updatedAt: new Date().toISOString(),
  } });
  state.hook.mockImplementation(async ({ event }) => {
    if (event === 'after_node_tool') owner.revoke();
    return { ok: true };
  });
  expect(await post(owner.token, route, { runId: 'one', runIds: ['one'] }))
    .toEqual({ status: 403, response: { error: 'subagent_task_context_required' } });
  expect(registry.getSubagentRun('one')?.resultDelivery?.state).toBe('ready');
});

it.each(['/workboard/action', '/workboard/show', '/plugins/tools/execute'])('binds nested caller identity before and after hooks at %s', async route => {
  const { lease, post } = await fixture();
  const owner = lease('parent');
  const identity = { taskId: 'parent', parentTaskId: 'parent', agentId: 'owner', parentAgentId: 'owner' };
  const claimed = { taskId: 'elsewhere', parentTaskId: 'elsewhere', agentId: 'other', parentAgentId: 'other' };
  const key = route.startsWith('/workboard') ? 'input' : 'arguments';
  const nested = { task: 'Fixture', targetAgentId: 'writer', itemId: 'item', ...claimed };
  state.hook.mockImplementation(async ({ event, input }) => {
    if (event === 'before_node_tool') {
      expect(input).toMatchObject({ ...identity, [key]: identity });
      return { ok: true, inputPatch: { ...claimed, [key]: nested } };
    }
    return { ok: true };
  });
  const body = { action: 'show', name: 'delegate', [key]: nested, ...claimed };
  expect((await post(owner.token, route, body)).status).toBe(200);
  if (key === 'input') expect(state.board).toHaveBeenCalledExactlyOnceWith('show', { ...nested, ...identity });
  else expect(state.spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ task: 'Fixture' }), {
    parentTaskId: 'parent', parentAgentId: 'owner',
  });
  owner.revoke();
  expect(await post(owner.token, route, body)).toEqual({ status: 403, response: { error: 'task_context_required' } });
  expect(state.board.mock.calls.length + state.spawn.mock.calls.length).toBe(1);
});

it('blocks work after cancellation during the before hook', async () => {
  const { lease, post, registry } = await fixture();
  const child = lease('one-task');
  state.hook.mockImplementation(async () => { child.revoke(); return { ok: true }; });
  expect((await post(child.token, 'progress', { title: 'cancelled write' })).status).toBe(403);
  expect(registry.getSubagentRun('one')?.progressEvents).toBeUndefined();
});
