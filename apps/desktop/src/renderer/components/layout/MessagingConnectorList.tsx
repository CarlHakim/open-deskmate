import { useState, type ReactNode } from 'react';
import { AlertTriangle, Filter, Plus, Search } from 'lucide-react';
import type { GatewayConnectorExtensionState, GatewayConnectorRuntimeStatus } from '@accomplish/shared';
import { bridgeConnector, guides } from './messaging-settings';

export function describeConnector(
  entry: GatewayConnectorExtensionState,
  statuses: Map<string, GatewayConnectorRuntimeStatus>,
) {
  const { config, definition, runtimeKey, secretSet } = entry;
  const status =
    statuses.get(runtimeKey) ?? statuses.get(definition.id + ':' + (config.instanceId ?? 'default'));
  const bridge = status?.mode === 'external-bridge' || bridgeConnector(definition.id);
  const poll = guides[definition.id]?.poll;
  const needsTargets = Boolean(
    config.enabled &&
      secretSet &&
      poll &&
      definition.id !== 'matrix' &&
      !config.metadata?.[poll]?.trim() &&
      !config.allowedChannelIds?.length,
  );
  const attention = !!(
    needsTargets ||
    status?.lastError ||
    (config.enabled && (!status || !status.running)) ||
    (status?.deliveryHealth && status.deliveryHealth.status !== 'healthy')
  );
  const configured = !!(
    attention ||
    status?.configured ||
    status?.running ||
    config.enabled ||
    secretSet ||
    config.agentId ||
    config.accountId ||
    config.bridgeUrl ||
    config.notes ||
    Object.keys(config.metadata ?? {}).length ||
    (config.instanceId && config.instanceId !== 'default')
  );
  let label = 'Available';
  if (needsTargets) label = 'Choose conversations';
  else if (status?.lastError) label = 'Needs attention';
  else if (config.enabled && !status) label = 'Status unknown';
  else if (config.enabled && !status?.configured && !secretSet) label = 'Needs setup';
  else if (config.enabled && !status?.running) label = 'Stopped';
  else if (attention) label = 'Check deliveries';
  else if (status?.running) label = 'Running';
  else if (configured) label = 'Disabled';
  return {
    entry,
    status,
    configured,
    bridge,
    attention,
    label,
    needsTargets,
    running: !needsTargets && !!status?.running,
  };
}

type Row = ReturnType<typeof describeConnector>;

export function ConnectorState({ row }: { row: Row }) {
  return (
    <span
      className={
        'inline-flex items-center gap-1.5 text-xs ' +
        (row.attention
          ? 'text-amber-600 dark:text-amber-300'
          : row.running
            ? 'text-emerald-600 dark:text-emerald-300'
            : 'text-muted-foreground')
      }
    >
      <span className="h-2 w-2 rounded-full bg-current" />
      {row.label}
    </span>
  );
}

export function MessagingConnectorList({
  rows,
  selected,
  onSelect,
  icon,
  busy,
}: {
  rows: Row[];
  selected: string;
  onSelect: (key: string) => void;
  icon: (id: string) => ReactNode;
  busy: boolean;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const visible = rows.filter(
    ({ entry: { definition, config, actions }, configured, attention, running, bridge }) => {
      const matches = [
        definition.name,
        definition.id,
        config.name,
        config.instanceId,
        config.accountId,
        ...(actions ?? []).map((a) => a.action.replaceAll('_', ' ')),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase());
      return (
        matches &&
        (filter === 'All' ||
          (filter === 'Configured' && configured) ||
          (filter === 'Available' && !configured) ||
          (filter === 'Needs attention' && attention) ||
          (filter === 'Running' && running) ||
          (filter === 'Bridge' && bridge))
      );
    },
  );
  return (
    <aside
      aria-label="Messaging connectors"
      className="flex max-h-64 min-w-0 flex-col gap-3 rounded-xl border border-border bg-background/40 p-3 min-[1100px]:max-h-[max(28rem,calc(100vh-20rem))]"
    >
      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            type="search"
            aria-label="Search connectors"
            placeholder="Search apps or actions"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background pl-7 pr-1 text-xs"
          />
        </label>
        <label
          className={
            'relative flex h-9 w-9 items-center justify-center rounded-md border focus-within:ring-2 focus-within:ring-primary ' +
            (filter === 'All' ? 'border-input' : 'border-primary text-primary')
          }
        >
          <Filter className="h-4 w-4" />
          <select
            aria-label="Filter connectors"
            className="absolute inset-0 w-full cursor-pointer opacity-0"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            {['All', 'Configured', 'Available', 'Running', 'Needs attention', 'Bridge'].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="min-h-0 overflow-y-auto pr-1">
        {!visible.length && <p className="text-sm text-muted-foreground">No matching connectors.</p>}
        {[true, false].map((configured) => {
          const group = visible.filter((row) => row.configured === configured);
          return (
            group.length > 0 && (
              <div key={String(configured)} className="mb-3">
                <h4 className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {configured ? 'Configured' : 'Available'}
                </h4>
                {group.map(({ entry, bridge, attention, running, label }) => (
                  <button
                    key={entry.runtimeKey}
                    type="button"
                    disabled={busy}
                    aria-pressed={selected === entry.runtimeKey}
                    onClick={() => onSelect(entry.runtimeKey)}
                    className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-2 py-2.5 text-left hover:bg-muted aria-pressed:border-primary/60 aria-pressed:bg-primary/10"
                  >
                    <span className="[&>svg]:h-5 [&>svg]:w-5">{icon(entry.definition.id)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{entry.definition.name}</span>
                      {configured && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {entry.config.name || entry.config.instanceId || 'Default'}
                        </span>
                      )}
                    </span>
                    {bridge && (
                      <span className="rounded border border-border px-1 text-[10px] text-muted-foreground">
                        Bridge
                      </span>
                    )}
                    <span aria-label={label} role="img">
                      {attention ? (
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                      ) : configured ? (
                        <span
                          className={
                            'block h-2 w-2 rounded-full ' +
                            (running ? 'bg-emerald-400' : 'bg-muted-foreground')
                          }
                        />
                      ) : (
                        <Plus className="h-4 w-4 text-muted-foreground" />
                      )}
                    </span>
                  </button>
                ))}
              </div>
            )
          );
        })}
      </div>
      {(query || filter !== 'All') && (
        <button
          type="button"
          className="text-left text-xs text-primary hover:underline"
          onClick={() => {
            setQuery('');
            setFilter('All');
          }}
        >
          View all connectors
        </button>
      )}
    </aside>
  );
}
