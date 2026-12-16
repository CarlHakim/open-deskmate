import { useEffect, useRef, useState } from 'react';
import { type BuildTokenBudgetStatus, type BuildBudgetPolicy } from '@accomplish/shared';
import { requestBound } from '@/lib/build-usage-stop';
import { fixedBudget, suggestedLimit } from '@/lib/build-budget-preferences';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

export function BuildBudgetNotice({ status, pause, first, running, tone, busy, save, open, resume, error }: {
  status: BuildTokenBudgetStatus | null;
  pause?: string | null;
  first?: boolean;
  running: boolean;
  tone?: string;
  busy: boolean;
  save: (policy: BuildBudgetPolicy, resume: boolean) => Promise<void>;
  open: () => void;
  resume?: () => void;
  error?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [custom, setCustom] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [notice, setNotice] = useState('');
  const warned = useRef(new Set<string>());
  const lastIncrease = useRef<string | undefined>(undefined);
  const policy = status?.policy;
  const increase = status?.increases?.[0];
  const over = policy?.mode === 'warn' && status && status.used + status.reserved >= status.limit;
  const warning = over ? 'threshold' : tone;
  useEffect(() => { setCollapsed(false); setCustom(''); setShowCustom(false); }, [pause]);
  useEffect(() => {
    if (!status) return;
    const event = increase && increase.at + ':' + increase.to;
    const raised = event && event !== lastIncrease.current && (running || lastIncrease.current !== undefined);
    lastIncrease.current = event || '';
    if (pause || policy?.mode === 'unlimited') { setNotice(''); return; }
    if (raised && increase && policy?.notify !== false) {
      setNotice('Build limit increased automatically to ' + increase.to.toLocaleString() + ' tokens.');
      return;
    }
    if (warning === 'normal' || !warning || (!over && policy?.warnings === false)) {
      if (!raised && !over) setNotice(prev => prev.startsWith('Build limit increased') ? prev : '');
      return;
    }
    if (!running && !over) {
      setNotice(prev => prev.startsWith('Build limit increased') ? prev : '');
      return;
    }
    const id = status.limit + ':' + warning;
    if (warned.current.has(id)) return;
    warned.current.add(id);
    if (warning === 'critical' || over) warned.current.add(status.limit + ':low');
    if (over) warned.current.add(status.limit + ':critical');
    setNotice(over ? 'Warning threshold reached. Build can keep working.' :
      status.remaining.toLocaleString() + ' tokens available. Your agent is still working.');
  }, [status, warning, running, pause, over, policy, increase]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 15000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!pause && !notice) return null;
  if (pause && collapsed) return <button type="button" className="mb-1 text-xs text-primary underline" onClick={() => setCollapsed(false)}>
    {first ? 'Start cancelled · Review token limit' : 'Build paused · Review token limit'}
  </button>;
  if (!status) return <div role="status" className="py-2 text-xs">{error || 'Checking Build token limit…'}
    {error && <Button size="sm" onClick={open}>Retry tracking</Button>}</div>;

  const { used, reserved, remaining, limit } = status;
  const bound = requestBound(pause);
  const required = used + reserved + (bound || 0);
  const suggestion = suggestedLimit(used, reserved, limit, bound);
  const covered = !!pause && (policy?.mode === 'warn' || policy?.mode === 'unlimited'
    || !!bound && required <= (policy?.mode === 'auto' ? policy.maximum! : limit));
  const submit = (next: BuildBudgetPolicy) => {
    void save(next, !!pause).then(() => setNotice('')).catch(() => { /* Displayed inline. */ });
  };
  const raise = (next: number) => {
    const current = policy ?? fixedBudget(limit);
    submit({ ...current, limit: next, ...(current.mode === 'auto' ? { maximum: Math.max(next, current.maximum!) } : {}) });
  };
  const chip = 'rounded-md border border-border bg-background px-2 py-1 hover:bg-accent disabled:opacity-45';
  const action = first ? 'Start' : 'Continue';
  const automatic = notice.startsWith('Build limit increased');
  return <section role="status" aria-label="Build token limit notice" className="mb-2 max-h-[34vh] space-y-2 overflow-auto rounded-lg border border-amber-500/35 bg-card p-2.5 text-xs">
    <div className="flex items-start justify-between gap-2">
      <strong>{pause ? first ? 'More tokens needed to start' : 'Build paused at the token limit' : notice}</strong>
      <button type="button" className="shrink-0 text-muted-foreground hover:underline" onClick={() => pause ? setCollapsed(true) : setNotice('')}>
        {pause ? first ? 'Cancel' : 'Keep paused' : 'Dismiss'}
      </button>
    </div>
    {pause && <>
      <p>{first ? 'Your prompt and attachments are ready.' : 'Continue this task without resending your prompt.'} This is an OpenDeskMate limit. {bound ? 'The next request needs room for up to ' + bound.toLocaleString() + ' tokens. Actual usage may be lower.' : 'The exact next request size is unavailable.'}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums text-muted-foreground">
        <span>Limit {limit.toLocaleString()}</span><span>Used {used.toLocaleString()}</span>
        <span>Reserved {reserved.toLocaleString()}</span><span>Available {remaining.toLocaleString()}</span>
      </div>
      {covered ? <Button size="sm" disabled={busy} onClick={resume}>{action}</Button>
        : <Button size="sm" disabled={busy} onClick={() => raise(suggestion)}>Set {suggestion.toLocaleString()} &amp; {action}</Button>}
    </>}
    {(!automatic || pause) && !covered && <fieldset disabled={busy} className="flex flex-wrap items-center gap-1">
      {[100000,250000,500000,1000000].map(amount =>
        <button key={amount} type="button" className={chip} disabled={!!pause && limit + amount < required}
          title={'Set ' + (limit + amount).toLocaleString() + ' tokens' + (pause ? ' and ' + action.toLowerCase() : '')}
          onClick={() => raise(limit + amount)}>+{amount === 1000000 ? '1M' : (amount / 1000) + 'K'}</button>)}
      <button type="button" className={chip} onClick={() => setShowCustom(!showCustom)}>Custom</button>
      <button type="button" className={chip} title="Remove this task’s spending cap. Provider limits still apply."
        onClick={() => submit({ mode: 'unlimited', limit })}>∞ Unlimited{pause ? ' & ' + action : ''}</button>
      {showCustom && <div className="flex w-full items-center gap-1">
        <Input type="number" min={1} placeholder="New total limit" aria-label="New total limit" value={custom} onChange={e => setCustom(e.target.value)} />
        <Button size="sm" disabled={!Number.isSafeInteger(Number(custom)) || Number(custom) <= limit || Number(custom) < required} onClick={() => raise(Number(custom))}>{pause ? 'Set & ' + action : 'Apply'}</Button>
      </div>}
    </fieldset>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <button className="text-primary hover:underline" type="button" onClick={open}>Limit settings</button>
  </section>;
}
