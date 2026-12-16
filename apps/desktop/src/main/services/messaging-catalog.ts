import type {
  GatewayConnectorExtensionConfig as Config,
  GatewayConnectorExtensionId as Connector,
  MessagingActionSpec,
} from '@accomplish/shared';
import { z } from 'zod';
import { GATEWAY_CONNECTOR_EXTENSION_CATALOG } from '@accomplish/shared';
import { getConnectorBridgeRuntimeBaseUrl } from './connector-bridge-runtime';

const text = (max = 512) => z.string().max(max).regex(/\S/, 'Use non-empty text.');
const id = text(256).refine(
  (v) => v.trim() === v && v !== '.' && v !== '..' && !/[\\/\x00-\x1f]/.test(v),
  'Use a single ID, without URL or path separators.',
);
const page = {
  limit: z.number().int().min(1).max(50).optional().describe('Up to 50 entries. Defaults to 15.'),
};
const message = {
  messageId: id.describe('Provider message ID or Slack message timestamp in this conversation.'),
};
const media = {
  filePath: text(2048)
    .optional()
    .describe('Local file selected through the desktop attachment check. Do not mix with base64.'),
  base64: text(1398104).optional().describe('Base64-encoded bytes, up to 1 MiB. Never a URL.'),
  name: text(180)
    .regex(/^[^<>:"/\\|?*\x00-\x1f]+$/)
    .optional()
    .describe('Filename only.'),
  mimeType: text(127)
    .regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i)
    .optional(),
  caption: text(1024).optional(),
};

type Fields = Record<string, z.ZodType>;
function action(
  risk: MessagingActionSpec['risk'],
  description: string,
  fields: Fields,
  targetRequired = true,
) {
  return { risk, description, fields, targetRequired };
}
const actions = {
  list_conversations: action(
    'read',
    'List conversations seen by this connection on this device. Does not read their history.',
    page,
    false,
  ),
  get_contact: action('read', 'Read the selected contact profile or group name.', {}),
  list_channels: action(
    'read',
    'List available channels, rooms or spaces, subject to access rules.',
    page,
    false,
  ),
  list_contacts: action(
    'read',
    'List permitted contacts. Some connectors only know previously observed senders.',
    page,
    false,
  ),
  search_contacts: action(
    'read',
    'Filter accessible contact names and IDs by text.',
    { ...page, query: text(256) },
    false,
  ),
  get_history: action('read', 'Read the latest messages in one conversation.', page),
  search_messages: action(
    'read',
    'Find text in a bounded page of recent history for this conversation. The limit controls the number scanned.',
    { ...page, query: text(512) },
  ),
  get_message: action('read', 'Read one message in this conversation.', message),
  get_unread: action('read', 'Get unread messages or unread counts if the account has a read marker.', page),
  get_thread: action('read', 'Read a thread from its parent message.', { ...message, ...page }),
  download_attachment: action('read', 'Download one file attached to this message, up to 1 MiB.', {
    ...message,
    attachmentId: id,
  }),
  send: action('send', 'Send text to the selected recipient.', { text: text(20000) }),
  reply: action('send', 'Reply to a specific message in the same conversation.', {
    ...message,
    text: text(2000),
  }),
  send_file: action('send', 'Send a file of up to 1 MiB. Provide filePath or base64.', media),
  send_image: action('send', 'Send a supported image with an image MIME type, up to 1 MiB.', media),
  send_voice: action(
    'send',
    'Send an audio recording, up to 1 MiB. Only providers with voice support offer this action.',
    media,
  ),
  react: action('write', 'Add one emoji reaction to this message.', { ...message, emoji: text(80) }),
  edit: action('write', 'Edit a message authored by this account when permitted.', {
    ...message,
    text: text(2000),
  }),
  delete: action('delete', 'Delete or redact one message when permitted.', message),
  forward: action(
    'send',
    'Forward an existing message from another permitted conversation on the same connection.',
    { ...message, sourceId: id, sourceKind: z.enum(['dm', 'channel', 'group']) },
  ),
  mark_read: action('write', 'Mark this conversation as read up to the specified message.', message),
};
export type MessagingOperation = keyof typeof actions;
const common = ['list_conversations', 'list_contacts', 'search_contacts', 'send'] as const;
const history = [
  ...common,
  'get_history',
  'search_messages',
  'get_message',
  'edit',
  'delete',
  'react',
] as const;
const fileActions = ['send_file', 'send_image'] as const;
const direct = {
  telegram: [
    ...common,
    'list_channels',
    ...fileActions,
    'send_voice',
    'reply',
    'edit',
    'delete',
    'react',
    'forward',
  ],
  discord: [...history, 'list_channels', ...fileActions, 'reply', 'download_attachment', 'forward'],
  slack: [
    ...history,
    ...fileActions,
    'list_channels',
    'reply',
    'get_thread',
    'get_unread',
    'mark_read',
    'download_attachment',
  ],
  matrix: [
    ...history,
    ...fileActions,
    'list_channels',
    'reply',
    'get_thread',
    'mark_read',
    'download_attachment',
  ],
  mattermost: [
    ...history,
    ...fileActions,
    'list_channels',
    'reply',
    'get_thread',
    'get_unread',
    'download_attachment',
  ],
  googlechat: [...history, 'list_channels', 'reply', 'get_thread', 'get_unread'],
  msteams: [...history, 'list_channels', 'get_unread'],
} satisfies Partial<Record<Connector, readonly MessagingOperation[]>>;

export function hasDirectMessagingProvider(connector: Connector): connector is keyof typeof direct {
  return Object.hasOwn(direct, connector);
}
export function localMessagingBridge(config: Config) {
  if (!config.bridgeUrl) return true;
  return (
    config.bridgeUrl.replace(/\/+$/, '').replace('://localhost:', '://127.0.0.1:') ===
    getConnectorBridgeRuntimeBaseUrl()
  );
}
export function bridgeSupports(config: Config, action: string) {
  // Additional endpoints are opt-in for user-configured bridge implementations only.
  return Boolean(
    !localMessagingBridge(config) && (config.metadata?.bridge_actions ?? '').split(/[\s,]+/).includes(action),
  );
}
export function nativeBridgeActions(config: Config): readonly MessagingOperation[] {
  if (!localMessagingBridge(config)) return [];
  const meta = config.metadata ?? {};
  switch (config.id) {
    case 'whatsapp':
      return /^\d+$/.test(meta.whatsapp_phone_number_id ?? '') &&
        (!meta.whatsapp_graph_base_url || meta.whatsapp_graph_base_url === 'https://graph.facebook.com')
        ? ['reply', 'react', 'send_file', 'send_image', 'send_voice']
        : [];
    case 'signal':
      return meta.signal_sender || config.accountId ? ['send_file', 'send_image', 'reply'] : [];
    case 'bluebubbles':
    case 'imessage':
      return ['get_history', 'search_messages'];
    case 'nextcloud-talk':
      return meta.nextcloud_api_base_url
        ? ['get_history', 'search_messages', 'reply', 'edit', 'delete', 'mark_read']
        : [];
    case 'line':
      return ['get_contact'];
    default:
      return [];
  }
}
function available(connector: Connector, config?: Config): readonly MessagingOperation[] {
  if (hasDirectMessagingProvider(connector)) return direct[connector];
  if (!GATEWAY_CONNECTOR_EXTENSION_CATALOG.some((c) => c.id === connector)) return [];
  const extras =
    config?.id === connector
      ? (Object.keys(actions) as MessagingOperation[]).filter((key) => bridgeSupports(config, key))
      : [];
  return [
    ...new Set([...common, ...(config?.id === connector ? nativeBridgeActions(config) : []), ...extras]),
  ];
}
const cache = new Map<string, { spec: MessagingActionSpec; validator: z.ZodType<Record<string, unknown>> }>();
function resolve(connector: Connector, key: MessagingOperation) {
  const k = connector + ':' + key;
  const found = cache.get(k);
  if (found) return found;
  const { risk, description, fields, targetRequired } = actions[key];
  const validator = z.strictObject(fields);
  const { $schema: _draft, ...schema } = z.toJSONSchema(validator, { target: 'draft-7' });
  const inputSchema: Record<string, unknown> = schema;
  if (key.startsWith('send_')) inputSchema.oneOf = [{ required: ['filePath'] }, { required: ['base64'] }];
  const spec: MessagingActionSpec = {
    connector,
    action: key,
    description,
    risk,
    targetRequired,
    inputSchema,
  };
  const item = { spec, validator };
  cache.set(k, item);
  return item;
}

export function listMessagingActions(connector: Connector, config?: Config): MessagingActionSpec[] {
  return available(connector, config).map((key) => resolve(connector, key).spec);
}

export function validateMessagingArgs(
  connector: Connector,
  actionName: string,
  args: unknown,
  config?: Config,
): Record<string, unknown> {
  const key = available(connector, config).find((a) => a === actionName);
  if (!key)
    throw Error(
      'This action is unavailable on the selected messaging connection. Check its supported actions.',
    );
  const checked = resolve(connector, key).validator.safeParse(args ?? {});
  if (!checked.success) {
    const problems = checked.error.issues
      .slice(0, 3)
      .map((e) => 'args.' + e.path.join('.') + ' ' + e.message);
    throw Error('Invalid messaging arguments. ' + problems.join('. '));
  }
  if (key.startsWith('send_')) {
    const { filePath, base64, name } = checked.data;
    if (Boolean(filePath) === Boolean(base64)) throw Error('Provide exactly one of filePath or base64.');
    if (name === '.' || name === '..') throw Error('Provide a filename, without a path.');
    if (typeof base64 === 'string') {
      decodeMedia(base64);
      const mimeType = String(checked.data.mimeType ?? '');
      if (key === 'send_image' && !mimeType.startsWith('image/')) throw Error('Provide an image MIME type.');
      if (key === 'send_voice' && !mimeType.startsWith('audio/')) throw Error('Provide an audio MIME type.');
    }
  }
  return checked.data;
}
export function decodeMedia(base64: string) {
  if (!base64 || base64.length > 1398104 || !/^[a-z0-9+/]+={0,2}$/i.test(base64))
    throw Error('Provide a valid base64 attachment up to 1 MiB.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > 1024 * 1024 || bytes.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, ''))
    throw Error('Provide a valid base64 attachment up to 1 MiB.');
  return bytes;
}
