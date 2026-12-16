import { bounded, providerUrl } from './messaging-transport';
import { randomUUID } from 'crypto';
import type {
  DiscordConnectorConfig,
  GatewayConnectorExtensionConfig,
  GatewayConnectorExtensionId,
  GatewayConnectorRuntimeDiscoveryItem,
  GatewayConnectorRuntimeStatus,
  GatewayConnectorRuntimeTestResult,
  TelegramConnectorConfig,
} from '@accomplish/shared';
import { startAgentEngineTask } from '../runtime/agent-engine';
import { AsyncLocalStorage } from 'node:async_hooks';
import { lastMessagingCursor, saveMessagingCursor, receiveMessagingEvent } from './messaging-inbound';
import { isMessagingDecision } from './messaging-permissions';
import { readMessagingReply } from './messaging-reply-context';
import { resolveGatewayRoute } from './gateway-routing';
import { getTask } from '../store/taskHistory';
import { resolveMessagingTurn, latestMessagingAnswer } from './messaging-conversation';
import { getDiscordToken, getGatewayConnectorSecret, getTelegramToken } from '../store/secureStorage';
import {
  getGatewayConnectorRuntimeKey,
  getGatewayConnectorExtensionConfig,
  listGatewayConnectorExtensionConfigs,
  resolveGatewayConnectorExtensionConfig,
} from '../store/gatewayConnectorExtensions';
import { summarizeConnectorDeliveryHealth } from '../store/connectorDeliveries';
import {
  getGatewayConnectorDiscovery,
  recordGatewayConnectorObservation,
} from '../store/gatewayConnectorDiscovery';
import { getGatewayConfig } from '../store/gatewayConfig';
import {
  listDiscordRuntimeChannels,
  getDiscordStatus,
  getDiscordTokenSet,
  startDiscordConnector,
  stopDiscordConnector,
} from './discord-connector';
import {
  getTelegramStatus,
  getTelegramTokenSet,
  startTelegramConnector,
  stopTelegramConnector,
} from './telegram-connector';
import { getConnectorBridgeRuntimeBaseUrl } from './connector-bridge-runtime';
import { stripReasoningForExternalReply } from '../runtime/task-message-reasoning';
import {
  createConnectorDelivery,
  filterConnectorDeliveryText,
  sendConnectorDeliveryChunks,
} from './connector-delivery';

type NativeManagedConnectorId = 'discord' | 'telegram';

type DirectManagedConnectorId = 'slack' | 'matrix' | 'msteams' | 'mattermost' | 'googlechat';

type BridgeManagedConnectorId =
  | 'signal'
  | 'whatsapp'
  | 'line'
  | 'bluebubbles'
  | 'imessage'
  | 'nextcloud-talk'
  | 'nostr'
  | 'tlon'
  | 'zalo'
  | 'zalouser';

type ManagedConnectorId = NativeManagedConnectorId | DirectManagedConnectorId | BridgeManagedConnectorId;

type ConnectorPeerKind = 'dm' | 'group' | 'channel';

type ConnectorAccessIdentity = {
  accountId: string;
  peerKind: ConnectorPeerKind;
  peerId: string;
  userId?: string;
  verifiedDm?: boolean;
  groupId?: string;
  channelId?: string;
};

type BridgeEventResult = {
  content: string;
  hasMention: boolean;
  hasPrefix: boolean;
};

interface ManagedRuntimeHandle {
  timer: NodeJS.Timeout | null;
  polling: boolean;
  startedAt: number;
  direct: Map<string, boolean>;
  slack?: {
    channelCursorTs: Map<string, string>;
    botUserId?: string;
    teamId?: string;
  };
  matrix?: {
    since?: string;
    selfUserId?: string;
    directRooms?: Set<string>;
  };
  msteams?: {
    chatCursorAt: Map<string, string>;
    selfUserId?: string;
  };
  mattermost?: {
    channelCursorMs: Map<string, number>;
    selfUserId?: string;
    teamId?: string;
  };
  googlechat?: {
    spaceCursorAt: Map<string, string>;
    selfUserName?: string;
    sent: Set<string>;
  };
  bridge?: {
    cursor?: string;
  };
}

const NATIVE_MANAGED_CONNECTOR_IDS: readonly NativeManagedConnectorId[] = ['discord', 'telegram'];

const DIRECT_MANAGED_CONNECTOR_IDS: readonly DirectManagedConnectorId[] = [
  'slack',
  'matrix',
  'msteams',
  'mattermost',
  'googlechat',
];

const BRIDGE_MANAGED_CONNECTOR_IDS: readonly BridgeManagedConnectorId[] = [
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
];

const MANAGED_CONNECTOR_IDS: ManagedConnectorId[] = [
  ...NATIVE_MANAGED_CONNECTOR_IDS,
  ...DIRECT_MANAGED_CONNECTOR_IDS,
  ...BRIDGE_MANAGED_CONNECTOR_IDS,
];
const runtimeHandles = new Map<string, ManagedRuntimeHandle>();
const runtimeStatuses = new Map<string, GatewayConnectorRuntimeStatus>();
const connectorRuntimeContext = new AsyncLocalStorage<{
  connectorId: ManagedConnectorId;
  runtimeKey: string;
  instanceId: string;
  handle?: ManagedRuntimeHandle;
}>();

function isManagedConnectorId(
  connectorId: GatewayConnectorExtensionId | string,
): connectorId is ManagedConnectorId {
  return MANAGED_CONNECTOR_IDS.includes(connectorId as ManagedConnectorId);
}

function isBridgeManagedConnectorId(
  connectorId: ManagedConnectorId,
): connectorId is BridgeManagedConnectorId {
  return BRIDGE_MANAGED_CONNECTOR_IDS.includes(connectorId as BridgeManagedConnectorId);
}

function resolveRuntimeMode(connectorId: ManagedConnectorId): GatewayConnectorRuntimeStatus['mode'] {
  if (connectorId === 'discord' || connectorId === 'telegram') {
    return 'native';
  }
  if (isBridgeManagedConnectorId(connectorId)) {
    return 'external-bridge';
  }
  return 'first-party';
}

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeToken(value: string | undefined | null): string {
  return (value ?? '').trim();
}

function normalizeLower(value: string | undefined | null): string {
  return normalizeToken(value).toLowerCase();
}

function getManagedConnectorSplitLimit(connectorId: ManagedConnectorId): number {
  if (connectorId === 'discord') return 1900;
  if (connectorId === 'slack') return 38000;
  if (connectorId === 'msteams') return 3500;
  return 3900;
}

function filterPublicReplyText(text: string): string {
  const filtered = filterConnectorDeliveryText(stripReasoningForExternalReply(text));
  if (filtered.reason === 'silence-directive') return '[silent]';
  return filtered.silenced ? '' : filtered.text;
}

