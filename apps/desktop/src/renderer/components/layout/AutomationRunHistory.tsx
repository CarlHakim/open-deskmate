import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, PauseCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import type { AutomationRun } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { getAccomplish } from '@/lib/accomplish';
import { useSettingsSectionActive } from './settings-section-activity';

export const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const pageSize = 50;
const triggers = { cron: 'Scheduled', manual: 'Manual', webhook: 'Webhook' } as const;
const outcomes = {
  success: ['Success', CheckCircle2, 'text-teal-700 dark:text-teal-300'],
  error: ['Failed', TriangleAlert, 'text-red-600 dark:text-red-400'],
  interrupted: ['Interrupted', PauseCircle, 'text-amber-700 dark:text-amber-300'],
  running: ['Running', Clock, 'text-primary'],
} as const;

export function Outcome({ run }: { run?: Pick<AutomationRun, 'status'> }) {
  if (!run) return <span className="text-muted-foreground">Unknown</span>;
  const [label, Icon, color] = outcomes[run.status];
  return (
    <span className={'inline-flex items-center gap-1 ' + color}>
      <Icon size={14} />{label}
    </span>
  );
}

export function runDate(value?: string) {
  if (!value) return '—';
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return '—';
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const day = instant.toDateString() === today.toDateString() ? 'Today' :
    instant.toDateString() === tomorrow.toDateString() ? 'Tomorrow' : instant.toLocaleDateString();
  return day + ', ' + instant.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

// Date inputs use calendar days in the user's time zone, including on DST boundaries.
function localDay(iso: string) {
  const date = new Date(iso);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

const tokenBands = [
  { through: 0, label: 'Zero' },
  { through: 999, label: '1–999' },
  { through: 9_999, label: '1,000–9,999' },
  { through: 99_999, label: '10,000–99,999' },
  { through: Infinity, label: '100,000+' },
];

function tokenBand(tokens: number | undefined) {
  if (tokens == null) return 'Unreported';
  return tokenBands.find(band => tokens <= band.through)?.label ?? 'Unreported';
}

function tokenLabel(value: number, estimated?: boolean) {
  return (estimated ? '≈' : '') + value.toLocaleString() + (value === 1 ? ' token' : ' tokens');
}

function useRunHistory() {
  const active = useSettingsSectionActive();
  const [runs, setRuns] = useState<AutomationRun[]>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      if (pending || document.hidden) return;
      clearTimeout(timer);
      pending = true;
      let delay = 30_000;
      try {
        const rows = await getAccomplish().listAutomationRuns();
        if (disposed) return;
        if (rows.some(run => run.status === 'running')) delay = 3_000;
        setRuns([...rows].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)));
        setFailed(false);
      } catch {
        if (!disposed) setFailed(true);
      } finally {
        pending = false;
        if (!disposed) {
          setLoading(false);
          timer = setTimeout(load, delay);
        }
      }
    }
    setLoading(true);
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [active, revision]);
  return { runs, loading, failed, refresh: () => setRevision(value => value + 1) };
}

interface Props {
  activeAgentId: string;
  agents: ReadonlyArray<{id: string; name: string}>;
}

const fieldClass = 'mt-1 h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs text-foreground';

