import Store from 'electron-store';
import { createHash, randomUUID } from 'node:crypto';
import type {
  MessagingSchedule,
  GatewayConnectorExtensionConfig as Config,
  MessagingContact,
} from '@accomplish/shared';
import { getAgent, getDefaultAgentId } from '../store/agents';
import { listGatewayConnectorExtensionConfigs } from '../store/gatewayConnectorExtensions';
import { messagingCredential } from './messaging-http';
import { openMessage, sealMessage } from '../store/messaging-secrets';
import { allowedMessagingTarget, messagingAccess, resolveMessagingAccount } from './messaging-policy';

type Row = MessagingSchedule & { sealed?: string };
let db: Store<{ jobs: Row[] }> | undefined;
function database() {
  return (db ??= new Store<{ jobs: Row[] }>({ name: 'messaging-schedules', defaults: { jobs: [] } }));
}
const rows = () => database().get('jobs');
function replace(row: Row) {
  const others = rows().filter((r) => r.id !== row.id);
  const live = others.filter((r) => r.status === 'pending' || r.status === 'sending');
  const history = others.filter((r) => !live.includes(r)).slice(0, 199);
  if (row.status !== 'pending') {
    delete row.sealed;
  }
  database().set('jobs', [row, ...live, ...history]);
}

export function listMessagingSchedules(): MessagingSchedule[] {
  return rows().map(({ sealed: _, ...job }) => job);
}
export function cancelMessagingSchedule(id: string) {
  const job = rows().find((j) => j.id === id && j.status === 'pending');
  if (!job) return false;
  replace({ ...job, status: 'cancelled', detail: 'Cancelled before dispatch.' });
  return true;
}
export function removeMessagingSchedules(connectorId: string, instanceId: string) {
  database().set(
    'jobs',
    rows().filter((j) => j.connectorId !== connectorId || j.instanceId !== instanceId),
  );
}

export async function messagingFingerprint(c: Config) {
  const secret = await messagingCredential(c);
  if (!secret) throw Error('This account has no saved credential. Connect the account in Settings.');
  return createHash('sha256')
    .update(JSON.stringify([c, secret]))
    .digest('hex');
}

export function scheduleMessage(
  config: Config,
  agentId: string,
  recipient: MessagingContact,
  at: string,
  text: string,
  fingerprint: string,
) {
  const when = Date.parse(at);
  if (!Number.isFinite(when) || when <= Date.now()) throw Error('Choose a future time with a UTC offset.');
  const current = rows().filter((r) => r.status === 'pending');
  if (current.length >= 200) throw Error('There are already 200 pending messages.');
  const time = new Date(when).toISOString();
  if (
    current.some(
      (r) =>
        r.agentId === agentId &&
        r.connectorId === config.id &&
        r.instanceId === config.instanceId &&
        r.targetKind === recipient.kind &&
        r.targetId === recipient.id &&
        r.at === time,
    )
  ) {
    throw Error('A message is already scheduled for this recipient at that time. Check Activity.');
  }
  const id = randomUUID();
  const job: MessagingSchedule = {
    id,
    agentId,
    connectorId: config.id,
    instanceId: config.instanceId,
    targetKind: recipient.kind,
    targetId: recipient.id,
    at: time,
    status: 'pending',
  };
  // Bind the approved envelope to the encrypted text. Editing a target or time must invalidate it.
  replace({ ...job, sealed: sealMessage(JSON.stringify({ job, text, fingerprint })) });
  return job;
}

let working = false;
let timer: ReturnType<typeof setInterval> | undefined;
const sending = new Set<AbortController>();
export function stopMessagingSchedules() {
  if (timer) clearInterval(timer);
  timer = undefined;
  for (const entry of sending) entry.abort();
}
export async function runDueMessages() {
  if (working) return;
  working = true;
  try {
    for (const job of rows().filter((r) => r.status === 'pending' && Date.parse(r.at) <= Date.now())) {
      const abort = new AbortController();
      sending.add(abort);
      let attempted = false;
      try {
        const { sealed, ...envelope } = job;
        const decoded = JSON.parse(openMessage(sealed!));
        if (
          JSON.stringify(envelope) !== JSON.stringify(decoded.job) ||
          Date.now() - Date.parse(job.at) > 15 * 60_000 ||
          getAgent(job.agentId)?.id !== job.agentId
        )
          throw Error();
        const { executeMessagingAction } = await import('./messaging-actions');
        const lookup = () =>
          resolveMessagingAccount(
            listGatewayConnectorExtensionConfigs(job.connectorId),
            job.agentId,
            getDefaultAgentId(),
            { connector: job.connectorId, connectorInstanceId: job.instanceId },
          );
        const c = lookup();
        if (
          (await messagingFingerprint(c)) !== decoded.fingerprint ||
          JSON.stringify(lookup()) !== JSON.stringify(c)
        )
          throw Error();
        const mode = messagingAccess(c, job.agentId, getDefaultAgentId());
        if (
          !allowedMessagingTarget(c, job.targetKind, job.targetId) ||
          !['write', 'ask', 'custom'].includes(mode) ||
          (mode === 'custom' && !c.allowedActionsByAgent?.[job.agentId]?.includes('schedule'))
        )
          throw Error();
        if (!rows().some((r) => r.id === job.id && r.status === 'pending')) continue;
        abort.signal.throwIfAborted();
        // Claim durably before any external side effect. Never retry a send after an uncertain exit.
        replace({ ...job, status: 'sending' });
        attempted = true;
        const result = await executeMessagingAction({
          config: c,
          action: 'send',
          args: { text: decoded.text },
          targetId: job.targetId,
          targetKind: job.targetKind,
          agentId: job.agentId,
          taskId: 'messaging-schedule-' + job.id,
          proactive: false,
          signal: abort.signal,
        });
        if (rows().some((r) => r.id === job.id))
          replace({
            ...job,
            status: result.deliveryStatus === 'sent' && result.deliveryId ? 'sent' : 'failed',
            deliveryId: result.deliveryId,
            detail:
              result.deliveryStatus === 'sent' && result.deliveryId
                ? 'Accepted by the messaging service.'
                : 'Delivery was not confirmed.',
          });
      } catch {
        if (rows().some((r) => r.id === job.id && (r.status === 'pending' || r.status === 'sending')))
          replace({
            ...job,
            status: attempted ? 'unknown' : 'failed',
            detail: attempted
              ? 'Delivery uncertain. Check the conversation before resending.'
              : 'Not sent. Check the scheduled time, connection and permissions.',
          });
      } finally {
        sending.delete(abort);
      }
    }
  } finally {
    working = false;
  }
}
export function startMessagingSchedules() {
  if (timer) return;
  for (const row of rows())
    if (row.status === 'sending')
      replace({
        ...row,
        status: 'unknown',
        detail: 'Interrupted during delivery. Check the conversation first.',
      });
  const tick = () => void runDueMessages().catch(() => console.warn('Could not check scheduled messages.'));
  timer = setInterval(tick, 15_000);
  timer.unref();
  tick();
}
