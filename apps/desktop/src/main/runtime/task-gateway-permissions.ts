import { hasMessagingRecipient } from '../services/messaging-permissions';
import type { GatewayConnectorExtensionId, PermissionRequest } from '@accomplish/shared';
import { sendConnectorOutboundMessage } from '../services/connector-outbound';
import type { GatewayRouteContext } from './task-dispatch-runtime';

const SUPPORTED_GATEWAY_CONNECTOR_IDS = new Set<GatewayConnectorExtensionId>([
  'discord',
  'telegram',
  'slack',
  'matrix',
  'msteams',
  'mattermost',
  'googlechat',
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
]);

function asGatewayConnectorId(input: string | undefined): GatewayConnectorExtensionId | null {
  const normalized = (input ?? '').trim().toLowerCase();
  if (!normalized) return null;
  return SUPPORTED_GATEWAY_CONNECTOR_IDS.has(normalized as GatewayConnectorExtensionId)
    ? (normalized as GatewayConnectorExtensionId)
    : null;
}

export function toPermissionRequest(input: unknown): PermissionRequest | null {
  if (!input || typeof input !== 'object') return null;
  const request = input as PermissionRequest;
  if (!request.id || !request.taskId) return null;
  return request;
}

export async function sendGatewayPermissionPrompt(params: {
  route?: GatewayRouteContext;
  request: PermissionRequest;
}): Promise<void> {
  // The pending-request handler notifies bound messengers through their
  // original reply path. Other gateway sources have no trusted remote identity.
  if (hasMessagingRecipient(params.request.taskId)) return;
  const route = params.route;
  if (!route?.channel || !route.peerKind || !route.peerId) return;
  const connectorId = asGatewayConnectorId(route.channel);
  if (!connectorId) return;
  try {
    await sendConnectorOutboundMessage({
      connectorId,
      connectorInstanceId: route.connectorInstanceId,
      accountId: route.accountId,
      targetId: route.peerId,
      targetKind: route.peerKind,
      text: 'This task needs a decision. Review it in OpenDeskMate on the PC.',
    });
  } catch {
    console.warn('[TaskDispatch] Review this permission on the desktop. The notification failed.');
  }
}