function parseCsvList(value: string | undefined): string[] {
  return (value ?? '')
    .split(/[\n,\s]+/g)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function getMetadata(config: GatewayConnectorExtensionConfig, key: string): string | undefined {
  if (!config.metadata) return undefined;
  const target = key.toLowerCase();
  for (const [entryKey, entryValue] of Object.entries(config.metadata)) {
    if (entryKey.toLowerCase() === target) return entryValue;
  }
  return undefined;
}

function getMetadataBoolean(
  config: GatewayConnectorExtensionConfig,
  key: string,
  fallback: boolean,
): boolean {
  const raw = normalizeLower(getMetadata(config, key));
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true;
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false;
  return fallback;
}

function getMetadataNumber(
  config: GatewayConnectorExtensionConfig,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = Number(getMetadata(config, key));
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function resolveRuntimeAccountId(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  fallback?: string,
): string {
  return (
    normalizeToken(config.accountId) ||
    normalizeToken(fallback) ||
    normalizeToken(config.instanceId) ||
    connectorId
  );
}

export function evaluateConnectorAccessPolicy(
  config: GatewayConnectorExtensionConfig,
  identity: ConnectorAccessIdentity,
): string | null {
  const { accountId, userId, peerId, peerKind } = identity;
  if (!peerId || peerId === 'unknown') return 'Sender or conversation missing.';
  const groupId = identity.groupId || (peerKind === 'group' ? peerId : undefined);
  const channelId = identity.channelId || (peerKind === 'channel' ? peerId : undefined);
  const {
    allowedAccountIds: accounts,
    allowedUserIds: users,
    allowedChannelIds: channels,
    allowedGroupIds: groups,
  } = config;
  if (accounts?.length && !accounts.includes(accountId)) return 'Account not allowed.';
  if (peerKind === 'dm' && config.accessPolicyMode === 'disabled') return 'Direct messages are disabled.';
  if (users?.length && (!userId || !users.includes(userId))) return 'Sender not allowed.';
  if (groups?.length && groupId && !groups.includes(groupId)) return 'Group not allowed.';
  const channelAllowed =
    channelId &&
    (channels?.includes(channelId) ||
      (config.id === 'googlechat' && channels?.includes(channelId.replace(/^spaces\//, ''))));
  if (channels?.length && channelId && !channelAllowed) return 'Channel not allowed.';
  if (config.accessPolicyMode === 'allowlist') {
    // Matching the receiving account never authorizes an arbitrary sender.
    const allowed = users?.length || (groupId && groups?.length) || (channelId && channels?.length);
    if (!allowed) return 'No user, group or channel allowlist matched this message.';
  }
  return null;
}

function shouldRecordConnectorObservation(config: GatewayConnectorExtensionConfig): boolean {
  const gatewayConfig = getGatewayConfig();
  if (gatewayConfig.recordConnectorDiscovery === false) return false;
  if (config.recordObservedIds === false) return false;
  return true;
}

function recordConnectorObservation(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  identity: ConnectorAccessIdentity,
): void {
  if (!shouldRecordConnectorObservation(config)) return;
  const context = getRuntimeContext(connectorId);
  recordGatewayConnectorObservation({
    connectorId,
    instanceId: context.instanceId,
    accountId: identity.accountId,
    userId: identity.userId || (identity.peerKind === 'dm' ? identity.peerId : undefined),
    groupId: identity.groupId || (identity.peerKind === 'group' ? identity.peerId : undefined),
    channelId: identity.channelId || (identity.peerKind === 'channel' ? identity.peerId : undefined),
  });
}

function shouldProcessInboundConnectorMessage(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  identity: ConnectorAccessIdentity,
): boolean {
  recordConnectorObservation(connectorId, config, identity);
  const deniedReason = evaluateConnectorAccessPolicy(config, identity);
  if (!deniedReason) return true;
  setRuntimeStatus(connectorId, {
    detail: `Skipping blocked message: ${deniedReason}`,
  });
  return false;
}

function getConnectorChannels(config: GatewayConnectorExtensionConfig, metadataKey: string): string[] {
  const metadataChannels = parseCsvList(getMetadata(config, metadataKey));
  if (metadataChannels.length > 0) return metadataChannels;
  return config.allowedChannelIds ?? [];
}

function formatPrompt(source: string, location: string, author: string, content: string): string {
  return `[${source} ${location}] From ${author}\n\n${content}`;
}

function extractPromptBody(prompt: string): string {
  const marker = '\n\n';
  const index = prompt.indexOf(marker);
  if (index < 0) return prompt.trim();
  return prompt.slice(index + marker.length).trim();
}

function pickTaskResponseText(resultStatus: string, taskId: string, agentId: string): string {
  const stored = getTask(taskId, agentId);
  const lastAssistant = latestMessagingAnswer(stored?.messages);
  if (lastAssistant) {
    const publicContent = filterPublicReplyText(lastAssistant);
    if (publicContent) return publicContent;
  }
  if (resultStatus === 'error')
    return 'I hit an error while running that task. Check Open Deskmate for details.';
  return resultStatus === 'interrupted'
    ? 'Task interrupted.'
    : 'No final reply is available. Review the task in OpenDeskMate.';
}

function getRuntimeContext(connectorId: ManagedConnectorId): { runtimeKey: string; instanceId: string } {
  const scope = connectorRuntimeContext.getStore();
  if (scope?.handle && runtimeHandles.get(scope.runtimeKey) !== scope.handle)
    throw Error('This connector has restarted.');
  return scope?.connectorId === connectorId
    ? scope
    : {
        runtimeKey: connectorId,
        instanceId: 'default',
      };
}

async function withRuntimeContext<T>(
  connectorId: ManagedConnectorId,
  runtimeKey: string,
  instanceId: string,
  fn: () => Promise<T>,
): Promise<T> {
  return connectorRuntimeContext.run({ connectorId, runtimeKey, instanceId }, fn);
}

function getHandle(connectorId: ManagedConnectorId): ManagedRuntimeHandle {
  const context = getRuntimeContext(connectorId);
  const existing = runtimeHandles.get(context.runtimeKey);
  if (existing) return existing;
  const created: ManagedRuntimeHandle = {
    timer: null,
    polling: false,
    startedAt: Date.now(),
    direct: new Map(),
    slack: connectorId === 'slack' ? { channelCursorTs: new Map<string, string>() } : undefined,
    matrix: connectorId === 'matrix' ? {} : undefined,
    msteams: connectorId === 'msteams' ? { chatCursorAt: new Map<string, string>() } : undefined,
    mattermost: connectorId === 'mattermost' ? { channelCursorMs: new Map<string, number>() } : undefined,
    googlechat:
      connectorId === 'googlechat'
        ? { spaceCursorAt: new Map<string, string>(), sent: new Set<string>() }
        : undefined,
    bridge: isBridgeManagedConnectorId(connectorId) ? {} : undefined,
  };
  runtimeHandles.set(context.runtimeKey, created);
  const scope = connectorRuntimeContext.getStore();
  if (scope && scope.runtimeKey === context.runtimeKey) scope.handle = created;
  return created;
}

function setRuntimeStatus(
  connectorId: ManagedConnectorId,
  patch: Partial<GatewayConnectorRuntimeStatus>,
): GatewayConnectorRuntimeStatus {
  const context = getRuntimeContext(connectorId);
  const previous = runtimeStatuses.get(context.runtimeKey);
  const next: GatewayConnectorRuntimeStatus = {
    connectorId,
    instanceId: context.instanceId,
    runtimeKey: context.runtimeKey,
    configured: previous?.configured ?? false,
    running: previous?.running ?? false,
    ...previous,
    mode: resolveRuntimeMode(connectorId),
    ...patch,
  };
  next.deliveryHealth = summarizeConnectorDeliveryHealth({
    connectorId,
    connectorInstanceId: context.instanceId,
  });
  runtimeStatuses.set(context.runtimeKey, next);
  return next;
}

function stopRuntimeTimer(runtimeKey: string): void {
  const handle = runtimeHandles.get(runtimeKey);
  if (handle?.timer) clearInterval(handle.timer);
  runtimeHandles.delete(runtimeKey);
}

function syncDiscordRuntimeStatus(runtimeKey?: string): void {
  const status = getDiscordStatus(runtimeKey);
  setRuntimeStatus('discord', {
    configured: status.configured,
    running: status.running,
    accountId: status.botUser?.id,
    botUserId: status.botUser?.id,
    lastStartAt: status.lastStartAt,
    lastError: status.lastError,
    detail: status.running ? 'Discord gateway runtime active.' : status.lastError || 'Discord runtime idle.',
  });
}

function syncTelegramRuntimeStatus(runtimeKey?: string): void {
  const status = getTelegramStatus(runtimeKey);
  setRuntimeStatus('telegram', {
    configured: status.configured,
    running: status.running,
    accountId: status.botUser?.id,
    botUserId: status.botUser?.id,
    lastStartAt: status.lastStartAt,
    lastError: status.lastError,
    detail: status.running
      ? 'Telegram gateway runtime active.'
      : status.lastError || 'Telegram runtime idle.',
  });
}

function runConnectorTask(params: {
  connectorId: ManagedConnectorId;
  config: GatewayConnectorExtensionConfig;
  token: string;
  identity: ConnectorAccessIdentity;
  prompt: string;
  taskSeed: string;
  teamId?: string;
  /** Existing routing may start a new thread for this message. Only match an earlier provider thread. */
  threadId?: string;
  parentThreadId?: string;
  replyToId?: string;
  receivedAt?: number;
  reply: (text: string) => Promise<void>;
}): void {
  const { connectorId, config, identity } = params;
  const { accountId, peerKind, peerId } = identity;
  const runtime = getRuntimeContext(connectorId);
  const handle = getHandle(connectorId);
  const selectRoute = () =>
    resolveGatewayRoute({
      credentialScope: JSON.stringify([config.bridgeUrl || '', params.token]),
      channel: connectorId,
      accountId,
      peer: { kind: peerKind, id: peerId },
      connectorAgentId: config.agentId,
      connectorInstanceId: runtime.instanceId,
      teamId: params.teamId,
      threadId: params.threadId,
    });
  const route = selectRoute();
  const current = () => {
    if (runtimeHandles.get(runtime.runtimeKey) !== handle) return false;
    const saved = getGatewayConnectorExtensionConfig(connectorId, runtime.instanceId);
    return (
      saved.enabled && saved.updatedAt === config.updatedAt && selectRoute().sessionKey === route.sessionKey
    );
  };
  const reply = async (text: string) => {
    if (!current()) throw Error('This messaging connection changed.');
    await params.reply(text);
  };
  // Capture before the queue can admit a later outbound message. An approval is
  // handled by the active task and must not consume the next conversational reply.
  const text = extractPromptBody(params.prompt);
  const reference =
    isMessagingDecision(text) || (peerKind === 'dm' && identity.verifiedDm === false && !params.replyToId)
      ? undefined
      : readMessagingReply({
          config,
          token: params.token,
          targetId: peerId,
          targetKind: peerKind,
          senderId: identity.userId,
          replyToId: params.replyToId,
          threadId: params.replyToId === undefined ? params.parentThreadId : undefined,
          receivedAt: params.receivedAt,
        });
  const status = receiveMessagingEvent({
    runtimeKey: runtime.runtimeKey,
    connector: connectorId,
    account: accountId,
    peer: peerId,
    sender: identity.userId || '',
    session: route.sessionKey,
    messageId: params.taskSeed,
    text,
    trustedDm:
      peerKind === 'dm' &&
      identity.verifiedDm !== false &&
      !!identity.userId &&
      !!config.allowedUserIds?.includes(identity.userId),
    current,
    reply,
    onError: (reason) => {
      if (runtimeHandles.get(runtime.runtimeKey) === handle)
        connectorRuntimeContext.run({ connectorId, ...runtime, handle }, () =>
          setRuntimeStatus(connectorId, { lastError: reason }),
        );
    },
    resolveTurn: (eventTaskId) => resolveMessagingTurn(route, eventTaskId),
    run: async (taskId, turn) => {
      const { completion } = await startAgentEngineTask(
        {
          prompt: params.prompt,
          taskId,
          agentId: route.agentId,
          sessionId: turn?.sessionId,
          systemPromptAppend:
            'Reply to the sender in this conversation. Your final text is delivered automatically. Never send a duplicate using a messaging tool.',
        },
        {
          source: 'gateway',
          continueMessagingTask: turn?.continuing,
          messagingReply: reference?.context,
          sessionKey: route.sessionKey,
          route: {
            channel: route.channel,
            accountId: route.accountId,
            connectorInstanceId: runtime.instanceId,
            peerKind,
            peerId,
          },
        },
      );
      reference?.consume(taskId);
      const result = await completion;
      if (!current()) return;
      const text = pickTaskResponseText(result.status, taskId, route.agentId);
      const delivery = createConnectorDelivery({
        connectorId,
        connectorInstanceId: runtime.instanceId,
        accountId,
        targetId: peerId,
        targetKind: peerKind,
        direction: 'reply',
        text,
        splitLimit: getManagedConnectorSplitLimit(connectorId),
        taskId,
        threadId: route.sessionKey,
        metadata: {
          routeChannel: connectorId,
          ...(params.threadId ? { providerThreadId: params.threadId } : {}),
        },
      });
      if (!delivery.silenced) await sendConnectorDeliveryChunks(delivery.record.id, delivery.chunks, reply);
    },
  });
  if (status === 'busy') throw Error('Messaging queue is full. Intake will retry on the next poll.');
}

async function readConnectorResponse(response: Response, provider: string): Promise<Record<string, any>> {
  // Never surface remote error bodies. Some providers echo URL credentials.
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(
      provider +
        ' request failed (HTTP ' +
        response.status +
        '). Check the account, permissions and targets.',
    );
  }
  const bytes = await bounded(response, 8 * 1024 * 1024);
  let data;
  try {
    data = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw Error(provider + ' did not return JSON. Check the configured server.');
  }
  if (!data || typeof data !== 'object' || data.ok === false || (provider === 'Slack' && data.ok !== true))
    throw Error(
      provider + ' returned an invalid response or rejected the request. Check credentials and scopes.',
    );
  return data;
}

async function slackApi(
  token: string,
  method: string,
  init?: {
    query?: Record<string, string | undefined>;
    body?: unknown;
  },
): Promise<Record<string, any>> {
  const url = new URL(`https://slack.com/api/${method}`);
  for (const [key, value] of Object.entries(init?.query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  const response = await fetch(url.toString(), {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    method: init?.body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return readConnectorResponse(response, 'Slack');
}

function isNewerTimestamp(a: string | undefined, b: string | undefined): boolean {
  if (!a) return false;
  if (!b) return true;
  const aNum = Number(a);
  const bNum = Number(b);
  if (Number.isFinite(aNum) && Number.isFinite(bNum)) return aNum > bNum;
  return a > b;
}

async function pollSlack(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  token: string,
): Promise<void> {
  const handle = getHandle(connectorId);
  const slackState = handle.slack!;
  if (!slackState.botUserId || !slackState.teamId) {
    const auth = await slackApi(token, 'auth.test');
    slackState.botUserId = normalizeToken(String(auth.user_id ?? ''));
    slackState.teamId = normalizeToken(String(auth.team_id ?? '')) || 'slack';
    setRuntimeStatus(connectorId, {
      botUserId: slackState.botUserId,
      accountId: resolveRuntimeAccountId(connectorId, config, slackState.teamId),
    });
  }

  const channelIds = getConnectorChannels(config, 'channels');
  if (channelIds.length === 0) {
    setRuntimeStatus(connectorId, {
      detail: 'Set Allowed channel IDs (or metadata.channels) for Slack polling.',
    });
    return;
  }

  const requireMention = getMetadataBoolean(config, 'require_mention', true);
  const prefix = normalizeToken(getMetadata(config, 'command_prefix') ?? '!desk');
  const botMention = slackState.botUserId ? `<@${slackState.botUserId}>` : '';

  for (const channelId of channelIds) {
    const checkpoint = pollCursor(config, channelId, slackState.teamId);
    const oldest =
      slackState.channelCursorTs.get(channelId) ?? checkpoint.load() ?? String(handle.startedAt / 1000);
    const history = await slackApi(token, 'conversations.history', {
      query: {
        channel: channelId,
        oldest,
        inclusive: 'false',
        limit: '30',
      },
    });
    const messages = Array.isArray(history.messages) ? (history.messages as Array<Record<string, any>>) : [];
    const sorted = messages
      .filter(
        (message) =>
          typeof message?.text === 'string' && !message?.bot_id && message?.subtype !== 'bot_message',
      )
      .sort((a, b) => Number(a.ts ?? 0) - Number(b.ts ?? 0));

    let maxTs = oldest;
    for (const message of sorted) {
      const messageTs = normalizeToken(String(message.ts ?? ''));
      if (!messageTs || !isNewerTimestamp(messageTs, oldest)) continue;
      if (isNewerTimestamp(messageTs, maxTs)) maxTs = messageTs;
      const fromUserId = normalizeToken(String(message.user ?? ''));
      if (!fromUserId || fromUserId === slackState.botUserId) continue;
      let content = normalizeToken(String(message.text ?? ''));
      if (!content) continue;
      let hasMention = false;
      if (botMention && content.includes(botMention)) {
        hasMention = true;
        content = content.split(botMention).join(' ').trim();
      }
      let hasPrefix = false;
      if (prefix && normalizeLower(content).startsWith(normalizeLower(prefix))) {
        hasPrefix = true;
        content = content.slice(prefix.length).trim();
      }
      const isDm = channelId.startsWith('D');
      if (!content) continue;
      if (!isDm && requireMention && !hasMention && !hasPrefix) continue;
      const identity: ConnectorAccessIdentity = {
        accountId: resolveRuntimeAccountId(connectorId, config, slackState.teamId || 'slack'),
        peerKind: isDm ? 'dm' : 'channel',
        peerId: channelId,
        userId: fromUserId,
        channelId,
      };
      if (!shouldProcessInboundConnectorMessage(connectorId, config, identity)) continue;
      runConnectorTask({
        connectorId,
        config,
        token,
        identity,
        teamId: slackState.teamId,
        threadId: isDm ? message.thread_ts : message.thread_ts || message.ts,
        parentThreadId: message.thread_ts !== messageTs ? message.thread_ts : undefined,
        receivedAt: Math.floor(Number(messageTs) * 1000),
        prompt: formatPrompt('Slack', channelId, fromUserId, content),
        taskSeed: `${channelId}_${messageTs}`,
        reply: async (text: string) => {
          await slackApi(token, 'chat.postMessage', {
            body: {
              channel: channelId,
              text,
              thread_ts: message.thread_ts ?? (isDm ? undefined : message.ts),
            },
          });
        },
      });
    }
    if (maxTs && maxTs !== slackState.channelCursorTs.get(channelId)) {
      checkpoint.save(maxTs);
      slackState.channelCursorTs.set(channelId, maxTs);
    }
  }
}

async function matrixApi(
  baseUrl: string,
  accessToken: string,
  method: 'GET' | 'POST' | 'PUT',
  endpoint: string,
  init?: {
    query?: Record<string, string | undefined>;
    body?: unknown;
  },
): Promise<Record<string, any>> {
  const url = providerUrl(baseUrl, endpoint);
  for (const [key, value] of Object.entries(init?.query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  const response = await fetch(url.toString(), {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return readConnectorResponse(response, 'Matrix');
}

function pollCursor(config: GatewayConnectorExtensionConfig, target: string, account?: string) {
  const { runtimeKey } = getRuntimeContext(config.id);
  const scope = resolveRuntimeAccountId(config.id, config, account);
  return {
    load: () => lastMessagingCursor(runtimeKey, scope, target),
    save: (value: string) =>
      saveMessagingCursor(getRuntimeContext(config.id).runtimeKey, scope, target, value),
  };
}

async function pollMatrix(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  accessToken: string,
): Promise<void> {
  const handle = getHandle(connectorId);
  const matrixState = handle.matrix!;
  const baseUrl = normalizeToken(config.bridgeUrl) || 'https://matrix-client.matrix.org';
  if (!matrixState.selfUserId) {
    const whoami = await matrixApi(baseUrl, accessToken, 'GET', '/_matrix/client/v3/account/whoami');
    matrixState.selfUserId = normalizeToken(String(whoami.user_id ?? ''));
    setRuntimeStatus(connectorId, {
      botUserId: matrixState.selfUserId,
      accountId: resolveRuntimeAccountId(connectorId, config, matrixState.selfUserId),
    });
  }

  const requireMention = getMetadataBoolean(config, 'require_mention', false);
  const prefix = normalizeToken(getMetadata(config, 'command_prefix') ?? '!desk');
  const roomAllowlist = getConnectorChannels(config, 'rooms');
  const checkpoint = pollCursor(config, baseUrl, matrixState.selfUserId);
  const since = matrixState.since ?? checkpoint.load();
  const sync = await matrixApi(baseUrl, accessToken, 'GET', '/_matrix/client/v3/sync', {
    query: {
      timeout: '0',
      since,
    },
  });
  const next = normalizeToken(String(sync.next_batch ?? ''));
  const direct = sync.account_data?.events?.find((event: { type: string }) => event.type === 'm.direct');
  const directMap =
    direct?.content ??
    (!matrixState.directRooms && since && matrixState.selfUserId
      ? await matrixApi(
          baseUrl,
          accessToken,
          'GET',
          '/_matrix/client/v3/user/' + encodeURIComponent(matrixState.selfUserId) + '/account_data/m.direct',
        ).catch(() => undefined)
      : undefined);
  if (directMap)
    matrixState.directRooms = new Set(
      Object.values(directMap)
        .flat()
        .filter((id): id is string => typeof id === 'string'),
    );
  matrixState.directRooms ??= new Set();
  const joinRooms = (sync.rooms?.join ?? {}) as Record<
    string,
    { timeline?: { events?: Array<Record<string, any>> } }
  >;
  const roomEntries = Object.entries(joinRooms);
  for (const [roomId, roomData] of roomEntries) {
    if (roomAllowlist.length > 0 && !roomAllowlist.includes(roomId)) continue;
    const isDm = matrixState.directRooms?.has(roomId) === true;
    let participants: string[] | undefined;
    const events = roomData.timeline?.events ?? [];
    for (const event of events) {
      const eventId = normalizeToken(String(event.event_id ?? ''));
      if (!eventId || (!since && Number(event.origin_server_ts || 0) < handle.startedAt)) continue;
      if (event.type !== 'm.room.message') continue;
      const sender = normalizeToken(String(event.sender ?? ''));
      if (!sender || sender === matrixState.selfUserId) continue;
      const msgType = normalizeToken(String(event.content?.msgtype ?? ''));
      if (msgType !== 'm.text' && msgType !== 'm.notice') continue;
      let content = normalizeToken(String(event.content?.body ?? ''));
      if (!content) continue;
      let hasMention = false;
      if (matrixState.selfUserId && content.includes(matrixState.selfUserId)) {
        hasMention = true;
      }
      let hasPrefix = false;
      if (prefix && normalizeLower(content).startsWith(normalizeLower(prefix))) {
        hasPrefix = true;
        content = content.slice(prefix.length).trim();
      }
      if (!content) continue;
      if (!isDm && requireMention && !hasMention && !hasPrefix) continue;
      if (isDm && !participants && config.allowedUserIds?.includes(sender)) {
        const members = await matrixApi(
          baseUrl,
          accessToken,
          'GET',
          '/_matrix/client/v3/rooms/' + encodeURIComponent(roomId) + '/joined_members',
        ).catch(() => undefined);
        participants = Object.keys(members?.joined ?? {});
      }
      const identity: ConnectorAccessIdentity = {
        verifiedDm:
          participants?.length === 2 &&
          participants.includes(sender) &&
          participants.includes(matrixState.selfUserId || ''),
        accountId: resolveRuntimeAccountId(connectorId, config, matrixState.selfUserId || 'matrix'),
        peerKind: isDm ? 'dm' : 'channel',
        peerId: roomId,
        userId: sender,
        channelId: roomId,
      };
      if (!shouldProcessInboundConnectorMessage(connectorId, config, identity)) continue;
      const relation = event.content?.['m.relates_to'];
      const threadId = relation?.rel_type === 'm.thread' ? relation.event_id : undefined;
      runConnectorTask({
        connectorId,
        config,
        token: accessToken,
        identity,
        threadId,
        parentThreadId: threadId,
        replyToId: relation?.is_falling_back ? undefined : relation?.['m.in_reply_to']?.event_id,
        receivedAt: Number(event.origin_server_ts) || undefined,
        prompt: formatPrompt('Matrix', roomId, sender, content),
        taskSeed: eventId,
        reply: async (text: string) => {
          await matrixApi(
            baseUrl,
            accessToken,
            'PUT',
            `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${encodeURIComponent(randomUUID())}`,
            {
              body: {
                msgtype: 'm.text',
                ...(event.content?.['m.relates_to']?.rel_type === 'm.thread'
                  ? {
                      'm.relates_to': {
                        rel_type: 'm.thread',
                        event_id: event.content['m.relates_to'].event_id,
                      },
                    }
                  : {}),
                body: text,
              },
            },
          );
        },
      });
    }
  }
  if (next && next !== matrixState.since) {
    checkpoint.save(next);
    matrixState.since = next;
  }
}

async function teamsApi(
  token: string,
  method: 'GET' | 'POST',
  endpoint: string,
  init?: { body?: unknown },
): Promise<Record<string, any>> {
  const baseUrl = 'https://graph.microsoft.com/v1.0';
  const response = await fetch(`${baseUrl}${endpoint}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return readConnectorResponse(response, 'Teams');
}

function stripHtml(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function pollTeams(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  accessToken: string,
): Promise<void> {
  const handle = getHandle(connectorId);
  const teamsState = handle.msteams!;
  if (!teamsState.selfUserId) {
    try {
      const me = await teamsApi(accessToken, 'GET', '/me');
      teamsState.selfUserId = normalizeToken(String(me.id ?? ''));
      setRuntimeStatus(connectorId, {
        botUserId: teamsState.selfUserId,
        accountId: resolveRuntimeAccountId(connectorId, config, teamsState.selfUserId),
      });
    } catch {
      const configuredBot = normalizeToken(getMetadata(config, 'bot_user_id'));
      if (configuredBot) {
        teamsState.selfUserId = configuredBot;
        setRuntimeStatus(connectorId, {
          botUserId: configuredBot,
          accountId: resolveRuntimeAccountId(connectorId, config, configuredBot),
        });
      }
    }
  }

  if (!teamsState.selfUserId)
    throw Error('Teams needs the sending account ID to avoid replying to its own messages.');
  const chatIds = getConnectorChannels(config, 'chat_ids');
  if (chatIds.length === 0) {
    setRuntimeStatus(connectorId, {
      detail: 'Set Allowed channel IDs (chat IDs) or metadata.chat_ids for Teams polling.',
    });
    return;
  }

  const requireMention = getMetadataBoolean(config, 'require_mention', false);
  const prefix = normalizeToken(getMetadata(config, 'command_prefix') ?? '!desk');
  for (const chatId of chatIds) {
    if (!handle.direct.has(chatId)) {
      const room = await teamsApi(accessToken, 'GET', '/chats/' + encodeURIComponent(chatId));
      handle.direct.set(chatId, room.chatType === 'oneOnOne');
    }
    const isDm = handle.direct.get(chatId) === true;
    const checkpoint = pollCursor(config, chatId, teamsState.selfUserId);
    const history = await teamsApi(
      accessToken,
      'GET',
      `/chats/${encodeURIComponent(chatId)}/messages?$top=30`,
    );
    const messages = Array.isArray(history.value) ? (history.value as Array<Record<string, any>>) : [];
    const sorted = messages.sort((a, b) =>
      String(a.createdDateTime ?? '').localeCompare(String(b.createdDateTime ?? '')),
    );
    const cursor =
      teamsState.chatCursorAt.get(chatId) ?? checkpoint.load() ?? new Date(handle.startedAt).toISOString();
    let nextCursor = cursor;
    for (const message of sorted) {
      const messageAt = normalizeToken(String(message.createdDateTime ?? ''));
      if (!messageAt) continue;
      if (!Number.isFinite(Date.parse(messageAt)) || Date.parse(messageAt) < Date.parse(cursor)) continue;
      if (Date.parse(messageAt) > Date.parse(nextCursor)) nextCursor = messageAt;
      const fromUserId = normalizeToken(String(message.from?.user?.id ?? ''));
      if (!fromUserId || fromUserId === teamsState.selfUserId) continue;
      let content = stripHtml(normalizeToken(String(message.body?.content ?? '')));
      if (!content) continue;
      let hasMention = false;
      if (
        teamsState.selfUserId &&
        (content.includes(teamsState.selfUserId) ||
          message.mentions?.some(
            (m: { mentioned?: { user?: { id?: string } } }) =>
              m.mentioned?.user?.id === teamsState.selfUserId,
          ))
      ) {
        hasMention = true;
      }
      let hasPrefix = false;
      if (prefix && normalizeLower(content).startsWith(normalizeLower(prefix))) {
        hasPrefix = true;
        content = content.slice(prefix.length).trim();
      }
      if (!content) continue;
      if (!isDm && requireMention && !hasMention && !hasPrefix) continue;
      const messageId = normalizeToken(String(message.id ?? messageAt));
      const identity: ConnectorAccessIdentity = {
        accountId: resolveRuntimeAccountId(connectorId, config, teamsState.selfUserId || 'msteams'),
        peerKind: isDm ? 'dm' : 'channel',
        peerId: chatId,
        userId: fromUserId,
        channelId: chatId,
      };
      if (!shouldProcessInboundConnectorMessage(connectorId, config, identity)) continue;
      runConnectorTask({
        connectorId,
        config,
        token: accessToken,
        identity,
        replyToId: message.replyToId || undefined,
        receivedAt: Date.parse(messageAt),
        prompt: formatPrompt('Teams', chatId, fromUserId, content),
        taskSeed: messageId,
        reply: async (text: string) => {
          await teamsApi(accessToken, 'POST', `/chats/${encodeURIComponent(chatId)}/messages`, {
            body: {
              body: {
                contentType: 'text',
                content: text,
              },
            },
          });
        },
      });
    }
    if (nextCursor !== teamsState.chatCursorAt.get(chatId)) {
      checkpoint.save(nextCursor);
      teamsState.chatCursorAt.set(chatId, nextCursor);
    }
  }
}

async function mattermostApi(
  baseUrl: string,
  token: string,
  method: 'GET' | 'POST',
  endpoint: string,
  init?: {
    query?: Record<string, string | number | undefined>;
    body?: unknown;
  },
): Promise<Record<string, any>> {
  const url = providerUrl(baseUrl, endpoint);
  for (const [key, value] of Object.entries(init?.query ?? {})) {
    if (value !== undefined && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  const response = await fetch(url.toString(), {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return readConnectorResponse(response, 'Mattermost');
}

async function pollMattermost(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  token: string,
): Promise<void> {
  const handle = getHandle(connectorId);
  const state = handle.mattermost!;
  const baseUrl = normalizeToken(config.bridgeUrl);
  if (!baseUrl) {
    setRuntimeStatus(connectorId, {
      detail: 'Set Bridge URL to your Mattermost server base URL (e.g. https://chat.example.com).',
    });
    return;
  }
  if (!state.selfUserId) {
    const me = await mattermostApi(baseUrl, token, 'GET', '/api/v4/users/me');
    state.selfUserId = normalizeToken(String(me.id ?? ''));
    const teams = await mattermostApi(baseUrl, token, 'GET', '/api/v4/users/me/teams');
    const firstTeam = Array.isArray(teams) && teams.length > 0 ? teams[0] : undefined;
    state.teamId = normalizeToken(String(firstTeam?.id ?? '')) || 'mattermost';
    setRuntimeStatus(connectorId, {
      botUserId: state.selfUserId,
      accountId: resolveRuntimeAccountId(connectorId, config, state.teamId || 'mattermost'),
    });
  }

  const channelIds = getConnectorChannels(config, 'channels');
  if (channelIds.length === 0) {
    setRuntimeStatus(connectorId, {
      detail: 'Set Allowed channel IDs (or metadata.channels) for Mattermost polling.',
    });
    return;
  }

  const prefix = normalizeToken(getMetadata(config, 'command_prefix') ?? '!desk');
  const requireMention = getMetadataBoolean(config, 'require_mention', false);
  for (const channelId of channelIds) {
    if (!handle.direct.has(channelId)) {
      const room = await mattermostApi(
        baseUrl,
        token,
        'GET',
        '/api/v4/channels/' + encodeURIComponent(channelId),
      );
      handle.direct.set(channelId, room.type === 'D');
    }
    const isDm = handle.direct.get(channelId) === true;
    const checkpoint = pollCursor(config, channelId, state.selfUserId);
    const sinceMs = state.channelCursorMs.get(channelId) ?? Number(checkpoint.load() ?? handle.startedAt);
    const postsResp = await mattermostApi(
      baseUrl,
      token,
      'GET',
      `/api/v4/channels/${encodeURIComponent(channelId)}/posts`,
      {
        query: {
          since: sinceMs > 0 ? sinceMs : undefined,
          page: 0,
          per_page: 30,
        },
      },
    );
    const order = Array.isArray(postsResp.order) ? (postsResp.order as string[]) : [];
    const posts = (postsResp.posts ?? {}) as Record<string, Record<string, any>>;
    const sorted = order
      .map((id) => posts[id])
      .filter(Boolean)
      .sort((a, b) => Number(a.create_at ?? 0) - Number(b.create_at ?? 0));

    let maxSeen = sinceMs;
    for (const post of sorted) {
      const createdAt = Number(post.create_at ?? 0);
      if (!Number.isFinite(createdAt) || createdAt < sinceMs) continue;
      if (createdAt > maxSeen) maxSeen = createdAt;
      const fromUserId = normalizeToken(String(post.user_id ?? ''));
      if (!fromUserId || fromUserId === state.selfUserId) continue;
      if (post.type && String(post.type).startsWith('system_')) continue;
      let content = normalizeToken(String(post.message ?? ''));
      if (!content) continue;
      let hasMention = false;
      if (state.selfUserId && content.includes(`@${state.selfUserId}`)) {
        hasMention = true;
      }
      let hasPrefix = false;
      if (prefix && normalizeLower(content).startsWith(normalizeLower(prefix))) {
        hasPrefix = true;
        content = content.slice(prefix.length).trim();
      }
      if (!content) continue;
      if (!isDm && requireMention && !hasMention && !hasPrefix) continue;
      const taskSeed = `${channelId}_${normalizeToken(String(post.id ?? createdAt))}`;
      const identity: ConnectorAccessIdentity = {
        accountId: resolveRuntimeAccountId(connectorId, config, state.teamId || 'mattermost'),
        peerKind: isDm ? 'dm' : 'channel',
        peerId: channelId,
        userId: fromUserId,
        channelId,
      };
      if (!shouldProcessInboundConnectorMessage(connectorId, config, identity)) continue;
      runConnectorTask({
        connectorId,
        config,
        token,
        identity,
        teamId: state.teamId,
        threadId: post.root_id || (isDm ? undefined : post.id),
        parentThreadId: post.root_id || undefined,
        receivedAt: createdAt,
        prompt: formatPrompt('Mattermost', channelId, fromUserId, content),
        taskSeed,
        reply: async (text: string) => {
          await mattermostApi(baseUrl, token, 'POST', '/api/v4/posts', {
            body: {
              channel_id: channelId,
              message: text,
              root_id: post.root_id || (isDm ? undefined : post.id),
            },
          });
        },
      });
    }
    if (maxSeen !== state.channelCursorMs.get(channelId)) {
      checkpoint.save(String(maxSeen));
      state.channelCursorMs.set(channelId, maxSeen);
    }
  }
}

async function googleChatApi(
  token: string,
  method: 'GET' | 'POST',
  endpoint: string,
  init?: {
    query?: Record<string, string | undefined>;
    body?: unknown;
  },
): Promise<Record<string, any>> {
  const url = new URL(`https://chat.googleapis.com/v1${endpoint}`);
  for (const [key, value] of Object.entries(init?.query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  const response = await fetch(url.toString(), {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return readConnectorResponse(response, 'Google Chat');
}

async function pollGoogleChat(
  connectorId: ManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  token: string,
): Promise<void> {
  const handle = getHandle(connectorId);
  const state = handle.googlechat!;
  const spaces = getConnectorChannels(config, 'spaces');
  if (spaces.length === 0) {
    setRuntimeStatus(connectorId, {
      detail: 'Set Allowed channel IDs (space IDs) or metadata.spaces for Google Chat polling.',
    });
    return;
  }

  state.selfUserName = normalizeToken(getMetadata(config, 'bot_user_id')) || state.selfUserName;
  const prefix = normalizeToken(getMetadata(config, 'command_prefix') ?? '!desk');
  const requireMention = getMetadataBoolean(config, 'require_mention', false);
  for (const spaceIdRaw of spaces) {
    const spaceId = spaceIdRaw.startsWith('spaces/') ? spaceIdRaw : `spaces/${spaceIdRaw}`;
    if (!/^spaces\/[A-Za-z0-9_-]+$/.test(spaceId)) throw Error('Provide a Google Chat space ID.');
    if (!handle.direct.has(spaceId)) {
      const room = await googleChatApi(token, 'GET', '/' + spaceId);
      handle.direct.set(spaceId, room.spaceType === 'DIRECT_MESSAGE');
    }
    const isDm = handle.direct.get(spaceId) === true;
    const checkpoint = pollCursor(config, spaceId, state.selfUserName);
    const cursor =
      state.spaceCursorAt.get(spaceId) ?? checkpoint.load() ?? new Date(handle.startedAt).toISOString();
    const response = await googleChatApi(token, 'GET', `/${spaceId}/messages`, {
      query: {
        pageSize: '50',
        orderBy: 'createTime ASC',
        filter: 'createTime > "' + cursor + '"',
      },
    });
    const messages = Array.isArray(response.messages)
      ? (response.messages as Array<Record<string, any>>)
      : [];
    const sorted = messages.sort((a, b) =>
      String(a.createTime ?? '').localeCompare(String(b.createTime ?? '')),
    );
    let nextCursor = cursor;
    for (const message of sorted) {
      const createTime = normalizeToken(String(message.createTime ?? ''));
      if (!createTime) continue;
      if (!Number.isFinite(Date.parse(createTime)) || Date.parse(createTime) < Date.parse(cursor)) continue;
      if (!nextCursor || createTime > nextCursor) nextCursor = createTime;
      const senderName = normalizeToken(String(message.sender?.name ?? ''));
      if (!senderName || senderName === state.selfUserName || state.sent.has(message.name)) continue;
      const senderType = normalizeLower(String(message.sender?.type ?? ''));
      if (senderType === 'bot') continue;
      let content = normalizeToken(String(message.text ?? message.argumentText ?? ''));
      if (!content) continue;
      let hasMention = false;
      if (state.selfUserName && content.includes(state.selfUserName)) {
        hasMention = true;
      }
      let hasPrefix = false;
      if (prefix && normalizeLower(content).startsWith(normalizeLower(prefix))) {
        hasPrefix = true;
        content = content.slice(prefix.length).trim();
      }
      if (!content) continue;
      if (!isDm && requireMention && !hasMention && !hasPrefix) continue;
      const quotedName = message.quotedMessageMetadata?.name;
      const messagePrefix = spaceId + '/messages/';
      const taskSeed = `${spaceId}_${normalizeToken(String(message.name ?? createTime))}`;
      const identity: ConnectorAccessIdentity = {
        accountId: resolveRuntimeAccountId(connectorId, config, state.selfUserName || 'googlechat'),
        peerKind: isDm ? 'dm' : 'channel',
        peerId: spaceId,
        userId: senderName || undefined,
        channelId: spaceId,
      };
      if (!shouldProcessInboundConnectorMessage(connectorId, config, identity)) continue;
      runConnectorTask({
        connectorId,
        config,
        token,
        identity,
        threadId: isDm ? undefined : message.thread?.name,
        parentThreadId: message.threadReply ? message.thread?.name : undefined,
        replyToId: !message.quotedMessageMetadata
          ? undefined
          : typeof quotedName === 'string' && quotedName.startsWith(messagePrefix)
            ? quotedName.slice(messagePrefix.length)
            : '',
        receivedAt: Date.parse(createTime),
        prompt: formatPrompt('GoogleChat', spaceId, senderName || 'user', content),
        taskSeed,
        reply: async (text: string) => {
          const threadName = !isDm ? message.thread?.name : undefined;
          const sent = await googleChatApi(token, 'POST', '/' + spaceId + '/messages', {
            query: threadName ? { messageReplyOption: 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD' } : undefined,
            body: { text, ...(threadName ? { thread: { name: threadName } } : {}) },
          });
          if (sent.name) state.sent.add(sent.name);
          if (state.sent.size > 256) state.sent.delete(state.sent.values().next().value!);
          if (sent.sender?.name) state.selfUserName = sent.sender.name;
        },
      });
    }
    if (nextCursor !== state.spaceCursorAt.get(spaceId)) {
      checkpoint.save(nextCursor);
      state.spaceCursorAt.set(spaceId, nextCursor);
    }
  }
}

type BridgePollEvent = {
  id?: string;
  cursor?: string;
  createdAt?: string;
  peerId?: string;
  peerKind?: 'dm' | 'group' | 'channel';
  userId?: string;
  groupId?: string;
  channelId?: string;
  accountId?: string;
  authorId?: string;
  text?: string;
  message?: string;
  prompt?: string;
  threadId?: string;
  replyToId?: string;
  metadata?: Record<string, string>;
};

function getBridgeEndpoint(config: GatewayConnectorExtensionConfig, key: string, fallback: string): string {
  const fromMetadata = normalizeToken(getMetadata(config, key));
  if (fromMetadata) return fromMetadata;
  return fallback;
}

async function bridgeRuntimeApi(
  baseUrl: string,
  token: string,
  method: 'GET' | 'POST',
  endpoint: string,
  init?: {
    query?: Record<string, string | undefined>;
    body?: unknown;
  },
): Promise<Record<string, any>> {
  const url = providerUrl(baseUrl, endpoint);
  for (const [key, value] of Object.entries(init?.query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, value);
  }
  const response = await fetch(url.toString(), {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  return readConnectorResponse(response, 'Bridge');
}

function coerceBridgePeerKind(event: BridgePollEvent): 'dm' | 'group' | 'channel' {
  if (event.peerKind === 'group' || event.groupId) return 'group';
  if (event.peerKind === 'channel' || event.channelId) return 'channel';
  return 'dm';
}

function getBridgeEventPeerId(event: BridgePollEvent): string {
  return (
    normalizeToken(event.peerId) ||
    normalizeToken(event.channelId) ||
    normalizeToken(event.groupId) ||
    normalizeToken(event.userId) ||
    'unknown'
  );
}

function getBridgeEventText(event: BridgePollEvent): string {
  return normalizeToken(event.prompt) || normalizeToken(event.message) || normalizeToken(event.text);
}

function parseBridgeEventContent(
  text: string,
  options: {
    prefix: string;
    mentionTokens: string[];
  },
): BridgeEventResult {
  let content = normalizeToken(text);
  let hasMention = false;
  for (const mentionToken of options.mentionTokens) {
    if (!mentionToken) continue;
    if (content.includes(mentionToken)) {
      hasMention = true;
      content = content.split(mentionToken).join(' ').trim();
    }
  }
  let hasPrefix = false;
  if (options.prefix && normalizeLower(content).startsWith(normalizeLower(options.prefix))) {
    hasPrefix = true;
    content = content.slice(options.prefix.length).trim();
  }
  return {
    content,
    hasMention,
    hasPrefix,
  };
}

async function pollBridgeManagedConnector(
  connectorId: BridgeManagedConnectorId,
  config: GatewayConnectorExtensionConfig,
  token: string,
): Promise<void> {
  const handle = getHandle(connectorId);
  const bridgeState = handle.bridge;
  const baseUrl =
    normalizeToken(config.bridgeUrl) ||
    (connectorId === 'line' ||
    connectorId === 'whatsapp' ||
    connectorId === 'signal' ||
    connectorId === 'bluebubbles' ||
    connectorId === 'imessage' ||
    connectorId === 'nextcloud-talk' ||
    connectorId === 'nostr' ||
    connectorId === 'tlon' ||
    connectorId === 'zalo' ||
    connectorId === 'zalouser'
      ? getConnectorBridgeRuntimeBaseUrl()
      : '');
  if (!baseUrl) {
    setRuntimeStatus(connectorId, {
      detail: 'Bridge URL is required for this connector.',
    });
    return;
  }
  const pollIntervalMs = getMetadataNumber(config, 'poll_interval_ms', 5000, 1000, 60_000);
  const eventsEndpoint = getBridgeEndpoint(config, 'events_endpoint', '/connector/v1/events');
  const sendEndpoint = getBridgeEndpoint(config, 'send_endpoint', '/connector/v1/send');
  const requireMention = getMetadataBoolean(config, 'require_mention', false);
  const prefix = normalizeToken(getMetadata(config, 'command_prefix') ?? '!desk');
  const mentionTokens = parseCsvList(getMetadata(config, 'mention_tokens'));
  // The built-in bridge uses process-local sequence numbers. Persist only
  // external provider cursors, where the upstream queue survives our restart.
  const local = new URL(baseUrl).origin === new URL(getConnectorBridgeRuntimeBaseUrl()).origin;
  const checkpoint = pollCursor(config, baseUrl, connectorId);
  const response = await bridgeRuntimeApi(baseUrl, token, 'GET', eventsEndpoint, {
    query: {
      connector: connectorId,
      accountId: resolveRuntimeAccountId(
        connectorId,
        config,
        config.bridgeUrl ? connectorId : config.instanceId,
      ),
      cursor: bridgeState?.cursor ?? (local ? undefined : checkpoint.load()),
      limit: '50',
    },
  });
  const events = Array.isArray(response.events) ? (response.events as BridgePollEvent[]) : [];
  let latestCursor =
    normalizeToken(String(response.cursor ?? bridgeState?.cursor ?? '')) || bridgeState?.cursor;

  for (const event of events) {
    const text = getBridgeEventText(event);
    if (!text) continue;
    const peerKind = coerceBridgePeerKind(event);
    const peerId = getBridgeEventPeerId(event);
    const accountId =
      normalizeToken(event.accountId) ||
      resolveRuntimeAccountId(connectorId, config, config.bridgeUrl ? connectorId : config.instanceId);
    if ((config.accountId || local) && accountId !== resolveRuntimeAccountId(connectorId, config)) continue;
    const authorId = normalizeToken(event.authorId) || normalizeToken(event.userId) || 'user';
    const parsedContent = parseBridgeEventContent(text, {
      prefix,
      mentionTokens,
    });
    if (!parsedContent.content) continue;
    if (peerKind !== 'dm' && requireMention && !parsedContent.hasMention && !parsedContent.hasPrefix)
      continue;
    const identity: ConnectorAccessIdentity = {
      accountId,
      peerKind,
      peerId,
      verifiedDm:
        event.peerKind === 'dm' && (!event.authorId || !event.userId || event.authorId === event.userId),
      userId: normalizeToken(event.userId) || normalizeToken(event.authorId) || undefined,
      groupId: normalizeToken(event.groupId) || (peerKind === 'group' ? peerId : undefined),
      channelId: normalizeToken(event.channelId) || (peerKind === 'channel' ? peerId : undefined),
    };
    if (!shouldProcessInboundConnectorMessage(connectorId, config, identity)) continue;
    const taskSeed =
      normalizeToken(event.id) ||
      (local ? '' : normalizeToken(event.cursor)) ||
      [peerId, authorId, event.createdAt, text].join('|');
    runConnectorTask({
      connectorId,
      config,
      token,
      identity,
      threadId: event.threadId,
      parentThreadId: event.threadId,
      replyToId: event.replyToId,
      receivedAt: event.createdAt ? Date.parse(event.createdAt) : undefined,
      prompt: formatPrompt(connectorId.toUpperCase(), peerId, authorId, parsedContent.content),
      taskSeed,
      reply: async (replyText: string) => {
        await bridgeRuntimeApi(baseUrl, token, 'POST', sendEndpoint, {
          body: {
            connector: connectorId,
            accountId: identity.accountId,
            peerKind,
            peerId,
            text: replyText,
            replyToEventId: normalizeToken(event.id) || undefined,
            threadId: normalizeToken(event.threadId) || undefined,
            metadata: event.metadata ?? undefined,
          },
        });
      },
    });
    if (!response.cursor)
      latestCursor = normalizeToken(event.cursor) || normalizeToken(event.id) || latestCursor;
  }

  if (bridgeState) {
    if (!local && latestCursor && latestCursor !== bridgeState.cursor) checkpoint.save(latestCursor);
    bridgeState.cursor = latestCursor;
  }
  setRuntimeStatus(connectorId, {
    configured: true,
    running: true,
    lastPollAt: nowIso(),
    detail: `Bridge polling active (${pollIntervalMs}ms).`,
  });
}

function buildDiscordRuntimeConfig(config: GatewayConnectorExtensionConfig): DiscordConnectorConfig {
  const metadata = config.metadata ?? {};
  const dmPolicyRaw = normalizeLower(String(metadata.dm_policy ?? ''));
  const dmPolicy =
    dmPolicyRaw === 'pairing' || dmPolicyRaw === 'open' || dmPolicyRaw === 'disabled'
      ? dmPolicyRaw
      : 'pairing';
  const parseList = (value: string | undefined, fallback?: string[]): string[] => {
    const parsed = parseCsvList(value);
    return fallback?.length ? fallback : Array.from(new Set(parsed));
  };
  return {
    enabled: config.enabled,
    allowDms:
      config.accessPolicyMode !== 'disabled' &&
      dmPolicy !== 'disabled' &&
      getMetadataBoolean(config, 'allow_dms', true),
    dmPolicy,
    requireMention: getMetadataBoolean(config, 'require_mention', true),
    commandPrefix: normalizeToken(String(metadata.command_prefix ?? '!desk')) || '!desk',
    dmAllowlist: parseList(String(metadata.dm_allowlist ?? ''), config.allowedUserIds),
    channelAllowlist: parseList(String(metadata.channel_allowlist ?? ''), config.allowedChannelIds),
    guildAllowlist: parseList(String(metadata.guild_allowlist ?? ''), config.allowedGroupIds),
    agentId: config.agentId,
  };
}

function buildTelegramRuntimeConfig(config: GatewayConnectorExtensionConfig): TelegramConnectorConfig {
  const metadata = config.metadata ?? {};
  const dmPolicyRaw = normalizeLower(String(metadata.dm_policy ?? ''));
  const dmPolicy =
    dmPolicyRaw === 'pairing' || dmPolicyRaw === 'open' || dmPolicyRaw === 'disabled'
      ? dmPolicyRaw
      : 'pairing';
  const parseList = (value: string | undefined, fallback?: string[]): string[] => {
    const parsed = parseCsvList(value);
    return fallback?.length ? fallback : Array.from(new Set(parsed));
  };
  return {
    enabled: config.enabled,
    allowDms:
      config.accessPolicyMode !== 'disabled' &&
      dmPolicy !== 'disabled' &&
      getMetadataBoolean(config, 'allow_dms', true),
    dmPolicy,
    requireMention: getMetadataBoolean(config, 'require_mention', true),
    commandPrefix: normalizeToken(String(metadata.command_prefix ?? '/desk')) || '/desk',
    dmAllowlist: parseList(String(metadata.dm_allowlist ?? ''), config.allowedUserIds),
    channelAllowlist: parseList(String(metadata.channel_allowlist ?? ''), config.allowedChannelIds),
    groupAllowlist: parseList(String(metadata.group_allowlist ?? ''), config.allowedGroupIds),
    agentId: config.agentId,
  };
}

function getManagedConnectorConfigs(connectorId: ManagedConnectorId): GatewayConnectorExtensionConfig[] {
  const configs = listGatewayConnectorExtensionConfigs(connectorId).filter((entry) =>
    isManagedConnectorId(entry.id),
  );
  if (configs.length > 0) {
    return configs;
  }
  return [resolveGatewayConnectorExtensionConfig({ id: connectorId, enabledOnly: false })];
}

async function getConnectorSecretForInstance(
  connectorId: ManagedConnectorId,
  instanceId?: string,
): Promise<string | null> {
  const runtimeKey = getGatewayConnectorRuntimeKey(connectorId, instanceId);
  const fromRuntimeKey = await getGatewayConnectorSecret(runtimeKey);
  if (fromRuntimeKey) return fromRuntimeKey;
  if ((!instanceId || instanceId === 'default') && connectorId === 'discord') {
    return getDiscordToken();
  }
  if ((!instanceId || instanceId === 'default') && connectorId === 'telegram') {
    return getTelegramToken();
  }
  return null;
}

async function clearRemovedConnectorInstances(
  connectorId: ManagedConnectorId,
  activeRuntimeKeys: Set<string>,
): Promise<void> {
  const currentForConnector = Array.from(runtimeStatuses.values()).filter(
    (status) => status.connectorId === connectorId,
  );
  for (const status of currentForConnector) {
    const runtimeKey = status.runtimeKey || connectorId;
    if (activeRuntimeKeys.has(runtimeKey)) continue;
    if (connectorId === 'discord') {
      await stopDiscordConnector({ runtimeKey });
    } else if (connectorId === 'telegram') {
      await stopTelegramConnector({ runtimeKey });
    }
    runtimeStatuses.delete(runtimeKey);
    stopRuntimeTimer(runtimeKey);
  }
}

function missingPollTargets(config: GatewayConnectorExtensionConfig) {
  switch (config.id) {
    case 'slack':
    case 'mattermost':
      if (config.id === 'mattermost' && !normalizeToken(config.bridgeUrl))
        return 'Set the Mattermost server URL.';
      if (!getConnectorChannels(config, 'channels').length)
        return 'Select at least one channel to receive messages.';
      break;
    case 'msteams':
      if (!getConnectorChannels(config, 'chat_ids').length)
        return 'Select at least one Teams chat to receive messages.';
      break;
    case 'googlechat':
      if (!getConnectorChannels(config, 'spaces').length)
        return 'Select at least one Google Chat space to receive messages.';
      break;
  }
}

async function startManagedConnectorRuntime(
  connectorId: ManagedConnectorId,
  instanceId?: string,
): Promise<void> {
  const configs = getManagedConnectorConfigs(connectorId);
  await clearRemovedConnectorInstances(
    connectorId,
    new Set(configs.map((config) => getGatewayConnectorRuntimeKey(connectorId, config.instanceId))),
  );
  for (const config of configs) {
    if (instanceId && config.instanceId !== instanceId) continue;
    const runtimeKey = getGatewayConnectorRuntimeKey(connectorId, config.instanceId);
    stopRuntimeTimer(runtimeKey);
    await withRuntimeContext(connectorId, runtimeKey, config.instanceId || 'default', async () => {
      const handle = getHandle(connectorId);
      const current = () => runtimeHandles.get(runtimeKey) === handle;
      const native = connectorId === 'discord' || connectorId === 'telegram';
      try {
        const secret = await getConnectorSecretForInstance(connectorId, config.instanceId);
        if (!current()) return;
        const missing = missingPollTargets(config);
        if (!config.enabled || !secret || missing) {
          if (connectorId === 'discord') await stopDiscordConnector({ runtimeKey });
          if (connectorId === 'telegram') await stopTelegramConnector({ runtimeKey });
          setRuntimeStatus(connectorId, {
            instanceName: config.name,
            configured: !!secret && !missing,
            running: false,
            lastError: undefined,
            lastPollAt: undefined,
            detail: !config.enabled ? 'Connector disabled.' : !secret ? 'Connector secret not set.' : missing,
          });
          return;
        }
        // Keep native setup separate. Polling a successful native status
        // does not imply that another instance has a valid connection.
        if (connectorId === 'discord') {
          await startDiscordConnector({
            runtimeKey,
            config: buildDiscordRuntimeConfig(config),
            token: secret,
            accountId: normalizeToken(config.accountId) || undefined,
          });
        } else if (connectorId === 'telegram') {
          await startTelegramConnector({
            runtimeKey,
            config: buildTelegramRuntimeConfig(config),
            token: secret,
            accountId: normalizeToken(config.accountId) || undefined,
          });
        }
        if (!current()) return;
        if (!native)
          setRuntimeStatus(connectorId, {
            running: false,
            configured: true,
            instanceName: config.name,
            lastStartAt: nowIso(),
            lastError: undefined,
            detail: 'Waiting for the first poll.',
          });
        const poll = async () => {
          if (!current() || handle.polling) return;
          handle.polling = true;
          try {
            if (native) {
              if (connectorId === 'discord') syncDiscordRuntimeStatus(runtimeKey);
              else syncTelegramRuntimeStatus(runtimeKey);
              setRuntimeStatus(connectorId, {
                instanceName: config.name,
                accountId: resolveRuntimeAccountId(
                  connectorId,
                  config,
                  runtimeStatuses.get(runtimeKey)?.botUserId,
                ),
              });
              return;
            }
            if (connectorId === 'slack') await pollSlack(connectorId, config, secret);
            else if (connectorId === 'matrix') await pollMatrix(connectorId, config, secret);
            else if (connectorId === 'msteams') await pollTeams(connectorId, config, secret);
            else if (connectorId === 'mattermost') await pollMattermost(connectorId, config, secret);
            else if (connectorId === 'googlechat') await pollGoogleChat(connectorId, config, secret);
            else if (isBridgeManagedConnectorId(connectorId))
              await pollBridgeManagedConnector(connectorId, config, secret);
            if (current())
              setRuntimeStatus(connectorId, {
                running: true,
                lastPollAt: nowIso(),
                lastError: undefined,
                detail: 'Receiving messages.',
              });
          } catch (error) {
            if (current())
              setRuntimeStatus(connectorId, {
                running: false,
                lastPollAt: nowIso(),
                lastError: error instanceof Error ? error.message : 'Connector poll failed.',
                detail: 'Polling failed. Will retry.',
              });
          } finally {
            handle.polling = false;
          }
        };
        const interval = native
          ? 3000
          : getMetadataNumber(
              config,
              'poll_interval_ms',
              connectorId === 'matrix' ? 7000 : 5000,
              1000,
              60000,
            );
        const scope = connectorRuntimeContext.getStore()!;
        handle.timer = setInterval(() => {
          void connectorRuntimeContext.run(scope, poll);
        }, interval);
        handle.timer.unref?.();
        void poll();
      } catch {
        if (current())
          setRuntimeStatus(connectorId, {
            running: false,
            lastError: 'Connection failed. Check this account and restart.',
          });
      }
    });
  }
}

export async function startGatewayConnectorRuntimes(): Promise<void> {
  for (const connectorId of MANAGED_CONNECTOR_IDS) {
    await startManagedConnectorRuntime(connectorId);
  }
}

export async function stopGatewayConnectorRuntimes(): Promise<void> {
  for (const connectorId of MANAGED_CONNECTOR_IDS) {
    for (const key of runtimeHandles.keys())
      if (key === connectorId || key.startsWith(connectorId + '::')) stopRuntimeTimer(key);
    const statuses = Array.from(runtimeStatuses.values()).filter(
      (entry) => entry.connectorId === connectorId,
    );
    for (const status of statuses) {
      const runtimeKey = status.runtimeKey || connectorId;
      if (connectorId === 'discord') {
        await stopDiscordConnector({ runtimeKey });
      } else if (connectorId === 'telegram') {
        await stopTelegramConnector({ runtimeKey });
      }
      await withRuntimeContext(connectorId, runtimeKey, status.instanceId || 'default', async () => {
        setRuntimeStatus(connectorId, {
          running: false,
          detail: 'Stopped.',
        });
      });
    }
  }
}

export async function restartGatewayConnectorRuntime(
  connectorId?: GatewayConnectorExtensionId,
  instanceId?: string,
): Promise<void> {
  if (!connectorId) {
    await startGatewayConnectorRuntimes();
    return;
  }
  if (isManagedConnectorId(connectorId)) {
    await startManagedConnectorRuntime(connectorId, instanceId);
  }
}

export function listGatewayConnectorRuntimeStatuses(): GatewayConnectorRuntimeStatus[] {
  const statuses = listGatewayConnectorExtensionConfigs()
    .filter((config) => isManagedConnectorId(config.id))
    .map((config) => {
      const runtimeKey = getGatewayConnectorRuntimeKey(config.id as ManagedConnectorId, config.instanceId);
      const connectorId = config.id as ManagedConnectorId;
      const existing = runtimeStatuses.get(runtimeKey);
      if (existing) {
        return {
          ...existing,
          mode: resolveRuntimeMode(connectorId),
        };
      }
      return {
        connectorId: config.id,
        instanceId: config.instanceId,
        runtimeKey,
        instanceName: config.name,
        configured: false,
        running: false,
        mode: resolveRuntimeMode(connectorId),
        deliveryHealth: summarizeConnectorDeliveryHealth({
          connectorId,
          connectorInstanceId: config.instanceId,
        }),
      };
    });
  statuses.sort((a, b) => {
    if (a.connectorId !== b.connectorId) return a.connectorId.localeCompare(b.connectorId);
    return (a.instanceId ?? 'default').localeCompare(b.instanceId ?? 'default');
  });
  return statuses;
}

export async function testGatewayConnectorRuntime(
  connectorId: GatewayConnectorExtensionId,
  instanceId?: string,
): Promise<GatewayConnectorRuntimeTestResult> {
  if (!isManagedConnectorId(connectorId)) {
    return {
      connectorId,
      instanceId,
      runtimeKey: connectorId,
      ok: false,
      detail: 'No first-party runtime is implemented for this connector yet.',
    };
  }
  const config = resolveGatewayConnectorExtensionConfig({
    id: connectorId,
    instanceId,
    enabledOnly: false,
  });
  const runtimeKey = getGatewayConnectorRuntimeKey(connectorId, config.instanceId);
  if (!config.enabled) {
    return {
      connectorId,
      instanceId: config.instanceId,
      runtimeKey,
      ok: false,
      detail: 'Connector is disabled.',
    };
  }
  const missing = missingPollTargets(config);
  if (missing) return { connectorId, instanceId: config.instanceId, runtimeKey, ok: false, detail: missing };
  try {
    const secret = await getConnectorSecretForInstance(connectorId, config.instanceId);
    if (!secret) {
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: false,
        detail: 'Connector secret/token is not set.',
      };
    }
    if (connectorId === 'discord') {
      const tokenSet = await getDiscordTokenSet({ token: secret });
      if (!tokenSet) {
        return {
          connectorId,
          instanceId: config.instanceId,
          runtimeKey,
          ok: false,
          detail: 'Discord bot token is not set.',
        };
      }
      const status = getDiscordStatus(runtimeKey);
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: Boolean(status.running),
        detail: status.running
          ? 'Discord runtime is connected.'
          : status.lastError || 'Discord runtime is not connected.',
        metadata: {
          botUserId: String(status.botUser?.id ?? ''),
          botTag: String(status.botUser?.tag ?? ''),
        },
      };
    }
    if (connectorId === 'telegram') {
      const tokenSet = await getTelegramTokenSet({ token: secret });
      if (!tokenSet) {
        return {
          connectorId,
          instanceId: config.instanceId,
          runtimeKey,
          ok: false,
          detail: 'Telegram bot token is not set.',
        };
      }
      const status = getTelegramStatus(runtimeKey);
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: Boolean(status.running),
        detail: status.running
          ? 'Telegram runtime is connected.'
          : status.lastError || 'Telegram runtime is not connected.',
        metadata: {
          botUserId: String(status.botUser?.id ?? ''),
          botUsername: String(status.botUser?.username ?? ''),
        },
      };
    }
    if (connectorId === 'slack') {
      const auth = await slackApi(secret, 'auth.test');
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: true,
        detail: 'Connected to Slack API.',
        metadata: {
          teamId: String(auth.team_id ?? ''),
          userId: String(auth.user_id ?? ''),
        },
      };
    }
    if (connectorId === 'matrix') {
      const baseUrl = normalizeToken(config.bridgeUrl) || 'https://matrix-client.matrix.org';
      const whoami = await matrixApi(baseUrl, secret, 'GET', '/_matrix/client/v3/account/whoami');
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: true,
        detail: 'Connected to Matrix client API.',
        metadata: {
          userId: String(whoami.user_id ?? ''),
          baseUrl,
        },
      };
    }
    if (connectorId === 'msteams') {
      const me = await teamsApi(secret, 'GET', '/me');
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: true,
        detail: 'Connected to Microsoft Graph.',
        metadata: {
          userId: String(me.id ?? ''),
          displayName: String(me.displayName ?? ''),
        },
      };
    }
    if (connectorId === 'mattermost') {
      const baseUrl = normalizeToken(config.bridgeUrl);
      if (!baseUrl) {
        return {
          connectorId,
          instanceId: config.instanceId,
          runtimeKey,
          ok: false,
          detail: 'Bridge URL is required for Mattermost.',
        };
      }
      const me = await mattermostApi(baseUrl, secret, 'GET', '/api/v4/users/me');
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: true,
        detail: 'Connected to Mattermost API.',
        metadata: {
          userId: String(me.id ?? ''),
          username: String(me.username ?? ''),
        },
      };
    }
    if (isBridgeManagedConnectorId(connectorId)) {
      const baseUrl =
        normalizeToken(config.bridgeUrl) ||
        (connectorId === 'line' ||
        connectorId === 'whatsapp' ||
        connectorId === 'signal' ||
        connectorId === 'bluebubbles' ||
        connectorId === 'imessage' ||
        connectorId === 'nextcloud-talk' ||
        connectorId === 'nostr' ||
        connectorId === 'tlon' ||
        connectorId === 'zalo' ||
        connectorId === 'zalouser'
          ? getConnectorBridgeRuntimeBaseUrl()
          : '');
      if (!baseUrl) {
        return {
          connectorId,
          instanceId: config.instanceId,
          runtimeKey,
          ok: false,
          detail: 'Bridge URL is required for this connector.',
        };
      }
      const healthEndpoint = getBridgeEndpoint(config, 'health_endpoint', '/connector/v1/health');
      const result = await bridgeRuntimeApi(baseUrl, secret, 'GET', healthEndpoint, {
        query: {
          connector: connectorId,
          accountId: resolveRuntimeAccountId(
            connectorId,
            config,
            config.bridgeUrl ? connectorId : config.instanceId,
          ),
        },
      });
      return {
        connectorId,
        instanceId: config.instanceId,
        runtimeKey,
        ok: true,
        detail: 'Connected to bridge runtime API.',
        metadata: {
          connector: connectorId,
          status: String(result.status ?? 'ok'),
        },
      };
    }
    await googleChatApi(secret, 'GET', '/spaces', { query: { pageSize: '1' } });
    return {
      connectorId,
      instanceId: config.instanceId,
      runtimeKey,
      ok: true,
      detail: 'Connected to Google Chat API.',
    };
  } catch (error) {
    return {
      connectorId,
      instanceId: config.instanceId,
      runtimeKey,
      ok: false,
      detail: error instanceof Error ? error.message : 'Connection test failed.',
    };
  }
}

export async function discoverGatewayConnectorRuntimeTargets(
  connectorId: GatewayConnectorExtensionId,
  instanceId?: string,
): Promise<GatewayConnectorRuntimeDiscoveryItem[]> {
  if (!isManagedConnectorId(connectorId)) return [];
  const config = resolveGatewayConnectorExtensionConfig({
    id: connectorId,
    instanceId,
    enabledOnly: false,
  });
  const secret = await getConnectorSecretForInstance(connectorId, config.instanceId);
  if (!secret || !config.enabled) return [];
  if (connectorId === 'discord' || connectorId === 'telegram') {
    const targets =
      connectorId === 'discord'
        ? listDiscordRuntimeChannels(getGatewayConnectorRuntimeKey(connectorId, config.instanceId))
        : [];
    if (shouldRecordConnectorObservation(config)) {
      const observed = getGatewayConnectorDiscovery(connectorId, config.instanceId);
      for (const { id } of observed.userIds) targets.push({ id, name: 'Observed user ' + id, kind: 'dm' });
      if (connectorId === 'telegram') {
        for (const { id } of observed.groupIds)
          targets.push({ id, name: 'Observed group ' + id, kind: 'group' });
        for (const { id } of observed.channelIds)
          targets.push({ id, name: 'Observed channel ' + id, kind: 'channel' });
      }
    }
    return targets;
  }

  if (connectorId === 'slack') {
    const items: GatewayConnectorRuntimeDiscoveryItem[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i += 1) {
      const data = await slackApi(secret, 'conversations.list', {
        query: {
          types: 'public_channel,private_channel,mpim,im',
          limit: '200',
          cursor,
        },
      });
      const channels = Array.isArray(data.channels) ? (data.channels as Array<Record<string, any>>) : [];
      for (const channel of channels) {
        const id = String(channel.id ?? '').trim();
        if (!id) continue;
        const name = String(channel.name ?? channel.user ?? id);
        const isIm = Boolean(channel.is_im);
        const isMpim = Boolean(channel.is_mpim);
        items.push({
          id,
          name,
          kind: isIm ? 'dm' : isMpim ? 'group' : 'channel',
          metadata: {
            isMember: String(Boolean(channel.is_member)),
          },
        });
      }
      cursor = normalizeToken(String(data.response_metadata?.next_cursor ?? '')) || undefined;
      if (!cursor) break;
    }
    return items;
  }

  if (connectorId === 'matrix') {
    const baseUrl = normalizeToken(config.bridgeUrl) || 'https://matrix-client.matrix.org';
    const joined = await matrixApi(baseUrl, secret, 'GET', '/_matrix/client/v3/joined_rooms');
    const roomIds = Array.isArray(joined.joined_rooms) ? (joined.joined_rooms as string[]) : [];
    return roomIds.map((roomId) => ({
      id: roomId,
      name: roomId,
      kind: 'room',
    }));
  }

  if (connectorId === 'msteams') {
    const chats = await teamsApi(secret, 'GET', '/me/chats?$top=50');
    const values = Array.isArray(chats.value) ? (chats.value as Array<Record<string, any>>) : [];
    return values
      .map((chat) => ({
        id: String(chat.id ?? ''),
        name: String(chat.topic ?? chat.chatType ?? chat.id ?? ''),
        kind: 'chat' as const,
        metadata: {
          type: String(chat.chatType ?? ''),
        },
      }))
      .filter((item) => Boolean(item.id));
  }

  if (connectorId === 'mattermost') {
    const baseUrl = normalizeToken(config.bridgeUrl);
    if (!baseUrl) return [];
    const channels = await mattermostApi(baseUrl, secret, 'GET', '/api/v4/users/me/channels');
    const list = Array.isArray(channels) ? (channels as Array<Record<string, any>>) : [];
    return list
      .map((channel) => ({
        id: String(channel.id ?? ''),
        name: String(channel.display_name ?? channel.name ?? channel.id ?? ''),
        kind: (channel.type === 'D' ? 'dm' : channel.type === 'G' ? 'group' : 'channel') as
          | 'dm'
          | 'group'
          | 'channel',
        metadata: {
          teamId: String(channel.team_id ?? ''),
        },
      }))
      .filter((item) => Boolean(item.id));
  }

  if (isBridgeManagedConnectorId(connectorId)) {
    const baseUrl =
      normalizeToken(config.bridgeUrl) ||
      (connectorId === 'line' ||
      connectorId === 'whatsapp' ||
      connectorId === 'signal' ||
      connectorId === 'bluebubbles' ||
      connectorId === 'imessage' ||
      connectorId === 'nextcloud-talk' ||
      connectorId === 'nostr' ||
      connectorId === 'tlon' ||
      connectorId === 'zalo' ||
      connectorId === 'zalouser'
        ? getConnectorBridgeRuntimeBaseUrl()
        : '');
    if (!baseUrl) return [];
    const discoverEndpoint = getBridgeEndpoint(config, 'discover_endpoint', '/connector/v1/targets');
    const response = await bridgeRuntimeApi(baseUrl, secret, 'GET', discoverEndpoint, {
      query: {
        connector: connectorId,
        accountId: resolveRuntimeAccountId(
          connectorId,
          config,
          config.bridgeUrl ? connectorId : config.instanceId,
        ),
      },
    });
    const targets = Array.isArray(response.targets) ? (response.targets as Array<Record<string, any>>) : [];
    return targets
      .map((target) => {
        const targetKindRaw = normalizeLower(String(target.kind ?? 'channel'));
        const kind: GatewayConnectorRuntimeDiscoveryItem['kind'] =
          targetKindRaw === 'dm'
            ? 'dm'
            : targetKindRaw === 'group'
              ? 'group'
              : targetKindRaw === 'room'
                ? 'room'
                : targetKindRaw === 'chat'
                  ? 'chat'
                  : targetKindRaw === 'space'
                    ? 'space'
                    : 'channel';
        return {
          id: String(target.id ?? ''),
          name: String(target.name ?? target.id ?? ''),
          kind,
          metadata:
            typeof target.metadata === 'object' && target.metadata
              ? Object.fromEntries(
                  Object.entries(target.metadata as Record<string, unknown>).map(
                    ([key, value]) => [key, String(value ?? '')] as const,
                  ),
                )
              : undefined,
        };
      })
      .filter((item) => Boolean(item.id));
  }

  const spacesResp = await googleChatApi(secret, 'GET', '/spaces', { query: { pageSize: '100' } });
  const spaces = Array.isArray(spacesResp.spaces) ? (spacesResp.spaces as Array<Record<string, any>>) : [];
  return spaces
    .map((space) => ({
      id: String(space.name ?? ''),
      name: String(space.displayName ?? space.name ?? ''),
      kind: 'space' as const,
      metadata: {
        type: String(space.spaceType ?? ''),
      },
    }))
    .filter((item) => Boolean(item.id));
}
