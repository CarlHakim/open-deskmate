import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  bindings: [] as { id: string; agentId: string; match: Record<string, unknown> }[],
  storage: new Map<string, unknown>(),
  resolve: vi.fn(),
  respond: vi.fn(),
}));
vi.mock('electron-store', () => ({
  default: class {
    constructor({ defaults }: { defaults: Record<string, unknown> }) {
      for (const [k, v] of Object.entries(defaults)) if (!state.storage.has(k)) state.storage.set(k, v);
    }
    get(k: string) {
      return state.storage.get(k);
    }
    set(k: string, v: unknown) {
      state.storage.set(k, v);
    }
  },
}));
vi.mock('@main/store/agents', () => ({
  getDefaultAgentId: () => 'owner',
  listAgents: () => ['owner', 'account', 'selected', 'peer', 'guild', 'wildcard'].map((id) => ({ id })),
  normalizeAgentIdForStore: (id?: string) => id ?? 'owner',
}));
vi.mock('@main/store/gatewayBindings', () => ({ listGatewayBindings: () => state.bindings }));
vi.mock('@main/runtime/agent-engine', () => ({
  hasActiveAgentEngineTask: () => true,
  sendAgentEngineTaskResponse: state.respond,
}));
vi.mock('@main/permission-api', () => ({
  isFilePermissionRequest: (id: string) => id.startsWith('file'),
  resolvePermission: state.resolve,
  applyAllowAllForFileRequest: vi.fn(),
}));

beforeEach(() => {
  state.storage.clear();
  state.bindings = [];
  state.resolve.mockReset().mockReturnValue(true);
  state.respond.mockReset();
  vi.resetModules();
});
afterEach(() => {
  vi.useRealTimers();
});

const channel = 'discord',
  sender = 'sender',
  account = 'work',
  instance = 'office';
