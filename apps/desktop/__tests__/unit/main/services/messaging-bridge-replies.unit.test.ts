import { createHmac } from 'node:crypto';
import http from 'node:http';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startConnectorBridgeRuntime } from '@main/services/connector-bridge-runtime';

vi.mock('@main/store/gatewayConnectorExtensions', () => ({
  getGatewayConnectorRuntimeKey: (id: string, instance: string) => id + '::' + instance,
  listGatewayConnectorExtensionConfigs: (id: string) => [
    {
      id,
      enabled: true,
      instanceId: 'work',
      metadata: {
        line_channel_secret: 'line-secret',
        whatsapp_phone_number_id: 'phone',
        whatsapp_app_secret: 'whatsapp-secret',
        signal_sender: 'sender',
      },
    },
  ],
}));
vi.mock('@main/store/secureStorage', () => ({ getGatewayConnectorSecret: async () => 'mock-token' }));

beforeEach(() => {
  vi.spyOn(http.Server.prototype, 'listen').mockReturnThis();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Exercise the real bridge request handler without opening a socket.
function request(url: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<Record<string, unknown>>((resolve) => {
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
      method: body ? 'POST' : 'GET',
      url,
      headers: { authorization: 'Bearer mock-token', ...headers },
    });
    const res = {
      writeHead: vi.fn(),
      end: (data: string) => resolve(JSON.parse(data)),
    };
    startConnectorBridgeRuntime().emit('request', req, res);
  });
}

function send(connector: string) {
  return request('/connector/v1/send', { connector, accountId: 'work', peerId: 'contact', text: 'Hello' });
}

describe('bridge reply references', () => {
  it.each([
    ['line', { sentMessages: [{ id: 'line-id' }] }, 'line-id'],
    ['whatsapp', { messages: [{ id: 'wamid.123' }] }, 'wamid.123'],
    ['signal', { timestamp: 1234567890123 }, '1234567890123'],
    ['bluebubbles', { data: { guid: 'abc-123' } }, 'abc-123'],
    ['imessage', { guid: 'abc-456' }, 'abc-456'],
    ['nextcloud-talk', { ocs: { meta: { status: 'ok' }, data: { id: 21 } } }, '21'],
    ['nostr', { eventId: 'nostr-id' }, 'nostr-id'],
    ['tlon', { messageId: 'tlon-id' }, 'tlon-id'],
    ['zalo', { data: { message_id: 'zalo-id' } }, 'zalo-id'],
    ['zalouser', { msg_id: 'zalo-user-id' }, 'zalo-user-id'],
  ] as const)('returns a confirmed %s message ID to the sender', async (connector, payload, messageId) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(payload));
    expect(await send(connector)).toEqual({ ok: true, connector, peerId: 'contact', messageId });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not invent a reference or resend when the provider supplies no ID', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await send('signal')).toEqual({ ok: true, connector: 'signal', peerId: 'contact' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not confirm a rejected send even if its payload included an ID', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: false, messageId: 'failed' }));
    expect(await send('signal')).toMatchObject({ error: 'provider_send_failed' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'line',
      {
        events: [
          {
            type: 'message',
            source: { type: 'user', userId: 'contact' },
            message: { type: 'text', id: 'current', text: 'Question', quotedMessageId: 'line-id' },
          },
        ],
      },
      'line-id',
    ],
    [
      'whatsapp',
      {
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: 'phone' },
                  messages: [
                    {
                      type: 'text',
                      from: 'contact',
                      id: 'current',
                      text: { body: 'Question' },
                      context: { id: 'wamid.123' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      'wamid.123',
    ],
    [
      'signal',
      {
        envelope: {
          timestamp: 1234567890345,
          sourceNumber: 'contact',
          dataMessage: { message: 'Question', quote: { id: 1234567890123, text: 'Do not copy this' } },
        },
      },
      '1234567890123',
    ],
    [
      'nostr',
      { id: 'current', pubkey: 'contact', text: 'Question', tags: [['e', 'nostr-id', '', 'reply']] },
      'nostr-id',
    ],
    [
      'bluebubbles',
      { id: 'current', chatGuid: 'contact', text: 'Question', threadOriginatorGuid: 'previous' },
      'previous',
    ],
    [
      'imessage',
      { id: 'current', chatGuid: 'contact', text: 'Question', replyToGuid: 'previous' },
      'previous',
    ],
    ['nextcloud-talk', { id: 'current', roomToken: 'contact', text: 'Question', parent: { id: 21 } }, '21'],
    ['tlon', { id: 'current', peerId: 'contact', text: 'Question', replyToId: 'previous' }, 'previous'],
    ['zalo', { id: 'current', peerId: 'contact', text: 'Question', reply_to_msg_id: 'previous' }, 'previous'],
    [
      'zalouser',
      { body: { id: 'current', peerId: 'contact', text: 'Question', replyToId: 'previous' } },
      'previous',
    ],
  ] as const)(
    'passes the %s parent ID through the webhook queue without copying quoted content',
    async (connector, body, replyToId) => {
      const headers: Record<string, string> = {};
      if (connector === 'line')
        headers['x-line-signature'] = createHmac('sha256', 'line-secret')
          .update(JSON.stringify(body))
          .digest('base64');
      if (connector === 'whatsapp')
        headers['x-hub-signature-256'] =
          'sha256=' + createHmac('sha256', 'whatsapp-secret').update(JSON.stringify(body)).digest('hex');
      expect(
        await request('/connector/' + connector + '/webhook?accountId=work', body, headers),
      ).toMatchObject({ accepted: 1 });
      const result = await request('/connector/v1/events?accountId=work&connector=' + connector);
      expect(result.events).toEqual([expect.objectContaining({ text: 'Question', replyToId })]);
      expect(JSON.stringify(result.events)).not.toContain('Do not copy this');
    },
  );
});
