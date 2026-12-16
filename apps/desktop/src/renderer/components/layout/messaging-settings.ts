import { isMessagingSecretKey as secretKey } from '@accomplish/shared';
import type {
  GatewayConnectorExtensionConfigInput,
  GatewayConnectorExtensionId as Provider,
  GatewayConnectorExtensionState as Entry,
  GatewayConnectorRuntimeDiscoveryItem as Target,
  MessagingContact,
  MessagingTargetKind,
} from '@accomplish/shared';
import {
  BRIDGE_GATEWAY_RUNTIME_CONNECTOR_IDS,
  CONNECTOR_METADATA_TEMPLATE_BY_ID,
  formatAllowlist,
  parseAllowlist,
  parseTruthy,
} from './SettingsDialog.shared';

export const nativeBot = (provider: string) => provider === 'telegram' || provider === 'discord';
export const bridgeConnector = (provider: string) => BRIDGE_GATEWAY_RUNTIME_CONNECTOR_IDS.has(provider);
export function externalBridge(id: Provider, url: string) {
  return (
    bridgeConnector(id) && !!url.trim() && !/^http:\/\/(?:127\.0\.0\.1|localhost):9231\/?$/i.test(url.trim())
  );
}

export const masked = '••••••••';
export { secretKey };
export const targetNames: Record<MessagingTargetKind, string> = {
  dm: 'Direct message',
  group: 'Group',
  channel: 'Channel',
};
export const targetKind = (kind: Target['kind']): MessagingTargetKind =>
  kind === 'dm' || kind === 'group' ? kind : 'channel';

type Guide = { token: string; instructions: string; poll?: string; address?: string; options?: string[] };
const worker = (name: string, provider: string): Guide => ({
  token: name + ' worker token',
  instructions:
    'Start your ' +
    name +
    ' messaging worker. Enter its API address and configure delivery of incoming messages to the webhook below.',
  options: [provider + '_api_base_url', provider + '_sender', provider + '_webhook_token'],
});
export const guides: Record<Provider, Guide> = {
  discord: {
    token: 'Discord bot token',
    instructions:
      'Create a bot in the Discord developer portal, enable message content and invite it to the server. Give it permission to read and send messages in the intended channels.',
  },
  telegram: {
    token: 'Telegram bot token',
    instructions:
      'Create a bot with BotFather. Start a private chat with the bot or invite it to your group. Use your numeric Telegram user ID for direct message access.',
  },
  slack: {
    token: 'Slack bot token',
    instructions:
      'Install the bot in your workspace and invite it to the channels you want. Grant channel history and posting access. Choose monitored conversations in Access.',
    poll: 'channels',
  },
  googlechat: {
    token: 'Google OAuth bearer token',
    instructions:
      'Connect an identity with access to the required spaces and messages. Set the space IDs in Access. Replace an expired bearer token here.',
    poll: 'spaces',
  },
  msteams: {
    token: 'Microsoft Graph bearer token',
    instructions:
      'Use an account that can read and post to the intended chats. Select chat IDs in Access and replace an expired bearer token here.',
    poll: 'chat_ids',
    options: ['bot_user_id'],
  },
  matrix: {
    token: 'Matrix access token',
    instructions:
      'Use a Matrix account that has joined your rooms. Enter the homeserver address and choose rooms to monitor in Access.',
    poll: 'rooms',
    address: 'Matrix homeserver URL',
  },
  mattermost: {
    token: 'Mattermost access token',
    instructions:
      'Enter the server address and a personal access token. Select the channels this account can read in Access.',
    poll: 'channels',
    address: 'Mattermost server URL',
  },
  whatsapp: {
    token: 'WhatsApp Cloud API access token',
    instructions:
      'Use a connected WhatsApp Business phone number and configure its incoming webhook in the Meta app. Use the same verification token at both ends.',
    options: [
      'whatsapp_phone_number_id',
      'whatsapp_verify_token',
      'whatsapp_app_secret',
      'whatsapp_api_version',
    ],
  },
  line: {
    token: 'LINE channel access token',
    instructions:
      'Enable messaging for your LINE channel. Set its channel secret for incoming signature checks and register the webhook below.',
    options: ['line_channel_secret'],
  },
  signal: {
    token: 'Signal provider token',
    instructions:
      'Connect a Signal provider service. Enter your registered sending number and configure webhook forwarding for incoming messages.',
    options: ['signal_sender', 'signal_provider_base_url', 'signal_webhook_token'],
  },
  bluebubbles: worker('BlueBubbles', 'bluebubbles'),
  imessage: worker('iMessage', 'imessage'),
  'nextcloud-talk': {
    token: 'Nextcloud app password or token',
    instructions:
      'Use a Nextcloud account with access to the Talk rooms and configure incoming webhook delivery.',
    options: ['nextcloud_api_base_url', 'nextcloud_username', 'nextcloud_webhook_token'],
  },
  nostr: worker('Nostr', 'nostr'),
  tlon: worker('Tlon / Urbit', 'tlon'),
  zalo: worker('Zalo OA', 'zalo'),
  zalouser: worker('Zalo User', 'zalouser'),
};

