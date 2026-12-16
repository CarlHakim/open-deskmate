import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';

const env = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  start: vi.fn(),
  fetch: vi.fn(),
  reply: vi.fn(),
  telegram: vi.fn(),
  discord: vi.fn(),
  client: {} as object,
  finished: new Set<string>(),
  receiveAttachments: 'true',
}));
vi.mock('electron-store', () => ({
  default: class {
    constructor({ defaults }: { defaults: Record<string, unknown> }) {
      for (const [k, v] of Object.entries(defaults)) if (!env.storage.has(k)) env.storage.set(k, v);
    }
    get(k: string) {
      return env.storage.get(k);
    }
    set(k: string, v: unknown) {
      env.storage.set(k, v);
    }
  },
}));
vi.mock('module', () => ({
  createRequire: () => () => ({
    Bot: class {
      token = '123:example';
      api = {
        getMe: async () => ({ id: 123, username: 'bot' }),
        getFile: async () => ({ file_path: 'documents/file_13.txt' }),
      };
      on(_event: unknown, callback: (value: unknown) => void) {
        env.telegram.mockImplementation(callback);
      }
      catch() {}
      async start() {}
      async stop() {}
    },
  }),
}));
vi.mock('discord.js', () => ({
  Client: class {
    user = { id: '123', username: 'bot' };
    constructor() {
      env.client = this;
    }
    on(event: string, callback: (value?: unknown) => void) {
      if (event === 'messageCreate') env.discord.mockImplementation(callback);
      if (event === 'ready') callback();
    }
    async login() {}
    async destroy() {}
  },
  ChannelType: { DM: 1 },
  GatewayIntentBits: {},
  Partials: {},
}));
vi.mock('@main/store/discordConfig', () => ({}));
vi.mock('@main/store/telegramConfig', () => ({}));
vi.mock('@main/store/secureStorage', () => ({}));
vi.mock('@main/store/agents', () => ({
  getDefaultAgentId: () => 'owner',
  listAgents: () => [{ id: 'owner' }, { id: 'agent' }],
  normalizeAgentIdForStore: (id?: string) => id ?? 'owner',
}));
vi.mock('@main/store/gatewayBindings', () => ({ listGatewayBindings: () => [] }));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySession: () => undefined }));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({
  getGatewayConnectorRuntimeKey: (id: string, instance: string) => id + '::' + instance,
  getGatewayConnectorExtensionConfig: () => ({
    enabled: true,
    metadata: { receive_attachments: env.receiveAttachments },
  }),
  resolveGatewayConnectorExtensionConfig: () => ({ enabled: true, instanceId: 'work' }),
}));
vi.mock('@main/store/taskHistory', () => ({
  getTask: (id: string) =>
    env.finished.has(id) ? { messages: [{ type: 'assistant', content: 'Done' }] } : undefined,
}));
vi.mock('@main/store/gatewayConfig', () => ({ getGatewayConfig: () => ({}) }));
vi.mock('@main/runtime/agent-engine', () => ({ startAgentEngineTask: env.start }));
vi.mock('@main/runtime/task-message-reasoning', () => ({ stripReasoningForExternalReply: (t: string) => t }));
vi.mock('@main/services/typing-indicator', () => ({ startTypingIndicator: () => () => {} }));
vi.mock('@main/services/connector-delivery', () => ({
  createConnectorDelivery: ({ text }: { text: string }) => ({ chunks: [text], record: { id: 'out' } }),
  sendConnectorDeliveryChunks: async (_: string, chunks: string[], send: (text: string) => Promise<void>) =>
    send(chunks[0]),
  formatTelegramConnectorMarkdown: (text: string) => ({ text }),
  updateConnectorDeliveryMetadata: () => {},
  filterConnectorDeliveryText: (text: string) => ({ text }),
}));
vi.mock('@main/permission-api', () => ({}));
const config = {
  enabled: true,
  agentId: 'agent',
  dmPolicy: 'pairing' as const,
  allowDms: true,
  dmAllowlist: ['89'],
  channelAllowlist: [],
  guildAllowlist: [],
  groupAllowlist: [],
  requireMention: true,
};
beforeEach(() => {
  vi.resetModules();
  env.storage.clear();
  env.finished.clear();
  env.start.mockReset().mockImplementation(({ taskId }: { taskId: string }) => {
    env.finished.add(taskId);
    return { completion: Promise.resolve({ status: 'success' }) };
  });
  env.receiveAttachments = 'true';
  env.reply.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal(
    'fetch',
    env.fetch.mockReset().mockImplementation(async () => new Response('sample')),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function bot(id: 'telegram' | 'discord') {
  const options = { runtimeKey: id + '::work', config, token: '123:example' };
  if (id === 'telegram') {
    const { startTelegramConnector } = await import('@main/services/telegram-connector');
    expect((await startTelegramConnector(options)).running).toBe(true);
    return (user: string, eventId: string, caption = 'Summarize') =>
      env.telegram({
        from: { id: Number(user) },
        chat: { type: 'private', id: Number(user) },
        me: { username: 'bot', id: 123 },
        reply: env.reply,
        message: {
          message_id: eventId,
          caption,
          document: { file_id: 'file', file_name: 'report.txt', mime_type: 'text/plain', file_size: 6 },
        },
      });
  }
  const { startDiscordConnector } = await import('@main/services/discord-connector');
  expect((await startDiscordConnector(options)).running).toBe(true);
  return (user: string, eventId: string, caption = 'Summarize') => {
    const item = {
      url: 'https://cdn.discordapp.com/attachments/13/4/report.txt',
      name: 'report.txt',
      contentType: 'text/plain',
      size: 6,
    };
    env.discord({
      id: eventId,
      content: caption,
      author: { id: user, username: 'User' },
      client: env.client,
      channel: { type: 1, send: env.reply, isThread: () => false },
      attachments: { first: () => item, map: (fn: (value: typeof item) => unknown) => [item].map(fn) },
    });
  };
}

it.each(['telegram', 'discord'] as const)(
  'requires owner pairing for %s and cleans trusted files after a reply',
  async (id) => {
    const send = await bot(id);
    send('111', '1');
    send('111', '2', '/pair 1234');
    await vi.waitFor(() => expect(env.reply).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(env.reply.mock.calls[0])).toContain('owner');
    expect(env.start).not.toHaveBeenCalled();
    expect(env.fetch).not.toHaveBeenCalled();
    send('89', '3');
    await vi.waitFor(() => expect(env.reply).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(env.reply.mock.calls[1])).toContain('Done');
    const [config, options] = env.start.mock.calls[0];
    expect(config.agentId).toBe('agent');
    expect(options).toMatchObject({
      source: 'gateway',
      route: { channel: id, connectorInstanceId: 'work', peerKind: 'dm', peerId: '89' },
    });
    expect(env.fetch).toHaveBeenCalledTimes(1);
    expect(config.attachedFiles).toHaveLength(1);
    await vi.waitFor(async () =>
      expect(readFile(config.attachedFiles[0])).rejects.toMatchObject({ code: 'ENOENT' }),
    );
    env.receiveAttachments = 'false';
    send('89', '4');
    await vi.waitFor(() => expect(env.start).toHaveBeenCalledTimes(2));
    expect(env.fetch).toHaveBeenCalledTimes(1);
    expect(env.start.mock.calls[1][0].attachedFiles).toBeUndefined();
    expect(env.start.mock.calls[1][0].prompt).toContain('metadata only');
  },
);

it('preserves case-sensitive provider IDs in discovered contacts', async () => {
  const discovery = await import('@main/store/gatewayConnectorDiscovery');
  discovery.recordGatewayConnectorObservation({
    connectorId: 'slack',
    instanceId: 'work',
    userId: 'U45A',
    channelId: 'C5',
    accountId: 'A',
  });
  discovery.recordGatewayConnectorObservation({ connectorId: 'slack', instanceId: 'work', userId: 'u45a' });
  const data = discovery.getGatewayConnectorDiscovery('slack', 'work');
  expect(data.userIds.map((item) => item.id).sort()).toEqual(['U45A', 'u45a']);
  expect(data.channelIds[0].id).toBe('C5');
  expect(data.accountIds[0].id).toBe('A');
});

it('keeps ordinary Telegram replies in the same conversation and separates actual forum topics', async () => {
  await bot('telegram');
  function receive(id: number, thread?: number, topic = false) {
    env.telegram({
      from: { id: 89 },
      chat: { type: 'private', id: 89 },
      me: { username: 'bot', id: 123 },
      reply: env.reply,
      message: {
        message_id: id,
        text: 'Hello ' + id,
        message_thread_id: thread,
        is_topic_message: topic || undefined,
      },
    });
  }
  receive(1201);
  await vi.waitFor(() => expect(env.reply).toHaveBeenCalledTimes(1));
  receive(1202, 1201);
  await vi.waitFor(() => expect(env.reply).toHaveBeenCalledTimes(2));
  receive(1203, 45, true);
  await vi.waitFor(() => expect(env.reply).toHaveBeenCalledTimes(3));
  receive(1204, 45, true);
  await vi.waitFor(() => expect(env.reply).toHaveBeenCalledTimes(4));
  const keys = env.start.mock.calls.map(([, options]) => options.sessionKey);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
  expect(keys[3]).toBe(keys[2]);
});
