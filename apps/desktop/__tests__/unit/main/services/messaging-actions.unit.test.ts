import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import {
  GATEWAY_CONNECTOR_EXTENSION_CATALOG,
  type GatewayConnectorExtensionConfig as Config,
  type GatewayConnectorExtensionId as Id,
} from '@accomplish/shared';
import { executeMessagingAction, type MessagingActionInput } from '@main/services/messaging-actions';
import { listMessagingActions, validateMessagingArgs } from '@main/services/messaging-catalog';
import { sendConnectorOutboundMessage } from '@main/services/connector-outbound';
import { getConnectorDelivery, listConnectorDeliveries } from '@main/store/connectorDeliveries';

const state = vi.hoisted(() => ({
  config: {} as Config,
  active: false,
  recordIds: true,
  transport: vi.fn(),
  fetch: vi.fn(),
  secret: vi.fn(),
  remember: vi.fn(),
}));
vi.mock('@main/services/messaging-reply-context', () => ({ rememberMessagingSend: state.remember }));
vi.mock('@main/store/gatewayConfig', () => ({
  getGatewayConfig: () => ({ recordConnectorDiscovery: state.recordIds }),
}));
vi.mock('electron-store', () => ({
  default: class {
    private data: Record<string, unknown> = {};
    get(k: string) {
      return this.data[k];
    }
    set(k: string, v: unknown) {
      this.data[k] = v;
    }
  },
}));
vi.mock('@main/services/gateway-connector-runtimes', () => ({
  discoverGatewayConnectorRuntimeTargets: async (id: Id, instance: string) => [
    { id: 'room', kind: 'channel', name: id + '-' + instance },
    { id: 'blocked', kind: 'channel', name: 'Forbidden' },
    { id: '123', kind: 'dm', name: 'Private' },
  ],
}));
vi.mock('@main/services/user-presence', () => ({ getUserPresenceState: () => ({ active: state.active }) }));
vi.mock('@main/services/connector-bridge-runtime', () => ({
  getConnectorBridgeRuntimeBaseUrl: () => 'http://127.0.0.1:9231',
}));
vi.mock('@main/store/gatewayConnectorDiscovery', () => ({
  getGatewayConnectorDiscovery: () => ({
    userIds: [{ id: 'secret-other-target' }, { id: '123' }],
    groupIds: [],
    channelIds: [{ id: 'room' }],
  }),
}));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({
  getGatewayConnectorRuntimeKey: (id: string, instance: string) => id + '::' + instance,
  getGatewayConnectorExtensionConfig: () => state.config,
  listGatewayConnectorExtensionConfigs: () => [state.config],
}));
vi.mock('@main/store/secureStorage', () => ({
  getGatewayConnectorSecret: state.secret,
  getTelegramToken: async () => 'default-telegram',
  getDiscordToken: async () => 'default-discord',
}));
vi.mock('@main/services/telegram-connector', () => ({ sendTelegramOutboundMessage: state.transport }));
vi.mock('@main/services/discord-connector', () => ({ sendDiscordOutboundMessage: state.transport }));
const config = (id: Id, more: Partial<Config> = {}): Config => ({
  id,
  instanceId: 'work',
  enabled: true,
  autoBindRouting: true,
  updatedAt: 'test',
  accountId: 'account',
  contacts: [{ name: 'Owner', id: '123', kind: 'dm' }],
  accessPolicyMode: 'allowlist',
  allowedUserIds: ['123', '456'],
  allowedChannelIds: ['room'],
  ...more,
});
function fixture(id: Id, more: Partial<Config> = {}) {
  state.config = config(id, more);
  return state.config;
}
function run(action: string, args: Record<string, unknown> = {}, extra: Partial<MessagingActionInput> = {}) {
  const c = state.config;
  const needs = listMessagingActions(c.id, c).find((x) => x.action === action)?.targetRequired;
  return executeMessagingAction({
    action,
    args,
    config: c,
    signal: new AbortController().signal,
    taskId: 'task',
    agentId: 'owner',
    ...(needs && { targetId: '123', targetKind: 'dm' }),
    ...extra,
  });
}
const messageId = '13';
const message = { messageId };
const reply = { ...message, text: 'response' };
const edit = { ...message, text: 'updated' };
const reaction = { ...message, emoji: 'wave' };
const forward = { ...message, sourceId: '456', sourceKind: 'dm' };
const file = { name: 'note.txt', mimeType: 'text/plain', base64: 'SGk=' };
const image = { name: 'cat.jpg', mimeType: 'image/jpeg', base64: 'SGk=' };
const voice = { name: 'question.ogg', mimeType: 'audio/ogg', base64: 'SGk=' };
const attachment = { ...message, attachmentId: 'file' };
const search = { query: 'alpha' };
const upload = (id = 'file') => ({ id });
const empty = () => new Response(null, { status: 204 });
const data = (value: unknown) => Response.json(value);
const msg = { id: '13', text: 'alpha', channel_id: '123', ts: '13', event_id: '13' };
const slack = (extra: Record<string, unknown> = {}) => ({ ok: true, ...extra });
const telegram = (result: unknown) => ({ ok: true, result });
const nc = (data: unknown) => ({ ocs: { meta: { status: 'ok' }, data } });
const accepted = { ok: true, peerId: '123', accountId: 'account' };
const media = () => new Response('Hi', { headers: { 'content-type': 'text/plain' } });
const receive = (...values: unknown[]) => {
  for (const value of values)
    state.fetch.mockResolvedValueOnce(value instanceof Response ? value : data(value));
};
const body = (index = 0) => JSON.parse(state.fetch.mock.calls[index][1].body);
const mediaResult = { size: 2, base64: 'SGk=' };
beforeEach(() => {
  state.active = false;
  state.recordIds = true;
  state.fetch.mockReset().mockRejectedValue(new Error('Unplanned network call'));
  state.secret.mockReset().mockResolvedValue('test-only-token');
  state.remember.mockReset();
  state.transport.mockReset().mockImplementation(async (args) => {
    const { sendConnectorDeliveryChunks } = await import('@main/services/connector-delivery');
    await sendConnectorDeliveryChunks(args.deliveryId, args.chunks, async () => undefined);
  });
  vi.stubGlobal('fetch', state.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe('Messaging permissions, privacy and delivery', () => {
  it('exposes local discovery and a bounded named catalog for every messaging service', async () => {
    expect(GATEWAY_CONNECTOR_EXTENSION_CATALOG).toHaveLength(17);
    for (const { id } of GATEWAY_CONNECTOR_EXTENSION_CATALOG) {
      const c = fixture(id);
      const specs = listMessagingActions(id, c);
      const names = specs.map((s) => s.action);
      expect(names).toEqual(
        expect.arrayContaining(['send', 'list_contacts', 'search_contacts', 'list_conversations']),
      );
      expect(new Set(names).size).toBe(names.length);
      expect(names).not.toContain('request');
      for (const spec of specs) {
        expect(spec.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
        expect(spec.description).toBeTruthy();
      }
      const result = await run('list_conversations');
      expect(result.data).toMatchObject({ contacts: [{ id: '123', name: 'Owner' }, { id: 'room' }] });
      if (id !== 'slack') {
        expect((await run('search_contacts', { query: 'owner' })).data).toEqual({
          contacts: [{ name: 'Owner', id: '123', kind: 'dm' }],
        });
        expect(JSON.stringify(await run('list_contacts'))).not.toContain('secret-other-target');
      }
    }
    expect(state.fetch).not.toHaveBeenCalled();
  });
  it('rejects invalid selectors, revoked configs, arbitrary paths and disallowed forwarding sources before dispatch', async () => {
    fixture('telegram');
    await expect(run('forward', { ...forward, sourceId: 'blocked' })).rejects.toThrow(/permitted/);
    await expect(run('send', { text: 'hello' }, { targetId: undefined })).rejects.toThrow(/permitted/);
    await expect(run('send', { text: 'hello' }, { targetId: 'other' })).rejects.toThrow(/permitted/);
    await expect(
      run('send', { text: 'hello' }, { config: { ...state.config, updatedAt: 'old' } }),
    ).rejects.toThrow(/changed/);
    await expect(run('send_file', { filePath: 'C:\\personal\\notes.txt' })).rejects.toThrow(/Authorize/);
    await expect(run('send_image', { ...image, filePath: 'surprise' })).rejects.toThrow(/exactly one/);
    await expect(
      run('send_file', { ...file, base64: Buffer.alloc(1024 * 1024 + 1).toString('base64') }),
    ).rejects.toThrow();
    await expect(run('send_file', { ...file, name: '../notes' })).rejects.toThrow();
    await expect(run('send', { text: 'x', targetId: 'hidden' })).rejects.toThrow(/arguments/);
    await expect(run('send', { text: 'x' }, { signal: AbortSignal.abort() })).rejects.toThrow();
    await expect(
      sendConnectorOutboundMessage({ connectorId: 'telegram', text: 'x', connectorInstanceId: 'missing' }),
    ).rejects.toThrow(/matching/);
    await expect(
      sendConnectorOutboundMessage({ connectorId: 'telegram', text: 'x', accountId: 'missing' }),
    ).rejects.toThrow(/matching/);
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.transport).not.toHaveBeenCalled();
  });
  it.each(['telegram', 'discord'] as const)(
    'uses the exact credential and final receipt for native %s',
    async (id) => {
      fixture(id);
      state.active = true;
      const sent = await run('send', { text: 'Heartbeat diagnostics requested by user' });
      expect(sent.deliveryStatus).toBe('sent');
      expect(getConnectorDelivery(sent.deliveryId!)).toMatchObject({
        status: 'sent',
        taskId: 'task',
        metadata: { agentId: 'owner' },
      });
      expect(state.transport).toHaveBeenCalledWith(
        expect.objectContaining({ token: 'test-only-token', targetId: '123', connectorInstanceId: 'work' }),
      );
      await expect(run('send', { text: 'alert' }, { proactive: true })).rejects.toThrow(/active/);
      state.config.notifications = 'always';
      const suppressed = await run('send', { text: 'Heartbeat stable' }, { proactive: true });
      expect(suppressed).toMatchObject({ deliveryStatus: 'silenced', chunkCount: 0 });
      state.config.notifications = 'off';
      await expect(run('send', { text: 'alert' }, { proactive: true })).rejects.toThrow(/off/);
      const filtered = await run('send', { text: 'Internal: never display private content' });
      expect(filtered).toMatchObject({ deliveryStatus: 'filtered', chunkCount: 0 });
      expect(getConnectorDelivery(filtered.deliveryId!)?.textPreview).toBe('');
      expect(state.transport).toHaveBeenCalledTimes(1);
      state.transport.mockResolvedValueOnce(undefined);
      await expect(run('send', { text: 'no receipt' })).rejects.toThrow(/verified/);
      state.secret.mockResolvedValue(null);
      await expect(run('send', { text: 'unconfigured' })).rejects.toThrow(/valid token/);
      state.config.instanceId = 'default';
      await run('send', { text: 'private' }, { incognito: true });
      expect(state.transport).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'default-' + id }));
      expect(JSON.stringify(listConnectorDeliveries(500))).not.toContain('private');
    },
  );
  it('fails closed on malformed acknowledgments and never replays uncertain mutations', async () => {
    fixture('slack');
    receive(
      { ok: false, error: 'channel_not_found' },
      slack(),
      new Response('bad response'),
      new Response('', { status: 503 }),
    );
    for (let i = 0; i < 5; i++) {
      await expect(run('send', { text: 'one message' })).rejects.toThrow();
      expect(state.fetch).toHaveBeenCalledTimes(i + 1);
    }
    receive(slack({ ts: '13' }));
    expect((await run('send', { text: 'OK' })).deliveryStatus).toBe('sent');
    expect(state.fetch.mock.calls[0][1].redirect).toBe('error');
  });
  it('checks provider attachment ownership, host, size and changes to access between requests', async () => {
    fixture('slack');
    receive(slack({ messages: [{ ...msg, files: [{ id: 'other' }] }] }));
    await expect(run('download_attachment', attachment)).rejects.toThrow(/belong/);
    receive(
      slack({
        messages: [{ ...msg, files: [{ id: 'file', url_private: 'https://files.slack.com.invalid/wrong' }] }],
      }),
    );
    await expect(run('download_attachment', attachment)).rejects.toThrow(/hosted/);
    receive(
      slack({ messages: [{ ...msg, files: [{ id: 'file', url_private: 'https://files.slack.com/file' }] }] }),
      new Response('data', { headers: { 'content-length': '1048577' } }),
    );
    await expect(run('download_attachment', attachment)).rejects.toThrow(/size limit/);
    state.fetch.mockImplementationOnce(async () => {
      state.config = { ...state.config, enabled: false };
      return data(slack({ file_id: 'file', upload_url: 'https://files.slack.com/upload' }));
    });
    await expect(run('send_file', file)).rejects.toThrow(/changed/);
    expect(state.fetch).toHaveBeenCalledTimes(5);
  });
});