export const fieldLabels: Record<string, string> = {
  bot_user_id: 'Bot user ID',
  whatsapp_phone_number_id: 'Phone number ID',
  whatsapp_verify_token: 'Webhook verification token',
  whatsapp_app_secret: 'Meta app secret',
  whatsapp_api_version: 'API version',
  line_channel_secret: 'Channel secret',
  signal_sender: 'Sending phone number',
  nextcloud_username: 'Username',
};
export function optionLabel(key: string) {
  if (fieldLabels[key]) return fieldLabels[key];
  if (key.endsWith('_base_url')) return 'Provider API address';
  if (key.endsWith('_webhook_token')) return 'Webhook token';
  if (key.endsWith('_sender')) return 'Sender or account';
  return key;
}

export const splitIds = (text: string) => [...new Set(parseAllowlist(text))];
export const idsWith = (text: string, id: string) => formatAllowlist([...new Set([...splitIds(text), id])]);
export const recipient = (contact: MessagingContact) => targetNames[contact.kind] + ' · ' + contact.id;
const aliases = ['dm_allowlist', 'channel_allowlist', 'guild_allowlist', 'group_allowlist'];
function managedKeys(provider: Provider) {
  const { options, poll } = guides[provider];
  return new Set([
    'require_mention',
    'command_prefix',
    'poll_interval_ms',
    ...(options ?? []),
    ...(poll ? [poll] : []),
    ...(nativeBot(provider) ? ['dm_policy', 'allow_dms', 'receive_attachments', ...aliases] : []),
  ]);
}

export function editSettings(entry: Entry) {
  const {
    definition: { id },
    config: c,
  } = entry;
  const guide = guides[id];
  const native = nativeBot(id);
  const metadata = c.metadata ?? {};
  const reserved = managedKeys(id);
  const options = Object.fromEntries(
    Object.entries(metadata).filter(([k]) => reserved.has(k) || secretKey(k)),
  );
  const extra = Object.entries(metadata)
    .filter(([k]) => !reserved.has(k) && !secretKey(k))
    .map(([k, v]) => k + '=' + v)
    .join('\n');
  const list = (name: string, values?: string[]) =>
    formatAllowlist(native && !values?.length && metadata[name] ? splitIds(metadata[name]) : values);
  const storedPolicy = metadata.dm_policy?.trim().toLowerCase();
  const dmPolicy =
    c.accessPolicyMode === 'disabled' || storedPolicy === 'disabled' || !parseTruthy(metadata.allow_dms, true)
      ? 'disabled'
      : storedPolicy === 'open'
        ? 'open'
        : 'pairing';
  return {
    enabled: c.enabled,
    name: c.name ?? '',
    agentId: c.agentId ?? '',
    accountId: c.accountId ?? '',
    bridgeUrl: c.bridgeUrl ?? '',
    notes: c.notes ?? '',
    autoBindRouting: c.autoBindRouting !== false,
    recordObservedIds: c.recordObservedIds !== false,
    users: list('dm_allowlist', c.allowedUserIds),
    groups: list(id === 'discord' ? 'guild_allowlist' : 'group_allowlist', c.allowedGroupIds),
    channels: list('channel_allowlist', c.allowedChannelIds),
    accounts: formatAllowlist(c.allowedAccountIds),
    mode: c.accessPolicyMode ?? 'open',
    dmPolicy,
    options,
    extra,
    pollTargets: guide.poll ? (metadata[guide.poll] ?? '') : '',
    prefix: metadata.command_prefix || (id === 'telegram' ? '/desk' : '!desk'),
    mention: parseTruthy(metadata.require_mention, native || id === 'slack'),
    interval: metadata.poll_interval_ms ?? '',
    receiveAttachments: parseTruthy(metadata.receive_attachments, false),
    contacts: c.contacts ?? [],
    defaultRecipient: c.defaultRecipient ?? '',
    notifications: c.notifications ?? 'away',
    accessByAgent: c.accessByAgent ?? {},
    allowedActionsByAgent: c.allowedActionsByAgent ?? {},
  };
}
export type Form = ReturnType<typeof editSettings>;
export type Change = (patch: Partial<Form>) => void;
export function templateFor(id: Provider) {
  const reserved = managedKeys(id);
  return Object.fromEntries(
    (CONNECTOR_METADATA_TEMPLATE_BY_ID[id]?.lines ?? []).filter(
      ([key]) => !reserved.has(key) && !secretKey(key),
    ),
  );
}
export function parseOptions(id: Provider, value: string) {
  const reserved = managedKeys(id);
  const pairs = new Map<string, string>();
  for (const line of value.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const sep = line.indexOf('=');
    const name = line.slice(0, sep).trim();
    if (sep < 1 || !/^[a-z0-9._-]{1,64}$/i.test(name) || Object.hasOwn(Object.prototype, name))
      throw Error('Use one setting per line in key=value format.');
    if (reserved.has(name.toLowerCase()))
      throw Error('Use the dedicated Setup or Access field for ' + name + '.');
    if (secretKey(name)) throw Error('Use a private field for ' + name + ' so its value stays hidden.');
    if (pairs.has(name)) throw Error('Remove the duplicate setting for ' + name + '.');
    const data = line.slice(sep + 1).trim();
    if (data) pairs.set(name, data);
  }
  return Object.fromEntries(pairs);
}

