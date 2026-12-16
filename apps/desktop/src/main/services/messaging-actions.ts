import type { GatewayConnectorExtensionConfig as Config, MessagingTargetKind } from '@accomplish/shared';
import { getConnectorDelivery } from '../store/connectorDeliveries';
import { createConnectorDelivery, sendConnectorDeliveryChunks } from './connector-delivery';
import { assertNotificationAllowed, sendConnectorOutboundMessage } from './connector-outbound';
import { listMessagingActions, validateMessagingArgs } from './messaging-catalog';
import {
  assertMessagingCurrent,
  assertMessagingTarget,
  messagingCredential,
  messagingHttp,
  record,
  string,
  type Fields,
} from './messaging-http';
import { localMessagingContacts, runMessagingProvider, usesLocalContacts } from './messaging-providers';
import { rememberMessagingSend } from './messaging-reply-context';

export interface MessagingActionInput {
  config: Config;
  action: string;
  args: Fields;
  targetId?: string;
  targetKind?: MessagingTargetKind;
  taskId: string;
  agentId?: string;
  incognito?: boolean;
  proactive?: boolean;
  signal: AbortSignal;
}
export interface MessagingActionResult {
  detail: string;
  data?: unknown;
  deliveryId?: string;
  deliveryStatus?: 'sent' | 'filtered' | 'silenced';
  chunkCount?: number;
}

// Describe only what the recipient saw. Never serialize action arguments,
// provider payloads, local paths or attachment bytes into conversation history.
function deliveredText(action: string, args: Fields, forwardedText: string) {
  switch (action) {
    case 'edit':
    case 'reply':
      return string(args.text);
    case 'delete':
      return '';
    case 'forward':
      return forwardedText.trim() || '[Forwarded message]';
    case 'send_file':
    case 'send_image':
    case 'send_voice': {
      const kind = action === 'send_file' ? 'File' : action === 'send_image' ? 'Image' : 'Voice message';
      const name = string(args.name);
      const label = /^[a-z0-9][a-z0-9 _().-]{0,79}\.[a-z0-9]{1,10}$/i.test(name)
        ? `[${kind}: ${name}]`
        : `[${kind}]`;
      return [label, string(args.caption)].filter(Boolean).join('\n');
    }
  }
}

export async function executeMessagingAction(input: MessagingActionInput): Promise<MessagingActionResult> {
  const { config, action, taskId, agentId, signal, targetId, targetKind } = input;
  if (!taskId) throw Error('An active messaging task is required.');
  const spec = listMessagingActions(config.id, config).find((a) => a.action === action);
  if (!spec) throw Error('Unsupported action on the selected messaging account.');
  const args = validateMessagingArgs(config.id, action, input.args, config);
  if (args.filePath !== undefined) throw Error('Authorize this file through OpenDeskMate before sending.');
  if (spec.targetRequired) assertMessagingTarget(config, targetKind, targetId);
  if (action === 'forward') assertMessagingTarget(config, args.sourceKind, args.sourceId);
  assertMessagingCurrent(input);
  const request = { ...input, args };
  if (action === 'send') {
    const result = await sendConnectorOutboundMessage({
      ...input,
      connectorId: config.id,
      connectorInstanceId: config.instanceId,
      accountId: config.accountId,
      proactive: !!input.proactive,
      text: String(args.text),
    });
    const { deliveryId, deliveryStatus, chunkCount, messageId } = result;
    return {
      deliveryId,
      deliveryStatus,
      chunkCount,
      detail:
        deliveryStatus === 'sent'
          ? 'Messaging service accepted all message parts.'
          : 'Not sent. The message was ' + deliveryStatus + '.',
      data: { messageId, chunkCount },
    };
  }
  if (usesLocalContacts(request))
    return {
      detail: 'Saved and recently observed permitted contacts on this device.',
      data: localMessagingContacts(request),
    };
  if (input.proactive && spec.risk !== 'read') assertNotificationAllowed(config, true);
  let saveReplyContext: (() => void) | undefined;
  async function perform(deliveryId?: string) {
    const token = await messagingCredential(config);
    assertMessagingCurrent(input);
    const http = messagingHttp({ ...input, token });
    let forwardedText = '';
    const data = await runMessagingProvider(request, http, (text) => {
      forwardedText = text;
    });
    assertMessagingCurrent(input);
    if (action === 'download_attachment') return data;
    const result =
      action === 'list_contacts' || action === 'search_contacts'
        ? { ...record(data), saved: localMessagingContacts(request).contacts }
        : data;
    const safe = JSON.stringify(result, (_k, v) => (typeof v === 'string' ? http.redact(v) : v));
    if (safe.length > 80000) throw Error('Messaging result is too large. Request fewer messages.');
    const output: unknown = JSON.parse(safe);
    if (deliveryId && agentId && targetKind && targetId) {
      saveReplyContext = () => {
        const text = deliveredText(action, args, forwardedText);
        if (text === undefined) return;
        const receipt = record(output);
        // Matrix edits and redactions produce new events. Update the original.
        const id = action === 'edit' || action === 'delete' ? args.messageId : receipt.messageId;
        rememberMessagingSend({
          config,
          token,
          targetKind,
          targetId,
          deliveryId,
          action,
          messageId: http.redact(string(id)) || undefined,
          threadId: string(receipt.threadId) || undefined,
          text: input.incognito ? '' : http.redact(text),
          incognito: input.incognito,
        });
      };
    }
    return output;
  }
  if (spec.risk === 'read') return { detail: 'Read the permitted provider result.', data: await perform() };
  // Treat a media upload, forward or reaction as a single operation. Never retry
  // an accepted/uncertain mutation or store private payloads in the activity log.
  const bodyKey =
    typeof args.text === 'string' ? 'text' : typeof args.caption === 'string' ? 'caption' : undefined;
  const text = bodyKey ? String(args[bodyKey]) : action;
  const delivery = createConnectorDelivery({
    connectorId: config.id,
    connectorInstanceId: config.instanceId,
    accountId: config.accountId || config.instanceId,
    targetId,
    targetKind,
    text,
    taskId,
    splitLimit: 20000,
    maxRetries: 0,
    metadata: {
      action,
      hidePreview: 'true',
      ...(agentId && { agentId }),
      ...(input.incognito && { incognito: 'true' }),
    },
  });
  const deliveryId = delivery.record.id;
  if (delivery.silenced) {
    return {
      deliveryId,
      deliveryStatus: delivery.record.internalFiltered ? 'filtered' : 'silenced',
      chunkCount: 0,
      detail: 'Not sent. The message was suppressed.',
    };
  }
  if (bodyKey) args[bodyKey] = delivery.text;
  let data: unknown;
  try {
    await sendConnectorDeliveryChunks(
      deliveryId,
      delivery.chunks,
      async () => {
        data = await perform(deliveryId);
      },
      { maxRetries: 0 },
    );
    if (getConnectorDelivery(deliveryId)?.status !== 'sent' || !data)
      throw Error('No matching provider receipt was returned.');
  } catch (error) {
    throw Object.assign(
      new Error(error instanceof Error ? error.message : 'Delivery uncertain. Check the conversation first.'),
      { deliveryId },
    );
  }
  try {
    saveReplyContext?.();
  } catch {
    // Delivery was confirmed. A cache issue must never trigger another send.
  }
  return {
    detail: 'Messaging service accepted the requested action.',
    deliveryId,
    deliveryStatus: 'sent',
    chunkCount: 1,
    data,
  };
}