type Case = [Id, string, Record<string, unknown>, string, string, unknown[]];
const discordMessage = '/channels/room/messages';
const teamChat = '/chats/room/messages';
const googleMessage = '/spaces/room/messages';
const matterPost = { id: '13', message: 'alpha', channel_id: 'room' };
const cloudMessage = {
  name: 'spaces/room/messages/13',
  text: 'alpha',
  thread: { name: 'spaces/room/threads/thread' },
};
const matrixType = { event_id: '13', room_id: 'room', content: { body: 'alpha' } };
describe('Conversation context for accepted messages', () => {
  const room = { targetId: 'room', targetKind: 'channel' } as const;
  it('records the actual reply, destination, delivery, topic and new ID using the send credential', async () => {
    const config = fixture('telegram');
    receive(telegram({ message_id: 22, is_topic_message: true, message_thread_id: 5, chat: { id: 123 } }));
    const result = await run('reply', reply);
    expect(state.remember).toHaveBeenCalledWith(
      expect.objectContaining({
        config,
        token: 'test-only-token',
        deliveryId: result.deliveryId,
        targetId: '123',
        targetKind: 'dm',
        messageId: '22',
        threadId: '5',
        text: reply.text,
        action: 'reply',
      }),
    );
    expect(state.secret).toHaveBeenCalledTimes(1);
  });
  it('keeps ordinary Telegram replies in the original conversation', async () => {
    fixture('telegram');
    receive(telegram({ message_id: 22, message_thread_id: 13 }));
    await run('reply', reply);
    expect(state.remember.mock.calls[0][0]).toMatchObject({ messageId: '22', threadId: undefined });
  });
  it.each([
    ['send_file', file, '[File: note.txt]'],
    ['send_image', image, '[Image: cat.jpg]'],
    ['send_voice', voice, '[Voice message: question.ogg]'],
    ['send_file', { ...file, name: '.env' }, '[File]'],
  ] as const)(
    'describes %s and its caption without retaining the attachment',
    async (action, args, label) => {
      fixture('telegram');
      receive(telegram({ message_id: 22 }));
      await run(action, { ...args, caption: 'for review test-only-token' });
      const [context] = state.remember.mock.calls[0];
      expect(context).toMatchObject({ messageId: '22', text: label + '\nfor review [hidden]' });
      expect(JSON.stringify(context)).not.toContain(file.base64);
    },
  );
  it.each([
    [{ text: 'Forwarded details test-only-token' }, 'Forwarded details [hidden]'],
    [{ caption: 'Forwarded image' }, 'Forwarded image'],
    [{}, '[Forwarded message]'],
  ] as const)('keeps Telegram forward content out of the action result and log', async (content, text) => {
    fixture('telegram');
    receive(telegram({ message_id: 22, ...content }));
    const result = await run('forward', forward);
    expect(state.remember.mock.calls[0][0]).toMatchObject({ targetId: '123', messageId: '22', text });
    expect(result.data).toEqual({ messageId: '22' });
    expect(JSON.stringify(getConnectorDelivery(result.deliveryId!))).not.toContain('Forwarded');
  });
  it('targets the original message on Matrix edits and redactions', async () => {
    fixture('matrix');
    receive({ event_id: 'replacement' }, { event_id: 'redaction' });
    await run('edit', edit, room);
    await run('delete', message, room);
    expect(state.remember.mock.calls[0][0]).toMatchObject({ action: 'edit', messageId, text: edit.text });
    expect(state.remember.mock.calls[1][0]).toMatchObject({ action: 'delete', messageId, text: '' });
  });
  it('links Slack and Mattermost replies to the root, including replies to a reply', async () => {
    fixture('slack');
    receive(slack({ ts: '33', message: { thread_ts: '11' } }), slack({ ts: '34' }));
    await run('reply', reply, room);
    await run('reply', reply, room);
    fixture('mattermost', { bridgeUrl: 'https://chat.example.test' });
    receive({ ...matterPost, root_id: '11' }, { ...matterPost, id: '35' });
    await run('reply', reply, room);
    expect(state.remember.mock.calls.map(([r]) => [r.messageId, r.threadId])).toEqual([
      ['33', '11'],
      ['34', '13'],
      ['35', '11'],
    ]);
  });
  it('links Google Chat sends and replies to the confirmed space thread', async () => {
    fixture('googlechat');
    receive(cloudMessage, cloudMessage, { ...cloudMessage, name: 'spaces/room/messages/14' });
    await run('send', { text: 'hello' }, room);
    await run('reply', reply, room);
    expect(state.remember.mock.calls.map(([r]) => [r.messageId, r.threadId])).toEqual([
      ['13', cloudMessage.thread.name],
      ['14', cloudMessage.thread.name],
    ]);
  });
  it('ignores mismatched receipts, reactions, reads and non-agent sends', async () => {
    fixture('telegram');
    receive(telegram({ message_id: 22, chat: { id: 456 } }), telegram(true), telegram({ message_id: 23 }));
    await expect(run('forward', forward)).rejects.toThrow(/receipt/);
    await run('react', reaction);
    await run('reply', reply, { agentId: undefined });
    fixture('matrix');
    receive(matrixType, {});
    await run('get_message', message, room);
    await run('mark_read', message, room);
    expect(state.remember).not.toHaveBeenCalled();
  });
  it('invalidates pending context without recording private text for incognito sends', async () => {
    fixture('telegram');
    receive(telegram({ message_id: 22 }));
    await run('reply', reply, { incognito: true });
    expect(state.remember.mock.calls[0][0]).toMatchObject({ incognito: true, text: '' });
  });
  it('does not retry or report a failed send if caching fails after acceptance', async () => {
    fixture('telegram');
    receive(telegram({ message_id: 22 }));
    state.remember.mockImplementationOnce(() => {
      throw Error('unavailable cache');
    });
    expect((await run('reply', reply)).deliveryStatus).toBe('sent');
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.remember).toHaveBeenCalledTimes(1);
  });
});
const cases: Case[] = [
  ['telegram', 'reply', reply, 'POST', '/sendMessage', [telegram({ message_id: 22 })]],
  ['telegram', 'edit', edit, 'POST', '/editMessageText', [telegram({ message_id: 13 })]],
  ['telegram', 'react', reaction, 'POST', '/setMessageReaction', [telegram(true)]],
  ['telegram', 'delete', message, 'POST', '/deleteMessage', [telegram(true)]],
  ['telegram', 'forward', forward, 'POST', '/forwardMessage', [telegram({ message_id: 22 })]],
  ['telegram', 'send_file', file, 'POST', '/sendDocument', [telegram({ message_id: 22 })]],
  ['telegram', 'send_image', image, 'POST', '/sendPhoto', [telegram({ message_id: 22 })]],
  ['telegram', 'send_voice', voice, 'POST', '/sendVoice', [telegram({ message_id: 22 })]],
  [
    'slack',
    'list_channels',
    {},
    'GET',
    '/conversations.list',
    [
      slack({
        channels: [
          { id: 'room', name: 'room' },
          { id: 'unlisted', name: 'Forbidden' },
        ],
      }),
    ],
  ],
  ['slack', 'list_contacts', {}, 'GET', '/users.list', [slack({ members: [{ id: '123', name: 'Owner' }] })]],
  [
    'slack',
    'search_contacts',
    { query: 'owner' },
    'GET',
    '/users.list',
    [slack({ members: [{ id: '123', name: 'Owner' }] })],
  ],
  ['slack', 'get_history', {}, 'GET', '/conversations.history', [slack({ messages: [msg] })]],
  ['slack', 'search_messages', search, 'GET', '/conversations.history', [slack({ messages: [msg] })]],
  ['slack', 'get_thread', message, 'GET', '/conversations.replies', [slack({ messages: [msg] })]],
  [
    'slack',
    'get_unread',
    {},
    'GET',
    '/conversations.history',
    [slack({ channel: { last_read: '12' } }), slack({ messages: [msg] })],
  ],
  ['slack', 'get_message', message, 'GET', '/conversations.history', [slack({ messages: [msg] })]],
  ['slack', 'reply', reply, 'POST', '/chat.postMessage', [slack({ ts: '14' })]],
  ['slack', 'edit', edit, 'POST', '/chat.update', [slack({ ts: '13' })]],
  ['slack', 'delete', message, 'POST', '/chat.delete', [slack({ ts: '13' })]],
  ['slack', 'react', reaction, 'POST', '/reactions.add', [slack()]],
  ['slack', 'mark_read', message, 'POST', '/conversations.mark', [slack()]],
  [
    'slack',
    'download_attachment',
    attachment,
    'GET',
    '/file',
    [
      slack({ messages: [{ ...msg, files: [{ id: 'file', url_private: 'https://files.slack.com/file' }] }] }),
      media(),
    ],
  ],
  ...(['send_file', 'send_image'] as const).map(
    (key): Case => [
      'slack',
      key,
      key === 'send_file' ? file : image,
      'POST',
      '/files.completeUploadExternal',
      [
        slack({ file_id: 'file', upload_url: 'https://files.slack.com/upload' }),
        new Response('OK'),
        slack({ files: [{ id: 'file' }] }),
      ],
    ],
  ),
  ['discord', 'get_history', {}, 'GET', discordMessage, [[msg]]],
  ['discord', 'search_messages', search, 'GET', discordMessage, [[msg]]],
  ['discord', 'get_message', message, 'GET', discordMessage + '/13', [msg]],
  ['discord', 'reply', reply, 'POST', discordMessage, [msg]],
  ['discord', 'edit', edit, 'PATCH', discordMessage + '/13', [msg]],
  ['discord', 'delete', message, 'DELETE', discordMessage + '/13', [empty()]],
  ['discord', 'react', reaction, 'PUT', discordMessage + '/13/reactions/wave/@me', [empty()]],
  ['discord', 'forward', forward, 'POST', discordMessage, [{ id: 'sender' }, msg]],
  [
    'discord',
    'download_attachment',
    attachment,
    'GET',
    '/attachments/note',
    [{ ...msg, attachments: [{ id: 'file', url: 'https://cdn.discordapp.com/attachments/note' }] }, media()],
  ],
  ['discord', 'send_file', file, 'POST', discordMessage, [msg]],
  ['discord', 'send_image', image, 'POST', discordMessage, [msg]],
  ['msteams', 'list_channels', {}, 'GET', '/me/chats', [{ value: [{ id: 'room' }] }]],
  ['msteams', 'send', { text: 'hello' }, 'POST', teamChat, [msg]],
  ['msteams', 'get_history', {}, 'GET', teamChat, [{ value: [msg] }]],
  ['msteams', 'search_messages', search, 'GET', teamChat, [{ value: [msg] }]],
  ['msteams', 'get_message', message, 'GET', teamChat + '/13', [msg]],
  [
    'msteams',
    'get_unread',
    {},
    'GET',
    teamChat,
    [{ viewpoint: { lastMessageReadDateTime: new Date().toISOString() } }, { value: [msg] }],
  ],
  ['msteams', 'react', reaction, 'POST', teamChat + '/13/setReaction', [empty()]],
  ['msteams', 'edit', edit, 'PATCH', teamChat + '/13', [empty()]],
  ['msteams', 'delete', message, 'POST', '/me' + teamChat + '/13/softDelete', [empty()]],
  ['googlechat', 'list_channels', {}, 'GET', '/spaces', [{ spaces: [{ name: 'spaces/room' }] }]],
  ['googlechat', 'send', { text: 'hello' }, 'POST', googleMessage, [cloudMessage]],
  ['googlechat', 'get_history', {}, 'GET', googleMessage, [{ messages: [cloudMessage] }]],
  ['googlechat', 'search_messages', search, 'GET', googleMessage, [{ messages: [cloudMessage] }]],
  ['googlechat', 'get_message', message, 'GET', googleMessage + '/13', [cloudMessage]],
  ['googlechat', 'get_thread', message, 'GET', googleMessage, [cloudMessage, { messages: [cloudMessage] }]],
  [
    'googlechat',
    'get_unread',
    {},
    'GET',
    googleMessage,
    [{ lastReadTime: new Date().toISOString() }, { messages: [cloudMessage] }],
  ],
  ['googlechat', 'reply', reply, 'POST', googleMessage, [cloudMessage, cloudMessage]],
  [
    'googlechat',
    'react',
    reaction,
    'POST',
    googleMessage + '/13/reactions',
    [{ name: 'spaces/room/messages/13/reactions/1' }],
  ],
  ['googlechat', 'edit', edit, 'PATCH', googleMessage + '/13', [cloudMessage]],
  ['googlechat', 'delete', message, 'DELETE', googleMessage + '/13', [{}]],

  ['matrix', 'list_channels', {}, 'GET', '/joined_rooms', [{ joined_rooms: ['room'] }]],
  ['matrix', 'send', { text: 'hello' }, 'PUT', '/rooms/room/send/m.room.message/', [matrixType]],
  ['matrix', 'get_history', {}, 'GET', '/rooms/room/messages', [{ chunk: [matrixType] }]],
  ['matrix', 'search_messages', search, 'GET', '/rooms/room/messages', [{ chunk: [matrixType] }]],
  ['matrix', 'get_message', message, 'GET', '/rooms/room/event/13', [matrixType]],
  ['matrix', 'get_thread', message, 'GET', '/relations/13/m.thread', [{ chunk: [matrixType] }]],
  ['matrix', 'reply', reply, 'PUT', '/rooms/room/send/m.room.message/', [matrixType]],
  ['matrix', 'edit', edit, 'PUT', '/rooms/room/send/m.room.message/', [matrixType]],
  ['matrix', 'react', reaction, 'PUT', '/rooms/room/send/m.reaction/', [matrixType]],
  ['matrix', 'delete', message, 'PUT', '/rooms/room/redact/13/', [matrixType]],
  ['matrix', 'mark_read', message, 'POST', '/rooms/room/receipt/m.read/13', [{}]],
  [
    'matrix',
    'download_attachment',
    { messageId: '13', attachmentId: '13' },
    'GET',
    '/download/matrix.test/note',
    [{ ...matrixType, content: { body: 'note.txt', url: 'mxc://matrix.test/note' } }, media()],
  ],
  [
    'matrix',
    'send_file',
    file,
    'PUT',
    '/rooms/room/send/m.room.message/',
    [{ content_uri: 'mxc://matrix.test/note' }, matrixType],
  ],
  [
    'matrix',
    'send_image',
    image,
    'PUT',
    '/rooms/room/send/m.room.message/',
    [{ content_uri: 'mxc://matrix.test/note' }, matrixType],
  ],
  ['mattermost', 'list_channels', {}, 'GET', '/users/me/channels', [[{ id: 'room' }]]],
  ['mattermost', 'send', { text: 'hello' }, 'POST', '/posts', [matterPost]],
  [
    'mattermost',
    'get_history',
    {},
    'GET',
    '/channels/room/posts',
    [{ order: ['13'], posts: { '13': matterPost } }],
  ],
  ['mattermost', 'search_messages', search, 'GET', '/channels/room/posts', [{ posts: { '13': matterPost } }]],
  ['mattermost', 'get_message', message, 'GET', '/posts/13', [matterPost]],
  [
    'mattermost',
    'get_thread',
    message,
    'GET',
    '/posts/13/thread',
    [matterPost, { posts: { '13': matterPost } }],
  ],
  [
    'mattermost',
    'get_unread',
    {},
    'GET',
    '/users/me-user/channels/room/unread',
    [{ id: 'me-user' }, { channel_id: 'room', msg_count: 2 }],
  ],
  ['mattermost', 'reply', reply, 'POST', '/posts', [matterPost, matterPost]],
  ['mattermost', 'delete', message, 'DELETE', '/posts/13', [matterPost, { status: 'OK' }]],
  ['mattermost', 'edit', edit, 'PUT', '/posts/13/patch', [matterPost, matterPost]],
  ['mattermost', 'react', reaction, 'POST', '/reactions', [matterPost, { id: 'me-user' }, { post_id: '13' }]],
  [
    'mattermost',
    'download_attachment',
    attachment,
    'GET',
    '/files/file',
    [{ ...matterPost, file_ids: ['file'] }, { post_id: '13', name: 'note.txt' }, media()],
  ],
  ['mattermost', 'send_file', file, 'POST', '/posts', [{ file_infos: [upload()] }, matterPost]],
  ['mattermost', 'send_image', image, 'POST', '/posts', [{ file_infos: [upload()] }, matterPost]],
];
it.each(cases)(
  '%s %s uses the expected API contract',
  async (id, action, args, method, suffix, responses) => {
    const c = fixture(id, id === 'mattermost' ? { bridgeUrl: 'https://chat.example.test' } : {});
    const spec = listMessagingActions(id, c).find((s) => s.action === action)!;
    expect(spec).toBeTruthy();
    receive(...responses);
    const result = await run(
      action,
      args,
      spec.targetRequired ? { targetId: 'room', targetKind: 'channel' } : {},
    );
    expect(state.fetch).toHaveBeenCalledTimes(responses.length);
    const [url, init] = state.fetch.mock.calls.at(-1)!;
    expect(new URL(url).pathname).toContain(suffix);
    expect(init).toMatchObject({ method, redirect: 'error' });
    if (action === 'search_messages') expect(result.data).toMatchObject({ messages: [{ text: 'alpha' }] });
    if (action === 'download_attachment') expect(result.data).toMatchObject(mediaResult);
    if (spec.risk !== 'read') expect(result).toMatchObject({ deliveryStatus: 'sent', chunkCount: 1 });
    expect(JSON.stringify(result)).not.toContain('Forbidden');
  },
);