export function buildConfig(entry: Entry, form: Form): GatewayConnectorExtensionConfigInput {
  const { id } = entry.definition;
  const guide = guides[id];
  const native = nativeBot(id);
  const metadata = parseOptions(id, form.extra);
  const options = new Set([...(guide.options ?? []), ...Object.keys(form.options).filter(secretKey)]);
  for (const key of options) {
    const value = form.options[key]?.trim();
    if (value) metadata[key] = value;
  }
  if (form.prefix.trim()) metadata.command_prefix = form.prefix.trim();
  if (!native && form.interval.trim()) {
    const interval = Number(form.interval);
    if (!Number.isInteger(interval) || interval < 1000 || interval > 60000)
      throw Error('Choose a polling interval from 1,000 to 60,000 milliseconds.');
    metadata.poll_interval_ms = String(interval);
  }
  metadata.require_mention = String(form.mention);
  if (guide.poll && form.pollTargets.trim()) metadata[guide.poll] = splitIds(form.pollTargets).join(',');
  if (native) {
    metadata.receive_attachments = String(form.receiveAttachments);
    metadata.dm_policy = form.dmPolicy;
    metadata.allow_dms = String(form.dmPolicy !== 'disabled');
  }
  const users = splitIds(form.users),
    groups = splitIds(form.groups),
    channels = splitIds(form.channels),
    accounts = splitIds(form.accounts);
  if (
    form.enabled &&
    !native &&
    form.mode === 'allowlist' &&
    !users.length &&
    !groups.length &&
    !channels.length
  ) {
    throw Error(
      'Add at least one allowed user, group or channel in Access or choose a different access policy.',
    );
  }
  const contacts = form.contacts.map(({ name, id, kind }) => ({ name: name.trim(), id: id.trim(), kind }));
  const names = new Set(contacts.map((c) => c.name.toLowerCase()));
  if (contacts.some((c) => !c.name || !c.id) || names.size !== contacts.length)
    throw Error('Give every contact a unique name and a recipient ID.');
  if (form.defaultRecipient && !contacts.some((c) => c.name === form.defaultRecipient))
    throw Error('Choose a valid default recipient in Contacts.');
  return {
    id,
    instanceId: entry.config.instanceId,
    name: form.name.trim(),
    enabled: form.enabled,
    agentId: form.agentId,
    accountId: form.accountId.trim(),
    bridgeUrl: form.bridgeUrl.trim(),
    notes: form.notes.trim(),
    autoBindRouting: form.autoBindRouting,
    recordObservedIds: form.recordObservedIds,
    accessPolicyMode: native
      ? form.dmPolicy === 'disabled'
        ? 'disabled'
        : form.mode === 'allowlist'
          ? 'allowlist'
          : 'open'
      : form.mode,
    allowedUserIds: users,
    allowedChannelIds: channels,
    allowedGroupIds: groups,
    allowedAccountIds: accounts,
    metadata,
    contacts,
    defaultRecipient: form.defaultRecipient,
    notifications: form.notifications,
    accessByAgent: form.accessByAgent,
    allowedActionsByAgent: form.allowedActionsByAgent,
  };
}
