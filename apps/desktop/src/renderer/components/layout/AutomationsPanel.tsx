import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, CalendarDays, CheckCircle2, ChevronRight, Clock, Ellipsis, Globe, History, Lock, PauseCircle, Play, RefreshCw, Sparkles, TriangleAlert, User, Webhook } from 'lucide-react';
import type { ScheduledTask, ScheduleRun } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const tabs = [
  ['Schedules', CalendarClock], ['Webhooks', Webhook], ['Gateway & access', Lock], ['Run history', History],
] as const;
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

export function frequency(cron: string) {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7])$/.exec(cron.trim().replace(/\s+/g,' '));
  if (!match) return cron;
  const [, minute, hour, day] = match;
  const label = day === '*' ? 'Daily' : day === '1-5' ? 'Mon–Fri' : days[Number(day)];
  return label + ' at ' + hour.padStart(2,'0') + ':' + minute.padStart(2,'0');
}

function date(value?: string) {
  if (!value) return '—';
  const instant = new Date(value);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate()+1);
  const day = instant.toDateString() === today.toDateString() ? 'Today' :
    instant.toDateString() === tomorrow.toDateString() ? 'Tomorrow' : instant.toLocaleDateString();
  return day + ', ' + instant.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit', hour12:false });
}

function Outcome({run}: {run?: ScheduleRun}) {
  if (!run) return <span className="text-muted-foreground">Unknown</span>;
  const [label, Icon, color] = ({
    success: ['Success', CheckCircle2, 'text-teal-700 dark:text-teal-300'],
    error: ['Failed', TriangleAlert, 'text-red-600 dark:text-red-400'],
    interrupted: ['Interrupted', PauseCircle, 'text-amber-700 dark:text-amber-300'],
    running: ['Running', Clock, 'text-primary'],
  } as const)[run.status];
  return <span className={'inline-flex items-center gap-1 ' + color}><Icon size={14}/>{label}</span>;
}

interface Props {
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  schedules: ScheduledTask[];
  agent: string;
  folder?: string | null;
  editing: string | null;
  webhooks: ReactNode;
  gateway: ReactNode;
  advanced: ReactNode;
  preview: ReactNode;
  description: ReactNode;
  error: string | null;
  loading: boolean;
  onRefresh: (silent?: boolean) => Promise<void>;
  onEdit: (schedule: ScheduledTask) => void;
  onDelete: (id: string) => Promise<void>;
  onRun: (id: string) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
}

