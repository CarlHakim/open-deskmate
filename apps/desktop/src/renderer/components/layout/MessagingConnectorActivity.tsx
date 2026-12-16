import { useEffect, useState } from 'react';
import { getAccomplish } from '@/lib/accomplish';
import type {
  GatewayConnectorExtensionState as Entry,
  GatewayConnectorRuntimeStatus as Status,
  GatewayConnectorRuntimeTestResult as Test,
  ConnectorDeliveryRecord as Delivery,
  MessagingSchedule,
} from '@accomplish/shared';
import { formatIsoDateTime as when } from './SettingsDialog.shared';
import { type Agent, button, card, muted } from './MessagingControls';

type Props = {
  entry: Entry;
  status?: Status;
  test?: Test;
  agents: Agent[];
  revision: number;
  run: (fn: () => Promise<void>) => void;
  refresh: () => Promise<void>;
};
export function Activity({ entry, status, test, agents, revision, run, refresh }: Props) {
  const api = getAccomplish(),
    {
      definition: { id },
      config,
    } = entry;
  const [schedules, setSchedules] = useState<MessagingSchedule[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [changes, change] = useState(0);
  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError('');
    async function load() {
      const [history, future] = await Promise.allSettled([
        api.listConnectorDeliveries?.({ limit: 150 }),
        api.listMessagingSchedules?.(),
      ]);
      if (stale) return;
      setDeliveries(
        history.status === 'fulfilled'
          ? (history.value?.deliveries ?? []).filter(
              (row) => row.connectorId === id && (row.connectorInstanceId ?? 'default') === config.instanceId,
            )
          : [],
      );
      setSchedules(
        future.status === 'fulfilled'
          ? (future.value ?? []).filter(
              (row) => row.connectorId === id && row.instanceId === config.instanceId,
            )
          : [],
      );
      if (history.status === 'rejected' || future.status === 'rejected')
        setError('Some activity could not be loaded. Refresh to try again.');
      setLoading(false);
    }
    void load();
    return () => {
      stale = true;
    };
  }, [revision, changes, id, config.instanceId]);
  const destination = (targetId?: string, kind?: string) => {
    const contact = config.contacts?.find((c) => c.id === targetId && c.kind === kind);
    return contact ? contact.name + ' · ' + contact.id : (targetId ?? 'Conversation');
  };
  const health = status?.deliveryHealth;
  return (
    <div className="space-y-3">
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">Connection status</h4>
          <button
            type="button"
            className={button}
            disabled={loading}
            onClick={() =>
              run(async () => {
                await refresh();
                change((n) => n + 1);
              })
            }
          >
            Refresh activity
          </button>
        </div>
        {test && (
          <p
            className={
              test.ok ? 'text-xs text-emerald-700 dark:text-emerald-300' : 'text-xs text-destructive'
            }
          >
            Test result: {test.detail}
          </p>
        )}
        <p className={muted}>
          A connection test checks saved credentials or runtime status. Verify delivery by sending a message
          from the service and checking the reply.
        </p>
        {status ? (
          <div className={muted}>
            <p>
              {status.configured ? 'Configured' : 'Needs setup'} ·{' '}
              {status.running ? 'Runtime on' : 'Runtime off'}
              {status.botUserId ? ' · Bot ' + status.botUserId : ''}
              {status.accountId ? ' · Account ' + status.accountId : ''}
            </p>
            <p>
              {status.lastStartAt && 'Last start ' + when(status.lastStartAt)}{' '}
              {status.lastPollAt && 'Last poll ' + when(status.lastPollAt)}
            </p>
            {status.lastError && <p className="text-destructive">{status.lastError}</p>}
            {status.detail && <p>{status.detail}</p>}
            {health && (
              <p>
                Delivery {health.status} · {health.pendingCount} pending · {health.sendingCount} sending ·{' '}
                {health.retryingCount} retrying · {health.failedCount} failed
              </p>
            )}
            {health?.lastFailureReason && (
              <p className="text-destructive">
                {health.lastFailureReason} {when(health.lastFailedAt)}
              </p>
            )}
          </div>
        ) : (
          <p className={muted}>No status reported yet.</p>
        )}
        {error && (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
      </section>
      <section className={card}>
        <h4 className="text-sm font-semibold">Scheduled messages</h4>
        <p className={muted}>
          Schedules carry text only. Keep OpenDeskMate running. Messages more than 15 minutes overdue expire.
          Changing account settings or credentials invalidates pending deliveries.
        </p>
        {!loading && !schedules.length && <p className={muted}>No scheduled messages for this account.</p>}
        {schedules.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-xs">
            <div className="mr-auto">
              <strong>{destination(s.targetId, s.targetKind)}</strong> · {s.status}
              <p className={muted}>
                {when(s.at)} · {agents.find((a) => a.id === s.agentId)?.name || s.agentId}
              </p>
              {s.detail && <p className={muted}>{s.detail}</p>}
            </div>
            {s.status === 'pending' && (
              <button
                type="button"
                className={button}
                onClick={() =>
                  run(async () => {
                    if (
                      !window.confirm(
                        'Cancel the scheduled message to ' +
                          destination(s.targetId, s.targetKind) +
                          ' at ' +
                          when(s.at) +
                          '?',
                      )
                    )
                      return;
                    const ok = await api.cancelMessagingSchedule(s.id);
                    change((n) => n + 1);
                    if (!ok)
                      throw Error('This message is no longer pending. Check its current delivery status.');
                  })
                }
              >
                Cancel scheduled message
              </button>
            )}
          </div>
        ))}
      </section>
      <section className={card}>
        <h4 className="text-sm font-semibold">Recent deliveries</h4>
        <p className={muted}>
          For this account, from the latest 150 records. Check the destination before retrying an uncertain
          send.
        </p>
        {!loading && !deliveries.length && <p className={muted}>No recent deliveries for this account.</p>}
        <div className="max-h-80 space-y-2 overflow-auto">
          {deliveries.map((d) => (
            <div key={d.id} className="border-t border-border pt-2 text-xs">
              <strong>{destination(d.targetId, d.targetKind)}</strong> · {d.direction} · {d.status}
              <p className={muted}>
                {when(d.updatedAt)} · {d.chunkCount} parts · {d.attachmentCount} attachments · {d.retryCount}{' '}
                retries
              </p>
              {(d.failureReason || d.lastError) && (
                <p className="text-destructive">{d.failureReason || d.lastError}</p>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