const bridges = [
  'signal',
  'whatsapp',
  'line',
  'bluebubbles',
  'imessage',
  'nextcloud-talk',
  'nostr',
  'tlon',
  'zalo',
  'zalouser',
] as const;
it.each(bridges)('%s routes an explicit send through the selected bridge only', async (id) => {
  fixture(id);
  receive({ ...accepted, connector: id });
  const result = await run('send', { text: 'hello' });
  expect(result.deliveryStatus).toBe('sent');
  expect(state.fetch.mock.calls[0][0]).toBe('http://127.0.0.1:9231/connector/v1/send');
  expect(body()).toEqual({
    connector: id,
    accountId: 'account',
    peerId: '123',
    peerKind: 'dm',
    text: 'hello',
  });
  receive({ ...accepted, connector: id, peerId: '456' });
  await expect(run('send', { text: 'hi' })).rejects.toThrow(/receipt/);
  expect(state.fetch).toHaveBeenCalledTimes(2);
});
it('only enables explicitly declared bridge capabilities and validates targets in both directions', async () => {
  const id = 'nostr';
  const c = fixture(id, {
    bridgeUrl: 'https://bridge.example.test',
    metadata: { bridge_actions: 'get_history react unknown list_contacts get_contact' },
  });
  expect(() => validateMessagingArgs(id, 'request', {}, c)).toThrow(/unavailable/);
  expect(() => validateMessagingArgs(id, 'unknown', {}, c)).toThrow(/unavailable/);
  expect(() => validateMessagingArgs(id, 'get_history', {}, fixture('nostr'))).toThrow(/unavailable/);
  state.config = c;
  const response = { ...accepted, connector: id, action: 'get_history', data: { messages: [msg] } };
  receive(
    { ...response, accountId: 'someone-else' },
    response,
    {
      ...response,
      action: 'list_contacts',
      peerId: undefined,
      data: {
        contacts: [
          { id: '123', kind: 'dm', name: 'Owner' },
          { id: 'other', kind: 'dm', name: 'Forbidden' },
        ],
      },
    },
    { ...response, action: 'get_contact', data: { id: 'other', kind: 'dm', name: 'Forbidden' } },
  );
  await expect(run('get_history')).rejects.toThrow(/receipt/);
  const result = await run('get_history');
  expect(result.data).toMatchObject({ messages: [{ text: 'alpha' }] });
  expect(state.fetch.mock.calls[1][0]).toBe('https://bridge.example.test/connector/v1/action');
  expect((await run('list_contacts')).data).toEqual({
    contacts: [{ id: '123', kind: 'dm', name: 'Owner' }],
    saved: [{ id: '123', kind: 'dm', name: 'Owner' }],
  });
  await expect(run('get_contact')).rejects.toThrow(/receipt/);
  state.config.bridgeUrl = 'http://external.example.test';
  await expect(run('get_history')).rejects.toThrow(/HTTPS/);
  expect(state.fetch).toHaveBeenCalledTimes(4);
});
it.each([
  ['send_image', image, 'image'],
  ['send_voice', voice, 'audio'],
  ['send_file', file, 'document'],
  ['reply', reply, 'text'],
  ['react', reaction, 'reaction'],
] as const)('WhatsApp Cloud %s confirms the actual message after any upload', async (action, args, type) => {
  fixture('whatsapp', { metadata: { whatsapp_phone_number_id: '12345' } });
  const hasFile = 'base64' in args;
  if (hasFile) receive(upload('media-id'));
  receive({ messages: [{ id: 'wa-13' }] });
  const result = await run(action, args);
  expect(result.data).toMatchObject({ messageId: 'wa-13' });
  expect(state.fetch.mock.calls.at(-1)?.[0]).toBe('https://graph.facebook.com/v22.0/12345/messages');
  const payload = body(hasFile ? 1 : 0);
  expect(payload).toMatchObject({ type, to: '123', messaging_product: 'whatsapp' });
  if (hasFile) {
    expect(state.fetch.mock.calls[0][0]).toBe('https://graph.facebook.com/v22.0/12345/media');
    expect(payload[type]).toMatchObject({ id: 'media-id' });
  } else expect(payload.context || payload.reaction).toMatchObject({ message_id: messageId });
});
it.each([
  ['reply', reply],
  ['send_image', image],
  ['send_file', file],
] as const)('Signal %s targets the configured sender', async (action, args) => {
  fixture('signal', { metadata: { signal_sender: '+12345' } });
  receive({ timestamp: 12345 });
  const result = await run(action, args);
  expect(result.deliveryStatus).toBe('sent');
  expect(state.fetch.mock.calls[0][0]).toBe('http://127.0.0.1:8080/v2/send');
  expect(body()).toMatchObject({ number: '+12345', recipients: ['123'] });
  if (action === 'reply') expect(body()).toMatchObject({ quote_timestamp: 13, quote_author: '123' });
  else expect(body().base64_attachments[0]).toContain(';base64,SGk=');
});
it.each(['bluebubbles', 'imessage'] as const)(
  'reads recent %s history scoped to the current chat',
  async (id) => {
    fixture(id);
    for (const action of ['get_history', 'search_messages']) {
      receive({ status: 200, data: [{ guid: 'original', text: 'alpha' }] });
      const result = await run(action, action === 'get_history' ? {} : search);
      expect(result.data).toMatchObject({ messages: [{ messageId: 'original', text: 'alpha' }] });
      expect(state.fetch.mock.calls.at(-1)?.[0]).toContain('/api/v1/chat/123/message');
    }
  },
);
it('matches a LINE profile to the requested contact', async () => {
  fixture('line');
  receive({ userId: '123', displayName: 'Owner' }, { userId: 'someone-else', displayName: 'Forbidden' });
  expect((await run('get_contact')).data).toMatchObject({ id: '123', name: 'Owner', kind: 'dm' });
  await expect(run('get_contact')).rejects.toThrow(/receipt/);
});
it.each([
  ['get_history', {}, 'GET'],
  ['search_messages', search, 'GET'],
  ['reply', reply, 'POST'],
  ['edit', edit, 'PUT'],
  ['delete', message, 'DELETE'],
  ['mark_read', message, 'POST'],
] as const)('Nextcloud Talk %s checks the OCS response', async (action, args, method) => {
  fixture('nextcloud-talk', { metadata: { nextcloud_api_base_url: 'https://talk.example.test' } });
  receive(nc(method === 'GET' ? [{ id: '13', message: 'alpha' }] : { id: '13' }));
  const result = await run(action, args);
  const [url, init] = state.fetch.mock.calls[0];
  expect(url).toContain('https://talk.example.test/ocs/v2.php/apps/spreed/api/v1/chat/123');
  expect(init).toMatchObject({ method, headers: { 'OCS-APIRequest': 'true' } });
  if (method === 'GET') expect(result.data).toMatchObject({ messages: [{ text: 'alpha' }] });
  else expect(result.deliveryStatus).toBe('sent');
});