export function AutomationsPanel(p: Props) {
  const [tab, setTab] = useState('Schedules');
  const { expanded, onExpand: setExpanded } = p;
  const [filter, setFilter] = useState('All statuses');
  const [pending, setPending] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const refresh = useRef(p.onRefresh);
  refresh.current = p.onRefresh;
  const history = tab === 'Run history';
  const records = p.schedules.flatMap(schedule => (schedule.runs ?? []).map(run => ({schedule,run})))
    .sort((a,b) => b.run.startedAt.localeCompare(a.run.startedAt));
  const running = records.some(({run}) => run.status === 'running');
  useEffect(() => {
    if (tab !== 'Schedules' && tab !== 'Run history') return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh.current(true);
    }, running ? 3000 : 30000);
    return () => clearInterval(timer);
  }, [tab, running]);

  function revealForm() {
    setExpanded(true);
    requestAnimationFrame(() => top.current?.scrollIntoView({block:'nearest'}));
  }
  async function act(id: string, operation: () => Promise<void>) {
    setPending(id);
    try { await operation(); } finally { setPending(''); }
  }
  const visible = p.schedules.filter(s => filter === 'Enabled' ? s.enabled : filter === 'Paused' ? !s.enabled :
    filter === 'Failed' ? s.runs?.[0]?.status === 'error' : true);
  const showAdvanced = expanded || !!p.editing;
  const refreshButton = <Button size="icon-sm" variant="ghost" aria-label="Refresh schedules" title="Refresh schedules"
    disabled={p.loading} onClick={() => void p.onRefresh()}><RefreshCw className={p.loading ? 'animate-spin' : ''}/></Button>;
  return <div className="min-w-0 space-y-4 text-sm">
    <nav aria-label="Automation views" className="flex flex-wrap gap-x-4 border-b border-border">
      {tabs.map(([name,Icon]) => <button key={name} type="button" aria-pressed={tab === name}
        onClick={() => setTab(name)}
        className={'flex items-center gap-1.5 border-b-2 px-1 py-2 text-xs font-medium hover:text-primary ' +
          (tab === name ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')}>
        <Icon size={15}/>{name}</button>)}
    </nav>
    <div hidden={tab !== 'Webhooks'}>{p.webhooks}</div>
    <div hidden={tab !== 'Gateway & access'}>{p.gateway}</div>
    <div hidden={tab !== 'Schedules'}>
      <div ref={top} className="space-y-3 rounded-xl border border-primary/60 bg-primary/[0.03] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold"><Sparkles size={17} className="text-primary"/>
            {p.editing ? 'Edit schedule' : 'Create a schedule'}</h3>
          {!p.editing && <button type="button" aria-expanded={expanded} className="flex items-center gap-1 text-xs font-medium text-primary"
            onClick={() => setExpanded(!expanded)}>Advanced setup<ChevronRight size={14} className={expanded ? 'rotate-90' : ''}/></button>}
        </div>
        {!p.editing && <>{p.description}{p.preview}</>}
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Globe size={13}/>Local time · {timezone}</span>
          <span className="inline-flex items-center gap-1" title="Switch agents in the sidebar to schedule for another persona"><User size={13}/>{p.agent}</span>
        </div>
        <div hidden={!showAdvanced}><div className="space-y-3 border-t border-border pt-3">{p.advanced}</div></div>
      </div>
    </div>
    {(history || tab === 'Schedules') && <>
      {p.error && <p role="alert" className="text-xs text-destructive">{p.error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">{history ? 'Run history' : 'Your schedules'} <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{history ? records.length : p.schedules.length}</span></h3>
        {!history && <select aria-label="Filter schedules" value={filter} onChange={event => setFilter(event.target.value)}
          className="rounded-md border border-input bg-background px-2 py-1.5 text-xs">
          {['All statuses','Enabled','Paused','Failed'].map(name => <option key={name}>{name}</option>)}</select>}
        {refreshButton}
      </div>
      {history ? <div className="divide-y divide-border rounded-xl border border-border">
        {!records.length && <p className="p-4 text-muted-foreground">No recorded runs yet. New scheduled and manual runs will appear here.</p>}
        {records.map(({schedule,run}) => <div key={run.id} className="space-y-1 p-3 text-xs">
          <div className="flex items-center justify-between gap-2"><strong className="break-all">{schedule.name}</strong><Outcome run={run}/></div>
          <p className="text-muted-foreground">{run.trigger === 'manual' ? 'Manual' : 'Scheduled'} · {date(run.startedAt)}
            {run.finishedAt && ' · Finished ' + date(run.finishedAt)}</p>
          {run.error && <p className="break-words text-destructive">{run.error}</p>}
        </div>)}
      </div> : <div className="overflow-x-auto rounded-xl border border-border">
        {!visible.length ? <p className="p-4 text-muted-foreground">{p.loading ? 'Loading schedules…' : p.schedules.length ? 'No matching schedules.' : 'No schedules yet. Describe a task above or open Advanced setup.'}</p> :
        <table className="w-full text-left text-xs">
          <thead className="bg-muted/40 text-muted-foreground"><tr>{['Schedule','Next run','Last run','Enabled',''].map(name =>
            <th key={name} className="whitespace-nowrap px-2 py-2 font-medium">{name}</th>)}</tr></thead>
          {visible.map(s => {
            const last = s.runs?.[0];
            const active = s.runs?.some(run => run.status === 'running');
            return <tbody key={s.id} className="border-t border-border">
              <tr>
                <td className="min-w-36 px-2 py-3">
                  <details className="max-w-64 break-words">
                    <summary className="cursor-pointer font-medium hover:text-primary" title="Show prompt and settings">
                      <CalendarDays size={15} className="mr-1 inline text-primary"/>{s.name}{p.editing === s.id && ' · Editing'}
                    </summary>
                    <div className="my-2 space-y-1 text-muted-foreground">
                      <p className="whitespace-pre-wrap">{s.prompt}</p>
                      <p>Cron: {s.cron}</p>
                      <p>Folder: {s.workingDirectory || p.folder || 'Agent default'}</p>
                      {s.reuseSession && <p>Session reuse enabled</p>}
                    </div>
                  </details>
                  <span className="text-muted-foreground">{frequency(s.cron)}{s.timezone && s.timezone !== timezone && ' · ' + s.timezone}</span>
                </td>
                <td className="px-2">{s.enabled ? date(s.nextRunAt) : 'Paused'}</td>
                <td className="px-2">{last || s.lastRunAt ? <>
                  <Outcome run={last}/><div className="text-muted-foreground">{date(last?.startedAt || s.lastRunAt)}</div>
                </> : '—'}</td>
                <td className="px-2"><button type="button" role="switch" aria-label={'Enable ' + s.name} aria-checked={s.enabled}
                  disabled={!!pending} onClick={() => void act(s.id, () => p.onToggle(s.id,!s.enabled))}
                  className={'flex h-5 w-9 items-center rounded-full ' + (s.enabled ? 'bg-primary' : 'bg-muted-foreground/50')}>
                  <span className={'size-4 rounded-full bg-white shadow transition-transform ' + (s.enabled ? 'translate-x-[18px]' : 'translate-x-0.5')}/></button></td>
                <td className="px-2"><div className="flex items-center gap-1">
                  <Button size="icon-sm" variant="outline" aria-label={'Run ' + s.name} title="Run once now" disabled={!!pending || active}
                    onClick={() => void act(s.id, () => p.onRun(s.id))}><Play/></Button>
                  <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={'More actions for ' + s.name}><Ellipsis/></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => {p.onEdit(s); revealForm();}}>Edit</DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" disabled={!!pending || active} onSelect={() => {
                        if (window.confirm('Delete “' + s.name + '” and its run history?')) void act(s.id, () => p.onDelete(s.id));
                      }}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div></td>
              </tr>
              {last?.error && <tr><td colSpan={5} className="px-3 pb-2"><details className="text-destructive"><summary className="cursor-pointer">Failure details</summary><p className="max-w-lg break-words">{last.error}</p></details></td></tr>}
            </tbody>;
          })}
        </table>}
      </div>}
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><Clock size={13}/>Run times shown in {timezone}.{history && ' Up to 50 runs per saved schedule.'}</p>
    </>}
  </div>;
}
