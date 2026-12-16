import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GatewayConnectorExtensionConfig } from '@accomplish/shared';

const env = vi.hoisted(() => ({
  config: {} as GatewayConnectorExtensionConfig,
  start: vi.fn(),
  lookup: vi.fn(),
  consume: vi.fn(),
  resolve: vi.fn(),
  fetch: vi.fn(),
  memory: new Map<string, unknown>(),
  finished: new Set<string>(),
  previousTaskId: undefined as string | undefined,
  sent: [] as Record<string, string>[],
}));
vi.mock('electron-store', () => ({
  default: class {
    constructor({ defaults }: { defaults: Record<string, unknown> }) {
      for (const [k, v] of Object.entries(defaults)) if (!env.memory.has(k)) env.memory.set(k, v);
    }
    get(k: string) {
      return env.memory.get(k);
    }
    set(k: string, v: unknown) {
      env.memory.set(k, v);
    }
  },
}));
vi.mock('@main/store/agents', () => ({
  getDefaultAgentId: () => 'owner',
  listAgents: () => [{ id: 'owner' }, { id: 'agent' }],
  normalizeAgentIdForStore: (id?: string) => id ?? 'owner',
}));
vi.mock('@main/store/gatewayBindings', () => ({ listGatewayBindings: () => [] }));
vi.mock('@main/store/gatewaySessions', () => ({
  getGatewaySession: () => ({ sessionId: 'saved', taskId: env.previousTaskId }),
}));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({
  getGatewayConnectorRuntimeKey: (id: string, instance: string) => id + '::' + instance,
  listGatewayConnectorExtensionConfigs: () => [env.config],
  getGatewayConnectorExtensionConfig: () => env.config,
}));
vi.mock('@main/store/connectorDeliveries', () => ({ summarizeConnectorDeliveryHealth: () => ({}) }));
vi.mock('@main/store/taskHistory', () => ({
  getTask: (id: string) =>
    env.finished.has(id) ? { messages: [{ type: 'assistant', content: 'Done' }] } : undefined,
}));
vi.mock('@main/store/secureStorage', () => ({ getGatewayConnectorSecret: async () => 'mock-token' }));
vi.mock('@main/store/gatewayConfig', () => ({
  getGatewayConfig: () => ({ recordConnectorDiscovery: false }),
}));
vi.mock('@main/store/gatewayConnectorDiscovery', () => ({}));
vi.mock('@main/services/connector-bridge-runtime', () => ({
  getConnectorBridgeRuntimeBaseUrl: () => 'http://localhost:9000',
}));
vi.mock('@main/services/messaging-reply-context', () => ({ readMessagingReply: env.lookup }));
vi.mock('@main/services/telegram-connector', () => ({}));
vi.mock('@main/services/discord-connector', () => ({}));
vi.mock('@main/runtime/agent-engine', () => ({ startAgentEngineTask: env.start }));
vi.mock('@main/runtime/task-message-reasoning', () => ({ stripReasoningForExternalReply: (t: string) => t }));
vi.mock('@main/services/connector-delivery', () => ({
  createConnectorDelivery: ({ text }: { text: string }) => ({ chunks: [text], record: { id: 'out' } }),
  sendConnectorDeliveryChunks: async (_: string, chunks: string[], send: (text: string) => Promise<void>) =>
    send(chunks[0]),
  filterConnectorDeliveryText: (text: string) => ({ text }),
}));
vi.mock('@main/permission-api', () => ({
  isFilePermissionRequest: () => true,
  resolvePermission: env.resolve,
}));