it.each(['discord', 'telegram'] as const)(
  'scopes %s runtime channel discovery to the allowed instance and targets',
  async (id) => {
    fixture(id);
    expect((await run('list_channels')).data).toEqual({
      contacts: [{ id: 'room', kind: 'channel', name: id + '-work' }],
    });
  },
);
it('resolves Slack contact IDs only to the existing matching DM', async () => {
  fixture('slack', { allowedUserIds: ['U123'] });
  const target = { targetId: 'U123' };
  receive(
    slack({
      channels: [
        { user: 'U999', id: 'D999', is_im: true },
        { user: 'U123', id: 'D123', is_im: true },
      ],
    }),
    slack({ messages: [msg] }),
  );
  await run('get_history', {}, target);
  expect(state.fetch.mock.calls[0][0]).toContain('/users.conversations');
  expect(new URL(state.fetch.mock.calls[1][0]).searchParams.get('channel')).toBe('D123');
  receive(slack({ channels: [] }));
  await expect(run('get_history', {}, target)).rejects.toThrow(/existing/);
  expect(state.fetch).toHaveBeenCalledTimes(3);
});
it('rejects invalid bridge receipts and scopes configured supplemental credentials', async () => {
  fixture('bluebubbles', {
    metadata: {
      bluebubbles_provider_token: 'private-bb-token',
      bluebubbles_auth_header: 'X-Key',
      bluebubbles_auth_scheme: 'Token',
    },
  });
  receive({ ok: true }, { status: 200, data: [{ guid: '1', text: 'private-bb-token test-only-token' }] });
  await expect(run('send', { text: 'hello' })).rejects.toThrow(/receipt/);
  const result = await run('get_history');
  expect(state.fetch.mock.calls[1][1].headers).toEqual({ 'X-Key': 'Token private-bb-token' });
  expect(result.data).toMatchObject({ messages: [{ text: '[hidden] [hidden]' }] });
});
it('rejects inaccessible accounts even for untargeted catalog reads', async () => {
  fixture('discord', { allowedAccountIds: ['another-account'] });
  await expect(run('list_conversations')).rejects.toThrow(/changed/);
  expect(state.fetch).not.toHaveBeenCalled();
});
it('prevents a queued native send after cancellation', async () => {
  fixture('telegram');
  const controller = new AbortController();
  state.transport.mockImplementationOnce(async (args) => {
    controller.abort();
    args.beforeSend();
  });
  await expect(run('send', { text: 'hello' }, { signal: controller.signal })).rejects.toThrow(/abort/i);
  expect(state.transport).toHaveBeenCalledTimes(1);
});

it('keeps saved contacts discoverable when observation is off and filters saved entries on remote search', async () => {
  const saved = [{ id: '123', name: 'Owner', kind: 'dm' }];
  fixture('telegram', { recordObservedIds: false });
  expect((await run('list_conversations')).data).toEqual({ contacts: saved });
  fixture('telegram');
  state.recordIds = false;
  expect((await run('list_conversations')).data).toEqual({ contacts: saved });
  fixture('slack');
  receive(
    slack({
      members: [
        { id: '456', name: 'Second' },
        { id: 'blocked', name: 'Owner' },
      ],
    }),
    slack({ members: [] }),
  );
  expect((await run('search_contacts', { query: 'owner' })).data).toEqual({ contacts: [], saved });
  expect((await run('search_contacts', { query: 'missing' })).data).toEqual({ contacts: [], saved: [] });
});

it('uses the exact instance identity when no separate account ID is configured', async () => {
  fixture('line', { accountId: undefined, allowedAccountIds: ['work'] });
  receive({ ok: true, connector: 'line', peerId: '123', accountId: 'work' });
  expect((await run('send', { text: 'hello' })).deliveryStatus).toBe('sent');
  expect(body().accountId).toBe('work');
});
