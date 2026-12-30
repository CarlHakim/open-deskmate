import { createHash } from 'node:crypto';
import type { GatewayConnectorExtensionConfig, MessagingTargetKind } from '@accomplish/shared';
import { getDefaultAgentId } from '../../store/agents';
import { listGatewayConnectorExtensionConfigs } from '../../store/gatewayConnectorExtensions';
import { allowedMessagingTarget, messagingAccess, messagingDecision } from '../messaging-policy';
import { listMessagingActions } from '../messaging-catalog';
import { sendConnectorOutboundMessage } from '../connector-outbound';
import { onDeviceClosed } from './events';
import type { WebContext } from './context';
import { visibleTask } from './workspaces';

export function recipients(config: GatewayConnectorExtensionConfig, agent: string, defaultAgent: string) {
  const spec = listMessagingActions(config.id, config).find((a) => a.action === 'send');
  const mode = messagingAccess(config, agent, defaultAgent);
  if (!spec || messagingDecision(config, agent, mode, spec) === 'deny') return [];
  const found = new Map<
    string,
    { key: string; label: string; targetId: string; targetKind: MessagingTargetKind }
  >();
  const add = (id: string, kind: MessagingTargetKind, name?: string) => {
    if (!allowedMessagingTarget(config, kind, id)) return;
    const label = [config.name || config.id, kind, name, id].filter(Boolean).join(' · ');
    const key = createHash('sha256')
      .update(JSON.stringify([agent, config.id, config.instanceId, config.updatedAt, kind, id]))
      .digest('hex');
    found.set(key, { key, label, targetId: id, targetKind: kind });
  };
  config.allowedUserIds?.forEach((id) => add(id, 'dm'));
  config.allowedGroupIds?.forEach((id) => add(id, 'group'));
  config.allowedChannelIds?.forEach((id) => add(id, 'channel'));
  config.contacts?.forEach((c) => add(c.id, c.kind, c.name));
  return [...found.values()];
}

export async function delivery(ctx: WebContext, op: string, input: Record<string, unknown>) {
  ctx.require('send');
  const task = visibleTask(ctx, input.taskId);
  ctx.require(task.buildMode ? 'build' : 'chat');
  if (!task.agentId || task.privacyMode === 'incognito' || task.status !== 'completed')
    throw new Error('Choose a completed regular conversation.');
  const agentId = task.agentId;
  const message = task.messages.find((m) => m.id === input.messageId && m.type === 'assistant');
  if (!message || message.content.length > 20000 || !message.content.trim())
    throw new Error('Choose an answer with up to 20,000 characters.');
  const targets = listGatewayConnectorExtensionConfigs().flatMap((c) =>
    recipients(c, agentId, getDefaultAgentId()).map((t) => ({ ...t, config: c }))
  );
  if (op === 'delivery.targets') return targets.map(({ key, label }) => ({ key, label }));
  const target = targets.find((t) => t.key === input.key);
  if (!target || input.confirm !== true || input.text !== message.content)
    throw new Error('The answer or recipient changed. Review it again before sending.');
  const controller = new AbortController();
  const off = onDeviceClosed((id) => {
    if (id === ctx.deviceId) controller.abort();
  });
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const { config, targetKind, targetId } = target;
    const { deliveryStatus, chunkCount } = await sendConnectorOutboundMessage({
      connectorId: config.id,
      connectorInstanceId: config.instanceId,
      targetKind,
      targetId,
      agentId,
      taskId: task.id,
      text: message.content,
      proactive: false,
      signal: controller.signal,
    });
    return { deliveryStatus, chunkCount };
  } finally {
    clearTimeout(timer);
    off();
  }
}
