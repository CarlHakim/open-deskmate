import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sendDiscordOutboundMessage, startDiscordConnector } from '@main/services/discord-connector';

const mock = vi.hoisted(() => ({
  client: {} as object,
  message: vi.fn(),
  receive: vi.fn(),
  read: vi.fn(),
  consume: vi.fn(),
  start: vi.fn(),
  fetch: vi.fn(),
  config: { id: 'discord', instanceId: 'work', enabled: true, updatedAt: 'version' },
}));
vi.mock('discord.js', () => ({
  Client: class {
    user = { id: 'bot' };
    constructor() {
      mock.client = this;
    }
    on(name: string, handler: () => void) {
      if (name === 'messageCreate') mock.message.mockImplementation(handler);
      if (name === 'ready') handler();
    }
    async login() {}
    async destroy() {}
  },
  ChannelType: { DM: 1 },
  GatewayIntentBits: {},
  Partials: {},
}));
vi.mock('@main/store/discordConfig', () => ({}));
vi.mock('@main/store/secureStorage', () => ({}));
vi.mock('@main/store/gatewayConfig', () => ({
  getGatewayConfig: () => ({ recordConnectorDiscovery: false }),
}));
vi.mock('@main/store/gatewayConnectorDiscovery', () => ({}));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({
  getGatewayConnectorExtensionConfig: () => mock.config,
}));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySession: () => undefined }));
vi.mock('@main/store/taskHistory', () => ({ getTask: () => undefined }));
vi.mock('@main/runtime/agent-engine', () => ({ startAgentEngineTask: mock.start }));
vi.mock('@main/runtime/task-message-reasoning', () => ({}));
vi.mock('@main/services/gateway-routing', () => ({
  resolveGatewayRoute: () => ({ agentId: 'agent', sessionKey: 'conversation' }),
}));
vi.mock('@main/services/messaging-attachment', () => ({}));
vi.mock('@main/services/messaging-inbound', () => ({ receiveMessagingEvent: mock.receive }));
vi.mock('@main/services/messaging-reply-context', () => ({ readMessagingReply: mock.read }));
vi.mock('@main/services/connector-delivery', () => ({
  createConnectorDelivery: ({ text }: { text: string }) => ({
    chunks: text.split('\n'),
    silenced: text === 'silent',
    record: { id: 'delivery' },
  }),
  sendConnectorDeliveryChunks: async (
    _id: string,
    chunks: string[],
    send: (text: string, index: number) => Promise<void>,
  ) => {
    for (const [index, chunk] of chunks.entries()) await send(chunk, index);
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mock.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function admit(dm: boolean) {
  const status = await startDiscordConnector({
    runtimeKey: 'discord::work',
    token: 'work-token',
    config: {
      enabled: true,
      allowDms: true,
      dmAllowlist: ['sender'],
      channelAllowlist: ['parent'],
      guildAllowlist: [],
      requireMention: true,
    },
  });
  expect(status.running).toBe(true);
  mock.read.mockReturnValue({ context: { text: 'first question' }, consume: mock.consume });
  mock.message({
    client: mock.client,
    id: 'event',
    author: { id: 'sender', username: 'name' },
    guild: dm ? undefined : { name: 'workspace' },
    channelId: dm ? 'private-channel' : 'thread',
    channel: { type: dm ? 1 : 2, parentId: 'parent', isThread: () => !dm, send: vi.fn() },
    reply: vi.fn(),
    content: '!desk yes',
    createdTimestamp: 1711111111000,
    reference: dm ? null : { messageId: 'quoted' },
    attachments: { first: () => undefined, map: () => [] },
  });
  expect(mock.read).toHaveBeenCalledWith({
    config: mock.config,
    token: 'work-token',
    targetId: dm ? 'sender' : 'thread',
    targetKind: dm ? 'dm' : 'channel',
    threadId: dm ? undefined : 'thread',
    replyToId: dm ? undefined : 'quoted',
    senderId: 'sender',
    receivedAt: 1711111111000,
  });
  expect(mock.consume).not.toHaveBeenCalled();
  return mock.receive.mock.calls[0][0].run as (id: string) => Promise<void>;
}

it.each([true, false])(
  'matches Discord context at arrival and hands it off only via dispatch options (DM=%s)',
  async (dm) => {
    const run = await admit(dm);
    mock.read.mockReturnValue({ context: { text: 'second question' }, consume: vi.fn() });
    mock.start.mockResolvedValue({ completion: Promise.resolve({ status: 'success' }) });
    await run('task');
    expect(mock.read).toHaveBeenCalledTimes(1);
    expect(mock.start.mock.calls[0][1].messagingReply).toEqual({ text: 'first question' });
    expect(JSON.stringify(mock.start.mock.calls[0][0])).not.toContain('first question');
    expect(mock.consume).toHaveBeenCalledTimes(1);
  },
);

it('retains the pending question when Discord cannot start the agent', async () => {
  const run = await admit(true);
  mock.start.mockRejectedValue(Error('start failed'));
  await expect(run('task')).rejects.toThrow('start failed');
  expect(mock.consume).not.toHaveBeenCalled();
});

it('reports accepted Discord text chunks with their own receipts, excluding suppressed or failed chunks', async () => {
  const onSent = vi.fn();
  const send = (text: string) =>
    sendDiscordOutboundMessage({ targetId: 'thread', token: 'work-token', text, onSent });
  await send('silent');
  expect(mock.fetch).not.toHaveBeenCalled();
  let count = 0;
  mock.fetch.mockImplementation(async (url: string) => {
    if (url.endsWith('/typing')) return new Response(null, { status: 204 });
    count++;
    if (count === 1)
      return Response.json({ id: 'message-1', channel_id: 'thread', content: 'first as delivered' });
    return Response.json(count === 3 ? {} : { id: 'message-' + count });
  });
  await expect(send('first\nsecond\nthird')).rejects.toThrow('acknowledgment unavailable');
  expect(onSent.mock.calls).toEqual([
    ['message-1', 'first as delivered'],
    ['message-2', 'second'],
  ]);
});

it('does not associate a receipt for another channel with the intended conversation', async () => {
  const onSent = vi.fn();
  mock.fetch.mockImplementation(async () => Response.json({ id: 'message', channel_id: 'other' }));
  await expect(
    sendDiscordOutboundMessage({ targetId: 'thread', token: 'work-token', text: 'one', onSent }),
  ).rejects.toThrow('different destination');
  expect(onSent).not.toHaveBeenCalled();
});
