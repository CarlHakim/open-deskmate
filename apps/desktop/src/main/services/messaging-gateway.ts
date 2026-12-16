import { dialog } from 'electron';
import { createHash } from 'node:crypto';
import type {
  MessagingContact,
  GatewayConnectorExtensionConfig as Config,
  MessagingActionSpec,
} from '@accomplish/shared';
import { getDefaultAgentId, getAgent } from '../store/agents';
import { getConnectorDelivery, forgetPrivateDeliveries } from '../store/connectorDeliveries';
import { listGatewayConnectorExtensionConfigs } from '../store/gatewayConnectorExtensions';
import type { ToolScope } from '../runtime/task-tool-scope';
import { getUserPresenceState } from './user-presence';
import { messagingOperations, messagingArguments } from './messaging-operations';
import {
  resolveMessagingAccount,
  resolveRecipient,
  messagingAccess,
  messagingDecision,
} from './messaging-policy';
import {
  messagingFingerprint,
  listMessagingSchedules,
  scheduleMessage,
  cancelMessagingSchedule,
} from './messaging-schedules';
import { downloadChunk, messagingMedia, rememberDownload } from './messaging-media';
import { recordedBuilds } from './harness-lab/recorded-builds';
import { executeMessagingAction } from './messaging-actions';

type Input = Record<string, unknown>;
type Receipt = { detail: string; data?: unknown; deliveryId?: string; deliveryStatus?: string };
type Route = 'list' | 'discover' | 'execute';
const seen = new WeakMap<AbortSignal, Map<string, Receipt | 'running' | 'uncertain'>>();
const privateScopes = new WeakSet<AbortSignal>();
function field(value: unknown, length: number, required = false) {
  if (value === undefined && !required) return;
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.trim() !== value ||
    value.length > length ||
    /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value)
  )
    throw Error('Provide valid account, action and recipient identifiers.');
  return value.trim();
}
function verify(scope: ToolScope, signal: AbortSignal) {
  if (signal.aborted || !scope.taskId || !scope.agentId || getAgent(scope.agentId)?.id !== scope.agentId)
    throw Error('This messaging task is no longer active.');
}
function checkNotifications(config: Config, proactive: boolean) {
  if (!proactive) return;
  if (config.notifications === 'off')
    throw Error('Unsolicited notifications are disabled for this connection.');
  if (config.notifications !== 'always' && getUserPresenceState().active)
    throw Error('User is active. Reply in the app instead of sending a proactive notification.');
}
async function approve(
  scope: ToolScope,
  config: Config,
  action: string,
  recipient: MessagingContact | undefined,
  args: Input,
  signal: AbortSignal,
) {
  if (!scope.allowUserQuestions)
    throw Error('This operation needs an interactive decision. Ask the owner in the main chat.');
  const cancel = new AbortController();
  const close = () => cancel.abort();
  const timer = setTimeout(close, 90_000);
  signal.addEventListener('abort', close, { once: true });
  const data = JSON.stringify(
    args,
    (key, value) => (/password|secret|token|key|base64|authorization/i.test(key) ? '[hidden]' : value),
    2,
  );
  const detail = [
    'Account  ' + [config.id, config.instanceId, config.name, config.accountId].filter(Boolean).join(' / '),
    recipient && 'Recipient  ' + recipient.name + ' (' + recipient.kind + ', ' + recipient.id + ')',
    action === 'schedule' && 'This authorizes one future delivery at the specified time.',
    data.slice(0, 2000),
    data.length > 2000 && 'Preview shortened. Cancel if you are unsure about the complete contents.',
  ]
    .filter(Boolean)
    .join('\n')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
  try {
    const choice = await dialog.showMessageBox({
      type: 'question',
      title: 'OpenDeskMate messaging',
      message: 'Allow ' + scope.agentId + ' to ' + action.replaceAll('_', ' ') + '?',
      detail,
      buttons: ['Cancel', 'Allow once'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal: cancel.signal,
    });
    if (choice.response !== 1 || cancel.signal.aborted)
      throw Error('Permission declined or timed out. Do not retry or use a different tool.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
  }
}

function receiptStatus(config: Config, scope: ToolScope, id: string, action: string): Receipt {
  const schedule =
    !scope.incognito &&
    listMessagingSchedules().find(
      (s) =>
        s.id === id &&
        s.instanceId === config.instanceId &&
        s.connectorId === config.id &&
        s.agentId === scope.agentId,
    );
  if (schedule) {
    if (action === 'cancel_schedule') {
      if (!cancelMessagingSchedule(id)) throw Error('The schedule is no longer pending.');
      return { deliveryId: id, deliveryStatus: 'cancelled', detail: 'Cancelled the pending message.' };
    }
    return {
      deliveryId: id,
      deliveryStatus: schedule.status,
      detail: 'Scheduled message is ' + schedule.status + '.',
      data: { at: schedule.at, deliveryId: schedule.deliveryId },
    };
  }
  const record = action === 'get_delivery_status' && getConnectorDelivery(id);
  if (
    !record ||
    record.connectorId !== config.id ||
    record.connectorInstanceId !== config.instanceId ||
    (record.accountId && record.accountId !== (config.accountId || config.instanceId)) ||
    (record.metadata?.agentId ? record.metadata.agentId !== scope.agentId : record.taskId !== scope.taskId) ||
    (scope.incognito && record.taskId !== scope.taskId) ||
    (record.metadata?.incognito === 'true') !== !!scope.incognito
  )
    throw Error('No matching receipt for this account and agent.');
  return {
    deliveryId: id,
    deliveryStatus: record.status,
    detail: 'Delivery status is ' + record.status + '.',
    data: { updatedAt: record.updatedAt, retries: record.retryCount },
  };
}

function permitted(scope: ToolScope, config: Config, spec: MessagingActionSpec) {
  const access = messagingAccess(config, scope.agentId, getDefaultAgentId());
  if (
    (!scope.allowUserQuestions && spec.action === 'schedule') ||
    (scope.incognito && ['schedule', 'cancel_schedule'].includes(spec.action))
  )
    return 'deny';
  const decision = messagingDecision(config, scope.agentId, access, spec);
  return decision === 'confirm' && !scope.allowUserQuestions ? 'deny' : decision;
}

export async function messagingGateway(route: Route, input: Input, scope: ToolScope, signal: AbortSignal) {
  verify(scope, signal);
  const agent = scope.agentId;
  const defaultId = getDefaultAgentId();
  if (route === 'list') {
    const connectors = listGatewayConnectorExtensionConfigs().flatMap((c) => {
      const access = messagingAccess(c, agent, defaultId);
      if (access === 'disabled') return [];
      return [
        {
          connector: c.id,
          connectorInstanceId: c.instanceId,
          accountId: c.accountId,
          name: c.name,
          access,
          notifications: c.notifications ?? 'away',
        },
      ];
    });
    return { connectors };
  }
  const selector = {
    connector: field(input.connector, 64, true)!.toLowerCase(),
    connectorInstanceId: field(input.connectorInstanceId, 128),
    accountId: field(input.accountId, 128),
  };
  const lookup = () =>
    resolveMessagingAccount(listGatewayConnectorExtensionConfigs(), agent, getDefaultAgentId(), selector);
  const config = lookup();
  const key = [agent, scope.taskId, config.id, config.instanceId, config.updatedAt].join('/');
  const action = field(input.action, 96, route === 'execute')?.toLowerCase();
  const account = {
    connector: config.id,
    connectorInstanceId: config.instanceId,
    accountId: config.accountId,
  };
  const specs = messagingOperations(config);
  if (route === 'discover') {
    const actions = specs.flatMap((spec) => {
      const decision = permitted(scope, config, spec);
      return decision === 'deny' || (action && spec.action !== action)
        ? []
        : [{ ...spec, requiresApproval: decision === 'confirm' }];
    });
    if (!actions.length) throw Error('No matching operation is available to this agent in this task.');
    return { ...account, actions };
  }
  const spec = specs.find((s) => s.action === action);
  if (!spec || !action) throw Error('Unknown messaging action. Check messaging_discover.');
  if (scope.incognito && !privateScopes.has(signal)) {
    privateScopes.add(signal);
    signal.addEventListener('abort', () => forgetPrivateDeliveries(scope.taskId), { once: true });
  }
  const started = Date.now();
  let dispatched = false,
    approvalMs = 0,
    size = 0;
  let outcome: 'denied' | 'failed' | 'success' | 'duplicate' = 'denied';
  const history = seen.get(signal) ?? new Map<string, Receipt | 'running' | 'uncertain'>();
  seen.set(signal, history);
  let fingerprint: string | undefined;
  const proactive = !scope.allowUserQuestions || input.proactive === true;
  try {
    const decision = permitted(scope, config, spec);
    if (decision === 'deny') throw Error('This action is outside the agent permissions for this task.');
    outcome = 'failed';
    if (
      !spec.targetRequired &&
      [input.targetId, input.recipient, input.targetKind].some((value) => value !== undefined)
    ) {
      throw Error('This action does not accept a recipient. Check messaging_discover.');
    }
    let args = messagingArguments(config, action, input.args);
    const recipient = spec.targetRequired
      ? resolveRecipient(config, {
          recipient: field(input.recipient, 100),
          targetId: field(input.targetId, 256),
          targetKind: field(input.targetKind, 16),
        })
      : undefined;
    if (recipient && (spec.risk === 'send' || spec.risk === 'write' || spec.risk === 'delete'))
      checkNotifications(config, proactive);
    const target = { targetId: recipient?.id, targetKind: recipient?.kind };
    const receipt = (result: Receipt) => ({ ...account, ...target, action, ...result });
    if (action === 'get_delivery_status' || action === 'get_attachment_chunk') {
      const read =
        action === 'get_delivery_status'
          ? receiptStatus(config, scope, String(args.deliveryId), action)
          : {
              detail: 'Read an attachment chunk.',
              data: downloadChunk(key, String(args.attachmentId), Number(args.offset ?? 0)),
            };
      size = Buffer.byteLength(JSON.stringify(read));
      outcome = 'success';
      return receipt(read);
    }
    const stamp = await messagingFingerprint(config);
    let preview = args;
    if (['send_file', 'send_voice', 'send_image'].includes(action)) {
      const prepared = await messagingMedia(args, scope.workingDirectory);
      args = prepared.args;
      preview = prepared.preview;
    }
    verify(scope, signal);
    if (spec.risk !== 'read') {
      const hash = createHash('sha256')
        .update(JSON.stringify([key, action, target, preview]))
        .digest('hex');
      const previous = history.get(hash);
      if (previous) {
        outcome = 'duplicate';
        if (typeof previous === 'string')
          throw Error(
            'The same request is running or its outcome is uncertain. Check the conversation before any further action.',
          );
        return { ...receipt(previous), duplicatePrevented: true };
      }
      fingerprint = hash;
      history.set(hash, 'running');
    }
    if (decision === 'confirm') {
      outcome = 'denied';
      const time = Date.now();
      try {
        await approve(scope, config, action, recipient, preview, signal);
      } finally {
        approvalMs = Date.now() - time;
      }
    }
    const now = lookup();
    if (
      (await messagingFingerprint(now)) !== stamp ||
      JSON.stringify(lookup()) !== JSON.stringify(config) ||
      permitted(scope, now, spec) !== decision
    )
      throw Error('Account or permissions changed. Review the intended destination again.');
    verify(scope, signal);
    if (recipient && spec.risk !== 'read') checkNotifications(now, proactive);
    outcome = 'failed';
    let result: Receipt;
    if (action === 'schedule') {
      if (proactive) throw Error('Schedule messages only from an explicit interactive request.');
      const job = scheduleMessage(config, agent, recipient!, String(args.at), String(args.text), stamp);
      result = {
        deliveryId: job.id,
        deliveryStatus: 'pending',
        detail: 'Scheduled for ' + job.at + '. No message has been sent yet.',
      };
    } else if (action === 'cancel_schedule')
      result = receiptStatus(config, scope, String(args.deliveryId), action);
    else {
      if (action === 'send_choices') {
        args = {
          text: [
            args.question,
            ...(args.options as string[]).map((v, i) => i + 1 + '. ' + v),
            'Reply with the number or your own answer.',
          ].join('\n'),
        };
      }
      dispatched = true;
      result = await executeMessagingAction({
        config,
        action: action === 'send_choices' ? 'send' : action,
        args,
        ...target,
        agentId: agent,
        taskId: scope.taskId,
        incognito: scope.incognito,
        proactive,
        signal,
      });
      if (action === 'download_attachment') result.data = rememberDownload(key, result.data, signal);
      if (spec.risk !== 'read' && (result.deliveryStatus !== 'sent' || !result.deliveryId)) {
        throw Error(
          'Delivery was ' +
            (result.deliveryStatus ?? 'unconfirmed') +
            '. Do not report a successful send.' +
            (result.deliveryId ? ' Receipt ' + result.deliveryId : ''),
        );
      }
    }
    size = Buffer.byteLength(JSON.stringify(result));
    outcome = 'success';
    if (fingerprint) history.set(fingerprint, result);
    return receipt(result);
  } catch (error) {
    if (fingerprint) {
      if (dispatched) history.set(fingerprint, 'uncertain');
      else history.delete(fingerprint);
    }
    const message =
      (error instanceof Error ? error.message : 'Messaging request failed.') +
      (error instanceof Error && 'deliveryId' in error ? ' Receipt ' + error.deliveryId : '');
    const hint =
      outcome === 'denied'
        ? 'Respect this decision. Never try another account or tool.'
        : dispatched && spec.risk !== 'read'
          ? 'Check the destination before retrying. Do not repeat an uncertain change.'
          : 'Review messaging_discover or ask for clarification.';
    throw Object.assign(Error((dispatched ? '' : 'Not executed. ') + message.slice(0, 550)), {
      recovery: hint,
    });
  } finally {
    if (!scope.incognito && scope.build) {
      try {
        recordedBuilds()?.messagingAttempt(
          scope.taskId,
          outcome,
          Date.now() - started,
          approvalMs,
          size,
          spec.risk === 'send' && action !== 'schedule',
        );
      } catch {
        /* Optional observations do not change delivery. */
      }
    }
  }
}

export function legacyMessagingSend(input: Input, scope: ToolScope, signal: AbortSignal) {
  return messagingGateway('execute', { ...input, action: 'send', args: { text: input.text } }, scope, signal);
}