let runtime: typeof import('@main/services/gateway-connector-runtimes');
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  env.sent = [];
  env.memory.clear();
  env.finished.clear();
  env.previousTaskId = undefined;
  env.start.mockReset().mockImplementation(({ taskId }: { taskId: string }) => {
    env.finished.add(taskId);
    return { completion: Promise.resolve({ status: 'success' }) };
  });
  env.resolve.mockReset();
  env.lookup
    .mockReset()
    .mockReturnValue({
      context: { match: 'quoted', text: 'Previous send' },
      consume: env.consume.mockReset(),
    });
  env.config = {
    id: 'slack',
    agentId: 'agent',
    enabled: true,
    instanceId: 'work',
    name: 'Test',
    accessPolicyMode: 'allowlist',
    allowedUserIds: ['U'],
    allowedChannelIds: ['D1'],
    allowedAccountIds: [],
    metadata: { poll_interval_ms: '1000' },
  } as GatewayConnectorExtensionConfig;
  vi.stubGlobal('fetch', env.fetch.mockReset());
  runtime = await import('@main/services/gateway-connector-runtimes');
});
afterEach(async () => {
  await runtime.stopGatewayConnectorRuntimes();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('connector intake', () => {
  it('requires every populated allowlist and never trusts an account match alone', () => {
    const check = runtime.evaluateConnectorAccessPolicy;
    const cfg = { ...env.config, allowedAccountIds: ['a'], allowedGroupIds: ['group'] };
    const identity = {
      accountId: 'a',
      peerKind: 'channel' as const,
      peerId: 'D1',
      groupId: 'group',
      userId: 'U',
    };
    expect(check(cfg, identity)).toBeNull();
    for (const override of [
      { userId: 'other' },
      { userId: undefined },
      { groupId: 'bad' },
      { peerId: 'bad' },
      { accountId: 'bad' },
    ])
      expect(check(cfg, { ...identity, ...override })).toBeTruthy();
    expect(
      check({ ...cfg, allowedUserIds: [], allowedGroupIds: [], allowedChannelIds: [] }, identity),
    ).toBeTruthy();
    expect(check({ ...cfg, accessPolicyMode: 'disabled' }, { ...identity, peerKind: 'dm' })).toBeTruthy();
  });

  it('reports an incomplete Slack setup without claiming to listen', async () => {
    env.config.allowedChannelIds = [];
    await runtime.restartGatewayConnectorRuntime('slack', 'work');
    expect(env.fetch).not.toHaveBeenCalled();
    expect(runtime.listGatewayConnectorRuntimeStatuses()[0]).toMatchObject({
      running: false,
      configured: false,
      detail: expect.stringMatching(/channel/),
    });
  });

  it('polls Slack for the matching decision during a task, replies and resumes without replay', async () => {
    const { enqueueWebPermissionRequest: enqueue } = await import('@main/services/webhook-permissions');
    const ts = Date.now() / 1000;
    const messages = [
      { ts: String(ts + 1), user: 'stranger', text: 'not allowed' },
      { ts: String(ts + 2), user: 'U', text: 'Update this' },
    ];
    const cursors: string[] = [];
    env.fetch.mockImplementation(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.pathname.endsWith('auth.test'))
        return Response.json({ ok: true, user_id: 'bot', team_id: 'team' });
      if (url.pathname.endsWith('conversations.history')) {
        cursors.push(url.searchParams.get('oldest')!);
        return Response.json({ ok: true, messages });
      }
      if (url.pathname.endsWith('chat.postMessage')) {
        env.sent.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true });
      }
      throw Error('Unexpected request.');
    });
    env.start.mockImplementationOnce(({ taskId }: { taskId: string }) => {
      const completion = new Promise((resolve) => {
        env.resolve.mockImplementationOnce(() => {
          env.finished.add(taskId);
          resolve({ status: 'success' });
          return true;
        });
      });
      enqueue({ id: 'file-id', taskId, type: 'file', fileOperation: 'modify', filePath: 'doc.md' });
      return { completion };
    });
    await runtime.restartGatewayConnectorRuntime('slack', 'work');
    await vi.advanceTimersByTimeAsync(1);
    expect(env.start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        agentId: 'agent',

        prompt: expect.stringContaining('Update this'),
      }),
      expect.objectContaining({
        source: 'gateway',
        messagingReply: { match: 'quoted', text: 'Previous send' },
        route: expect.objectContaining({
          connectorInstanceId: 'work',
          peerKind: 'dm',
          peerId: 'D1',
          accountId: 'team',
        }),
      }),
    );
    const code = env.sent[0].text.match(/\/approve [a-f0-9]+/)![0];
    messages.push({ ts: String(ts + 3), user: 'U', text: code });
    await vi.advanceTimersByTimeAsync(1000);
    expect(env.resolve).toHaveBeenCalledExactlyOnceWith('file-id', true);
    expect(env.sent).toContainEqual({ channel: 'D1', text: 'Done' });
    await runtime.restartGatewayConnectorRuntime('slack', 'work');
    await vi.advanceTimersByTimeAsync(1);
    expect(env.start).toHaveBeenCalledTimes(1);
    expect(cursors.at(-1)).toBe(String(ts + 3));
    expect(env.lookup).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        targetKind: 'dm',
        senderId: 'U',
        targetId: 'D1',
        token: 'mock-token',
        threadId: undefined,
      }),
    );
    expect(env.consume).toHaveBeenCalledTimes(1);
    expect(env.start.mock.calls[0][0].prompt).not.toContain('Previous send');
    // Legacy session records without a task ID cannot prove which task they belong to.
    expect(env.start.mock.calls[0][0].sessionId).toBeUndefined();
  });

  it('distinguishes real Slack thread parents from new threads and only consumes on successful start', async () => {
    env.config.allowedChannelIds = ['C1'];
    env.previousTaskId = 'deleted';
    const ts = Date.now() / 1000;
    env.start.mockRejectedValueOnce(new Error('Task start rejected'));
    env.fetch.mockImplementation(async (input: string) => {
      const path = new URL(input).pathname;
      if (path.endsWith('auth.test')) return Response.json({ ok: true, user_id: 'bot', team_id: 'team' });
      if (path.endsWith('conversations.history'))
        return Response.json({
          ok: true,
          messages: [
            { ts: String(ts + 1), user: 'U', text: '!desk New conversation' },
            { ts: String(ts + 2), user: 'U', text: '!desk Quoted reply', thread_ts: 'parent' },
          ],
        });
      if (path.endsWith('chat.postMessage')) return Response.json({ ok: true });
      throw Error('Unexpected request.');
    });
    await runtime.restartGatewayConnectorRuntime('slack', 'work');
    await vi.advanceTimersByTimeAsync(1);
    expect(env.lookup.mock.calls.map(([lookup]) => lookup.threadId)).toEqual([undefined, 'parent']);
    expect(env.start).toHaveBeenCalledTimes(2);
    expect(env.start.mock.calls[1][0].sessionId).toBeUndefined();
    expect(env.consume).toHaveBeenCalledTimes(1);
  });

  it.each([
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
  ] as const)('uses the correct built-in %s account and never echoes a retried event', async (id) => {
    env.config = { ...env.config, id, allowedChannelIds: [] };
    env.fetch.mockImplementation(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.pathname === '/connector/v1/events') {
        if (url.searchParams.get('accountId') !== 'work') throw Error('Incorrect local account');
        return Response.json({
          events: [
            {
              id: 'one',
              peerKind: 'dm',
              peerId: 'contact',
              userId: 'U',
              accountId: 'work',
              text: 'Hello',
              replyToId: 'previous',
              threadId: 'thread',
              createdAt: '2026-01-02T03:04:05Z',
            },
          ],
        });
      }
      if (url.pathname === '/connector/v1/send') {
        env.sent.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true });
      }
      throw Error('Unexpected request.');
    });
    await runtime.restartGatewayConnectorRuntime(id, 'work');
    await vi.advanceTimersByTimeAsync(2200);
    expect(env.start).toHaveBeenCalledTimes(1);
    expect(env.lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        config: env.config,
        token: 'mock-token',
        targetId: 'contact',
        senderId: 'U',
        targetKind: 'dm',
        replyToId: 'previous',
        threadId: undefined,
        receivedAt: Date.parse('2026-01-02T03:04:05Z'),
      }),
    );
    expect(env.consume).toHaveBeenCalledTimes(1);
    expect(env.start.mock.calls[0][1].messagingReply).toEqual({ match: 'quoted', text: 'Previous send' });
    expect(env.sent).toEqual([
      expect.objectContaining({
        connector: id,
        text: 'Done',
        peerId: 'contact',
        accountId: 'work',
        replyToEventId: 'one',
      }),
    ]);
  });

  it.each(['matrix', 'msteams', 'mattermost', 'googlechat'] as const)(
    'scopes %s to a verified DM and sends just one final answer',
    async (id) => {
      env.config = { ...env.config, id, bridgeUrl: 'https://example.test' };
      const ts = Date.now() + 1000,
        at = new Date(ts).toISOString();
      env.fetch.mockImplementation(async (input: string, init: RequestInit) => {
        const path = new URL(input).pathname;
        if (init.method === 'POST' || init.method === 'PUT') {
          const data = JSON.parse(String(init.body));
          env.sent.push({ text: data?.body?.content ?? data.body ?? data.text ?? data.message });
          return Response.json({ ok: true });
        }
        if (id === 'matrix') {
          if (path.endsWith('/whoami')) return Response.json({ user_id: 'bot' });
          if (path.endsWith('/joined_members')) return Response.json({ joined: { bot: {}, U: {} } });
          if (path.endsWith('/sync'))
            return Response.json({
              next_batch: 'next',
              account_data: { events: [{ type: 'm.direct', content: { U: ['D1'] } }] },
              rooms: {
                join: {
                  D1: {
                    timeline: {
                      events: [
                        {
                          event_id: 'one',
                          type: 'm.room.message',
                          origin_server_ts: ts,
                          sender: 'U',
                          content: {
                            msgtype: 'm.text',
                            body: 'Hello',
                            'm.relates_to': { 'm.in_reply_to': { event_id: 'previous' } },
                          },
                        },
                      ],
                    },
                  },
                },
              },
            });
        }
        if (path.endsWith('/me')) return Response.json({ id: 'bot' });
        if (id === 'msteams') {
          if (path.endsWith('/chats/D1')) return Response.json({ chatType: 'oneOnOne' });
          if (path.endsWith('/messages'))
            return Response.json({
              value: [
                {
                  id: 'one',
                  replyToId: 'previous',
                  from: { user: { id: 'U' } },
                  body: { content: 'Hello' },
                  createdDateTime: at,
                },
              ],
            });
        }
        if (id === 'mattermost') {
          if (path.endsWith('/teams')) return Response.json([{ id: 'team' }]);
          if (path.endsWith('/channels/D1')) return Response.json({ type: 'D' });
          if (path.endsWith('/posts'))
            return Response.json({
              order: ['one'],
              posts: {
                one: { id: 'one', root_id: 'previous', user_id: 'U', message: 'Hello', create_at: ts },
              },
            });
        }
        if (id === 'googlechat') {
          if (path.endsWith('/spaces/D1')) return Response.json({ spaceType: 'DIRECT_MESSAGE' });
          if (path.endsWith('/messages'))
            return Response.json({
              messages: [
                {
                  name: 'one',
                  quotedMessageMetadata: { name: 'spaces/D1/messages/previous' },
                  threadReply: true,
                  thread: { name: 'spaces/D1/threads/example' },
                  text: 'Hello',
                  sender: { name: 'U', type: 'HUMAN' },
                  createTime: at,
                },
              ],
            });
        }
        throw Error('Unexpected request.');
      });
      await runtime.restartGatewayConnectorRuntime(id, 'work');
      await vi.advanceTimersByTimeAsync(2100);
      expect(runtime.listGatewayConnectorRuntimeStatuses()[0]).toMatchObject({ running: true });
      expect(env.start).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ agentId: 'agent', prompt: expect.stringContaining('Hello') }),
        expect.objectContaining({
          source: 'gateway',
          route: expect.objectContaining({ channel: id, connectorInstanceId: 'work', peerKind: 'dm' }),
        }),
      );
      expect(env.lookup).toHaveBeenCalledWith(
        expect.objectContaining({
          config: env.config,
          token: 'mock-token',
          targetKind: 'dm',
          senderId: 'U',
          targetId: id === 'googlechat' ? 'spaces/D1' : 'D1',
          threadId: id === 'mattermost' ? 'previous' : undefined,
          replyToId: id === 'mattermost' ? undefined : 'previous',
          receivedAt: ts,
        }),
      );
      expect(env.consume).toHaveBeenCalledTimes(1);
      expect(env.start.mock.calls[0][1].messagingReply).toEqual({ match: 'quoted', text: 'Previous send' });
      expect(env.sent).toEqual([{ text: 'Done' }]);
    },
  );

  it('rejects off-origin bridge endpoints and successful HTTP responses with rejected events', async () => {
    env.config = {
      ...env.config,
      id: 'signal',
      bridgeUrl: 'https://example.test',
      metadata: { events_endpoint: '//untrusted.test/inbox' },
    };
    await runtime.restartGatewayConnectorRuntime('signal', 'work');
    await vi.advanceTimersByTimeAsync(1);
    expect(env.fetch).not.toHaveBeenCalled();
    expect(runtime.listGatewayConnectorRuntimeStatuses()[0]).toMatchObject({ running: false });
    env.config.metadata = {};
    env.fetch.mockResolvedValueOnce(Response.json({ ok: false, error: 'private error' }));
    await runtime.restartGatewayConnectorRuntime('signal', 'work');
    await vi.advanceTimersByTimeAsync(1);
    const status = runtime.listGatewayConnectorRuntimeStatuses()[0];
    expect(status.running).toBe(false);
    expect(status.lastError).not.toContain('private error');
  });

  it('drops a poll result after an account has been stopped', async () => {
    env.config = { ...env.config, id: 'signal', allowedChannelIds: [] };
    let finish!: (response: Response) => void;
    env.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    await runtime.restartGatewayConnectorRuntime('signal', 'work');
    await vi.advanceTimersByTimeAsync(1);
    await runtime.stopGatewayConnectorRuntimes();
    finish(
      Response.json({
        events: [
          { id: 'one', peerKind: 'dm', peerId: 'contact', userId: 'U', accountId: 'work', text: 'Hello' },
        ],
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(env.start).not.toHaveBeenCalled();
  });
});
