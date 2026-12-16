import { rememberMessagingSend } from './messaging-reply-context';
import type {
  GatewayConnectorExtensionConfig as Config,
  GatewayConnectorExtensionId,
  GatewayPeerKind,
} from '@accomplish/shared';
import { listGatewayConnectorExtensionConfigs } from '../store/gatewayConnectorExtensions';
import { getConnectorDelivery } from '../store/connectorDeliveries';
import { sendDiscordOutboundMessage } from './discord-connector';
import { sendTelegramOutboundMessage } from './telegram-connector';
import { getUserPresenceState } from './user-presence';
import {
  createConnectorDelivery,
  markConnectorDeliveryFailed,
  markConnectorDeliverySilenced,
  sendConnectorDeliveryChunks,
} from './connector-delivery';
import {
  assertMessagingCurrent,
  assertMessagingTarget,
  messagingCredential,
  messagingHttp,
} from './messaging-http';
import { runMessagingProvider } from './messaging-providers';

type OutboundTargetKind = GatewayPeerKind | 'space' | 'chat' | 'room';
export interface SendConnectorOutboundMessageInput {
  connectorId: GatewayConnectorExtensionId;
  connectorInstanceId?: string;
  accountId?: string;
  targetId?: string;
  targetKind?: OutboundTargetKind;
  text: string;
  threadId?: string;
  taskId?: string;
  agentId?: string;
  proactive?: boolean;
  incognito?: boolean;
  signal?: AbortSignal;
  config?: Config;
}
export interface SendConnectorOutboundMessageResult {
  connectorId: GatewayConnectorExtensionId;
  connectorInstanceId: string;
  accountId: string;
  targetId: string;
  targetKind: GatewayPeerKind;
  deliveryId: string;
  deliveryStatus: 'sent' | 'silenced' | 'filtered';
  chunkCount: number;
  messageId?: string;
}
function isRoutineHeartbeatStatusMessage(text: string) {
  const normalized = text.toLowerCase().trim();
  return (
    /^heartbeat\b/.test(normalized) ||
    (/\bheart\s*beat\b/.test(normalized) &&
      /\b(check[-\s]?in|completed?|done|stable|no action needed)\b/.test(normalized))
  );
}
function selectConnection(input: SendConnectorOutboundMessageInput) {
  const configs = input.config ? [input.config] : listGatewayConnectorExtensionConfigs(input.connectorId);
  const matches = configs.filter(
    (c) =>
      c.enabled &&
      c.id === input.connectorId &&
      (input.connectorInstanceId === undefined || c.instanceId === input.connectorInstanceId) &&
      (input.accountId === undefined || c.accountId === input.accountId),
  );
  if (matches.length !== 1) throw Error('Choose exactly one matching, enabled messaging connection.');
  return matches[0];
}
function splitLimit(connector: GatewayConnectorExtensionId) {
  switch (connector) {
    case 'discord':
      return 1900;
    case 'msteams':
    case 'whatsapp':
      return 3500;
    case 'slack':
      return 20000;
    default:
      return 3900;
  }
}

export function assertNotificationAllowed(config: Config, proactive: boolean) {
  if (!proactive) return;
  if (config.notifications === 'off') throw Error('Proactive notifications are off for this account.');
  if (config.notifications !== 'always' && getUserPresenceState().active)
    throw Error('User is active in desktop/webchat. Reply in-app instead of using proactive notifications.');
}

export async function sendConnectorOutboundMessage(
  input: SendConnectorOutboundMessageInput,
): Promise<SendConnectorOutboundMessageResult> {
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20000)
    throw Error('Provide message text up to 20,000 characters.');
  const config = selectConnection(input);
  const signal = input.signal ?? new AbortController().signal;
  const targetId = input.targetId ?? '';
  const targetKind = ['space', 'room', 'chat'].includes(input.targetKind ?? '')
    ? 'channel'
    : input.targetKind;
  assertMessagingTarget(config, targetKind, targetId);
  const destination = { targetId, targetKind };
  const context = { config, signal, ...destination };
  assertMessagingCurrent(context);
  const proactive = input.proactive !== false;
  assertNotificationAllowed(config, proactive);
  const accountId = config.accountId || config.instanceId || config.id;
  const route = { connectorId: config.id, connectorInstanceId: config.instanceId, accountId, ...destination };
  const routine = proactive && isRoutineHeartbeatStatusMessage(input.text);
  const delivery = createConnectorDelivery({
    ...route,
    text: input.text,
    taskId: input.taskId,
    threadId: input.threadId,
    splitLimit: splitLimit(config.id),
    metadata: {
      ...(input.agentId && { agentId: input.agentId }),
      ...(input.incognito && { incognito: 'true' }),
      ...(routine && { hidePreview: 'true' }),
    },
    maxRetries: 0,
  });
  const deliveryId = delivery.record.id;
  if (delivery.silenced || routine) {
    if (routine && !delivery.silenced) markConnectorDeliverySilenced(deliveryId, 'routine-heartbeat');
    return {
      ...route,
      deliveryId,
      deliveryStatus: delivery.record.internalFiltered ? 'filtered' : 'silenced',
      chunkCount: 0,
    };
  }
  let messageId: string | undefined;
  try {
    const token = await messagingCredential(config);
    assertMessagingCurrent(context);
    const beforeSend = () => {
      assertMessagingCurrent(context);
      assertNotificationAllowed(config, proactive);
    };
    const onSent = (id: string | undefined, text: string, threadId?: string) => {
      if (id) messageId = id;
      if (!input.agentId) return;
      try {
        rememberMessagingSend({
          config,
          token,
          targetKind,
          targetId,
          deliveryId,
          text,
          messageId: id,
          threadId: threadId || input.threadId,
          incognito: input.incognito,
        });
      } catch {
        // A cache failure must not turn a confirmed delivery into another send.
      }
    };
    const prepared = {
      ...route,
      onSent,
      beforeSend,
      token,
      text: delivery.text,
      chunks: delivery.chunks,
      deliveryId,
      taskId: input.taskId,
      threadId: input.threadId,
    };
    if (config.id === 'telegram') await sendTelegramOutboundMessage(prepared);
    else if (config.id === 'discord') await sendDiscordOutboundMessage(prepared);
    else {
      const http = messagingHttp({ ...context, token });
      await sendConnectorDeliveryChunks(deliveryId, delivery.chunks, async (chunk) => {
        beforeSend();
        const result = await runMessagingProvider(
          { ...context, action: 'send', args: { text: chunk, messageId: input.threadId } },
          http,
        );
        const id =
          result &&
          typeof result === 'object' &&
          'messageId' in result &&
          typeof result.messageId === 'string'
            ? result.messageId
            : undefined;
        const thread =
          result && typeof result === 'object' && 'threadId' in result && typeof result.threadId === 'string'
            ? result.threadId
            : undefined;
        onSent(id, chunk, thread);
      });
    }
    const saved = getConnectorDelivery(deliveryId);
    if (
      !saved ||
      saved.status !== 'sent' ||
      !saved.chunks.length ||
      saved.chunks.some((c) => c.status !== 'sent')
    ) {
      throw Error('Delivery could not be verified. Check the recipient before sending again.');
    }
  } catch (error) {
    markConnectorDeliveryFailed(deliveryId, error);
    throw Object.assign(new Error(error instanceof Error ? error.message : 'Message delivery failed.'), {
      deliveryId,
    });
  }
  return { ...route, deliveryId, deliveryStatus: 'sent', chunkCount: delivery.chunks.length, messageId };
}