const route = {
  channel,
  accountId: account,
  connectorInstanceId: instance,
  peer: { kind: 'dm' as const, id: sender },
};
describe('messaging routes and intake', () => {
  it('prefers the most specific satisfied binding over instance assignment and uses the default agent otherwise', async () => {
    const { resolveGatewayRoute: resolve } = await import('@main/services/gateway-routing');
    expect(resolve(route).agentId).toBe('owner');
    const config = { ...route, connectorAgentId: 'selected' };
    expect(resolve(config).agentId).toBe('selected');
    state.bindings = [
      { id: 'ext:discord', agentId: 'wildcard', match: { channel, accountId: '*' } },
      { id: 'one', agentId: 'account', match: { channel, accountId: account } },
      { id: 'two', agentId: 'guild', match: { channel, accountId: '*', guildId: 'guild' } },
      {
        id: 'three',
        agentId: 'peer',
        match: { channel, accountId: account, guildId: 'guild', peer: route.peer },
      },
    ];
    expect(resolve(config).agentId).toBe('account');
    expect(resolve({ ...config, guildId: 'guild' }).agentId).toBe('peer');
    expect(resolve({ ...config, guildId: 'guild', peer: null }).agentId).toBe('guild');
    expect(resolve({ ...config, accountId: 'other' }).agentId).toBe('selected');
    expect(resolve({ ...config, agentIdOverride: 'owner' }).agentId).toBe('owner');
  });
  it('isolates case-sensitive peer IDs, account, channel, instance and thread', async () => {
    const { resolveGatewayRoute: resolve } = await import('@main/services/gateway-routing');
    const keys = [
      route,
      { ...route, accountId: 'Work' },
      { ...route, channel: 'telegram' },
      { ...route, connectorInstanceId: 'home' },
      { ...route, threadId: 'hello' },
      { ...route, credentialScope: 'first-bot' },
      { ...route, credentialScope: 'second-bot' },
      { ...route, peer: { ...route.peer, id: 'Sender' } },
    ].map((r) => resolve(r).sessionKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(resolve(route).sessionKey).toBe(keys[0]);
  });
});

function recipient() {
  return {
    session: 'unique',
    sender,
    trustedDm: true,
    current: () => true,
    reply: vi.fn(async (_text: string) => {}),
  };
}
function event(messageId: string) {
  return {
    ...recipient(),
    runtimeKey: instance,
    connector: channel,
    account,
    peer: sender,
    messageId,
    text: 'prompt contents',
    onError: vi.fn(),
    run: vi.fn(async (_id: string) => {}),
  };
}
function pending() {
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { wait, finish };
}

it('queues same-session messages, leaves other lanes free, and resumes only from a safe cursor', async () => {
  const {
    receiveMessagingEvent: receive,
    lastMessagingCursor: read,
    saveMessagingCursor: save,
  } = await import('@main/services/messaging-inbound');
  const first = event('a'),
    second = event('b'),
    other = { ...event('c'), session: 'another' };
  const gate = pending();
  first.run.mockReturnValueOnce(gate.wait);
  expect(receive(first)).toBe('accepted');
  expect(receive(first)).toBe('duplicate');
  receive(second);
  receive(other);
  save(instance, account, 'user', 'cursor');
  expect(read(instance, account, 'user')).toBeUndefined();
  expect(other.run).toHaveBeenCalledOnce();
  expect(second.run).not.toHaveBeenCalled();
  gate.finish();
  await vi.waitFor(() => expect(second.run).toHaveBeenCalledOnce());
  expect(read(instance, account, 'user')).toBe('cursor');
  expect(JSON.stringify([...state.storage])).not.toContain('prompt contents');
  vi.resetModules();
  const next = await import('@main/services/messaging-inbound');
  expect(next.lastMessagingCursor(instance, account, 'user')).toBe('cursor');
  expect(next.lastMessagingCursor(instance, 'another', 'user')).toBeUndefined();
  expect(next.receiveMessagingEvent(second)).toBe('duplicate');
  expect(next.receiveMessagingEvent({ ...second, account: 'other' })).toBe('accepted');
});

it('bounds queues and rechecks authorization before starting a delayed request', async () => {
  const { receiveMessagingEvent: receive } = await import('@main/services/messaging-inbound');
  const gate = pending(),
    first = event('a');
  first.run.mockReturnValueOnce(gate.wait);
  receive(first);
  let live = true;
  const next = { ...event('b'), current: () => live };
  receive(next);
  for (let i = 0; i < 31; i++) expect(receive(event(String(i)))).toBe('accepted');
  expect(receive(event('full'))).toBe('busy');
  live = false;
  gate.finish();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(next.run).not.toHaveBeenCalled();
});

it('applies a single DM decision during a running task, with no cross-session, cross-sender or stale decisions', async () => {
  const { receiveMessagingEvent: receive } = await import('@main/services/messaging-inbound');
  const { enqueueWebPermissionRequest: enqueue, resolveWebPermissionResponse: resolve } = await import(
    '@main/services/webhook-permissions'
  );
  const gate = pending(),
    message = event('origin');
  message.run.mockImplementation(async (taskId) => {
    enqueue({
      id: 'file-id',
      taskId,
      type: 'file',
      filePath: 'example.md',
      fileOperation: 'modify',
      contentPreview: 'never expose preview',
    });
    await gate.wait;
  });
  receive(message);
  const challenge = message.reply.mock.calls[0][0];
  expect(challenge).not.toContain('never expose');
  const command = challenge.match(/\/approve [a-f0-9]+/)![0];
  expect(await resolve({ requestId: 'file-id', taskId: 'unrelated', decision: 'allow' })).toMatchObject({
    ok: false,
  });
  receive({ ...event('other'), text: command, session: 'other' });
  receive({ ...event('outsider'), text: command, sender: 'other' });
  receive({ ...event('public'), text: command, trustedDm: false });
  expect(state.resolve).not.toHaveBeenCalled();
  receive({ ...event('reply'), text: command });
  receive({ ...event('replay'), text: command });
  expect(state.resolve).toHaveBeenCalledExactlyOnceWith('file-id', true);
  gate.finish();
});

it('sends safe desktop fallback notices and binds numbered questions to an active task', async () => {
  const {
    publishMessagingRequest: publish,
    registerMessagingRecipient: register,
    applyMessagingDecision: apply,
  } = await import('@main/services/messaging-permissions');
  const context = recipient(),
    decide = vi.fn(async () => ({ ok: true }));
  const request = {
    taskId: 'test',
    id: 'question',
    type: 'question' as const,
    question: 'Choose?',
    options: [{ label: 'First' }, { label: 'Second' }],
  };
  const end = register(request.taskId, { ...context, trustedDm: false });
  await publish(request);
  expect(context.reply.mock.calls[0][0]).not.toContain('Choose');
  end();
  const close = register(request.taskId, context);
  await publish(request);
  const command = context.reply.mock.calls[1][0].match(/\/answer [a-f0-9]+/)![0];
  await apply(command + ' 3', context, decide);
  expect(decide).not.toHaveBeenCalled();
  await apply(command + ' 2', context, decide);
  expect(decide).toHaveBeenCalledExactlyOnceWith({
    requestId: 'question',
    taskId: 'test',
    decision: 'allow',
    selectedOptions: ['Second'],
  });
  close();
});

it('expires remote approval grants and drops stale requests after desktop decisions', async () => {
  vi.useFakeTimers();
  const {
    enqueueWebPermissionRequest: enqueue,
    forgetWebPermissionRequest: forget,
    resolveWebPermissionResponse: decide,
  } = await import('@main/services/webhook-permissions');
  const { registerMessagingRecipient: register, applyMessagingDecision: apply } = await import(
    '@main/services/messaging-permissions'
  );
  const context = recipient();
  const close = register('task', context);
  enqueue({ id: 'file', taskId: 'task', type: 'file', filePath: 'a.md', fileOperation: 'read' });
  const command = context.reply.mock.calls[0][0].match(/\/approve [a-f0-9]+/)![0];
  vi.advanceTimersByTime(310000);
  await apply(command, context, decide);
  enqueue({ id: 'file2', taskId: 'task', type: 'file', filePath: 'a.md', fileOperation: 'read' });
  const second = context.reply.mock.calls[2][0].match(/\/approve [a-f0-9]+/)![0];
  forget('file2', 'task');
  await apply(second, context, decide);
  expect(state.resolve).not.toHaveBeenCalled();
  close();
});