export function AutomationRunHistory({ activeAgentId, agents }: Props) {
  const { runs, loading, failed, refresh } = useRunHistory();
  const defaults = { agent: activeAgentId, trigger: '', status: '', from: '', to: '', tokens: '' };
  const [filters, setFilters] = useState(defaults);
  const [limit, setLimit] = useState(pageSize);
  const change = (patch: Partial<typeof filters>) => {
    setLimit(pageSize);
    setFilters(previous => ({ ...previous, ...patch }));
  };
  const names = new Map(agents.map(agent => [agent.id, agent.name]));
  for (const id of [activeAgentId, filters.agent, ...(runs ?? []).map(run => run.agentId)]) {
    if (id && !names.has(id)) names.set(id, id);
  }
  const invalidRange = !!(filters.from && filters.to && filters.from > filters.to);
  const matches = useMemo(() => (runs ?? []).filter(run => {
    if (filters.agent && run.agentId !== filters.agent) return false;
    if (filters.trigger && run.trigger !== filters.trigger) return false;
    if (filters.status && run.status !== filters.status) return false;
    if (filters.tokens && tokenBand(run.totalTokens) !== filters.tokens) return false;
    if (!filters.from && !filters.to) return true;
    const day = localDay(run.startedAt);
    return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
  }), [filters, runs]);
  const reported = matches.filter(run => run.totalTokens != null);
  const total = reported.reduce((sum, run) => sum + (run.totalTokens ?? 0), 0);
  const estimated = reported.some(run => run.estimatedTokens);
  const unknown = matches.length - reported.length;

  return (
    <section aria-label="Run history" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">Run history</h3>
        <Button size="sm" variant="ghost" onClick={() => change(defaults)}>Reset filters</Button>
        <Button size="icon-sm" variant="ghost" aria-label="Refresh run history" title="Refresh run history"
          disabled={loading} onClick={refresh}>
          <RefreshCw className={loading ? 'animate-spin' : ''} />
        </Button>
      </div>
      <div className="grid gap-2 rounded-xl border border-border bg-muted/20 p-3 text-xs text-muted-foreground [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
        <label>Agent
          <select className={fieldClass} value={filters.agent} onChange={e => change({ agent: e.target.value })}>
            <option value="">All agents</option>
            {Array.from(names, ([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>Trigger
          <select className={fieldClass} value={filters.trigger} onChange={e => change({ trigger: e.target.value })}>
            <option value="">All triggers</option>
            {Object.entries(triggers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>Status
          <select className={fieldClass} value={filters.status} onChange={e => change({ status: e.target.value })}>
            <option value="">All statuses</option>
            {Object.entries(outcomes).map(([id, [name]]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>From
          <input type="date" className={fieldClass} value={filters.from}
            aria-invalid={invalidRange} onChange={e => change({ from: e.target.value })} />
        </label>
        <label>To
          <input type="date" className={fieldClass} value={filters.to}
            aria-invalid={invalidRange} onChange={e => change({ to: e.target.value })} />
        </label>
        <label>Token usage
          <select className={fieldClass} value={filters.tokens} onChange={e => change({ tokens: e.target.value })}>
            <option value="">All amounts</option>
            {tokenBands.map(({label}) => <option key={label}>{label}</option>)}
            <option>Unreported</option>
          </select>
        </label>
      </div>
      {failed && <p role="alert" className="text-xs text-destructive">
        Could not load run history. {runs ? 'Showing previous results. ' : ''}Use Refresh run history to try again.
      </p>}
      {invalidRange ? (
        <p role="alert" className="text-xs text-destructive">The end date must be on or after the start date.</p>
      ) : runs ? (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {matches.length} {matches.length === 1 ? 'run' : 'runs'}
            {!!reported.length && ' · ' + tokenLabel(total, estimated)}
            {!!unknown && ' · Usage unreported for ' + unknown}
          </p>
          <div className="divide-y divide-border rounded-xl border border-border">
            {!matches.length && <p className="p-4 text-muted-foreground">
              {runs.length ? 'No runs match these filters.' : 'No recorded runs yet.'}
            </p>}
            {matches.slice(0, limit).map(run => (
              <article key={run.trigger + '/' + run.id} className="space-y-1.5 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="min-w-0 [overflow-wrap:anywhere]">{run.name}</strong>
                  <Outcome run={run} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-muted px-1.5 py-0.5">{triggers[run.trigger]}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{run.agentId ? names.get(run.agentId) : 'Unknown agent'}</span>
                  <span className="ml-auto tabular-nums text-muted-foreground">
                    {run.totalTokens == null ? 'Usage unreported' : tokenLabel(run.totalTokens, run.estimatedTokens)}
                  </span>
                </div>
                <p className="text-muted-foreground">
                  Started {runDate(run.startedAt)}{run.finishedAt && ' · Finished ' + runDate(run.finishedAt)}
                </p>
                {run.error && <p className="text-destructive [overflow-wrap:anywhere]">{run.error}</p>}
              </article>
            ))}
          </div>
          {matches.length > limit && (
            <Button size="sm" variant="outline" onClick={() => setLimit(count => count + pageSize)}>
              Show more runs ({matches.length - limit} remaining)
            </Button>
          )}
        </>
      ) : loading && <p role="status">Loading run history…</p>}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Dates use the start time in {timezone}. Up to 50 runs per saved schedule and 500 recent webhook runs are kept.
        Webhook recording begins with this update. The ≈ symbol marks an estimate.
      </p>
    </section>
  );
}
