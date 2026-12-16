import { type BuildBudgetPolicy, type BuildTokenBudgetStatus } from '@accomplish/shared';
import { Gauge } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BudgetDestination, BudgetForm } from './BuildBudgetEditor';
import { BuildBudgetNotice } from './BuildBudgetNotice';
import { fixedBudget, saveBudgetDefault, type BudgetScope } from '@/lib/build-budget-preferences';
import { requestBound } from '@/lib/build-usage-stop';

export const BuildBudgetContext = createContext<{
  agent?: string; workspace?: string; draft?: BuildBudgetPolicy;
  onDraft?: (value: BuildBudgetPolicy) => void; pause?: string | null; first?: boolean;
  host?: HTMLDivElement | null; turn?: string;
}>({});
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getAccomplish } from '@/lib/accomplish';

const compactNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const formatPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

type ColorThresholds = { orangeBelow: number; redBelow: number };
const DEFAULT_COLOR_THRESHOLDS: ColorThresholds = { orangeBelow: 15, redBelow: 5 };
const COLOR_THRESHOLDS_KEY = 'opendeskmate:build-token-allowance-colors';

function validColorThresholds({ orangeBelow, redBelow }: ColorThresholds) {
  return Number.isInteger(orangeBelow) && Number.isInteger(redBelow)
    && redBelow >= 1 && redBelow < orangeBelow && orangeBelow <= 100;
}

function readColorThresholds(): ColorThresholds {
  try {
    const saved = window.localStorage.getItem(COLOR_THRESHOLDS_KEY);
    if (saved) {
      const thresholds = JSON.parse(saved);
      if (thresholds && validColorThresholds(thresholds)) return thresholds;
    }
  } catch {
    // Use defaults when local preferences are unavailable or corrupt.
  }
  return DEFAULT_COLOR_THRESHOLDS;
}

type Props = {
  scopeId?: string | null;
  running: boolean;
  draftLimit: number;
  onDraftLimitChange: (limit: number) => void;
  onResume?: () => void;
};

export function BuildTokenBudgetControl({ scopeId, running, draftLimit, onDraftLimitChange, onResume }: Props) {
  const [open, setOpen] = useState(false);
  const [reported, setReported] = useState<BuildTokenBudgetStatus | null>(null);
  const context = useContext(BuildBudgetContext);
  const [destination, setDestination] = useState<BudgetScope>('task');
  const writing = useRef(false);
  const request = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const latest = useRef({ onResume, turn: context.turn });
  latest.current = { onResume, turn: context.turn };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [colorThresholds, setColorThresholds] = useState(readColorThresholds);
  const [orangeEdit, setOrangeEdit] = useState<string>();
  const [redEdit, setRedEdit] = useState<string>();
  const [colorError, setColorError] = useState('');
  useEffect(() => {
    if (!scopeId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const version = request.current;
        const status = await getAccomplish().getBuildTokenBudget(scopeId);
        if (active && !writing.current && version === request.current) {
          setReported(status);
          setReadError('');
        }
      } catch (e) {
        if (active) setReadError(e instanceof Error ? e.message : 'Could not load the task allowance.');
      } finally {
        if (active && (running || open)) timer = setTimeout(refresh, 3000);
      }
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [scopeId, running, open, context.pause]);

  const status: BuildTokenBudgetStatus | null = scopeId ? reported : { limit: draftLimit, policy: context.draft, used: 0, reserved: 0, remaining: draftLimit };
  const unlimited = status?.policy?.mode === 'unlimited';
  const remainingFraction = !unlimited && status && status.limit > 0 ? status.remaining / status.limit : null;
  const tone = remainingFraction === null ? undefined
    : remainingFraction < colorThresholds.redBelow / 100 ? 'critical'
    : remainingFraction < colorThresholds.orangeBelow / 100 ? 'low'
    : 'normal';
  const remainingPercent = remainingFraction === null ? null : formatPercent.format(remainingFraction);
  const allowanceDescription = remainingPercent === null ? undefined
    : `${remainingPercent} available${tone === 'critical' ? ', critically low' : tone === 'low' ? ', low' : ''}.`;
  const pendingThresholds = {
    orangeBelow: Number(orangeEdit ?? colorThresholds.orangeBelow),
    redBelow: Number(redEdit ?? colorThresholds.redBelow),
  };
  const colorsChanged = pendingThresholds.orangeBelow !== colorThresholds.orangeBelow
    || pendingThresholds.redBelow !== colorThresholds.redBelow;
  const clearColorEdits = () => {
    setOrangeEdit(undefined);
    setRedEdit(undefined);
    setColorError('');
  };
  const saveColorThresholds = (thresholds: ColorThresholds) => {
    if (!validColorThresholds(thresholds)) {
      setColorError('Enter whole percentages from 1 to 100. Red must start below orange.');
      return;
    }
    try {
      window.localStorage.setItem(COLOR_THRESHOLDS_KEY, JSON.stringify(thresholds));
      setColorThresholds(thresholds);
      clearColorEdits();
    } catch {
      setColorError('Could not save the color thresholds.');
    }
  };
  const save = async (policy: BuildBudgetPolicy, resume: boolean, to: BudgetScope = 'task') => {
    if (writing.current) return;
    const bound = requestBound(context.pause);
    const ceiling = policy.mode === 'auto' ? policy.maximum : policy.mode === 'fixed' ? policy.limit : undefined;
    if (resume && status && ceiling !== undefined && bound && ceiling < status.used + status.reserved + bound) {
      throw new Error('The limit must cover at least ' + (status.used + status.reserved + bound).toLocaleString() + ' tokens.');
    }
    writing.current = true;
    request.current++;
    setSaving(true);
    setError('');
    try {
      if (scopeId) {
        const updated = await getAccomplish().setBuildTokenBudget(scopeId,
          policy.mode === 'fixed' && policy.warnings !== false ? policy.limit : policy);
        if (!alive.current) return;
        setReported(updated);
        setReadError('');
      } else if (context.onDraft) context.onDraft(policy);
      else onDraftLimitChange(policy.limit);
      saveBudgetDefault(to, policy, context.agent, context.workspace);
      setOpen(false);
      if (resume && context.turn === latest.current.turn) latest.current.onResume?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the task allowance.');
      throw e;
    } finally { writing.current = false; setSaving(false); }
  };
  return <>
    {context.host && createPortal(<BuildBudgetNotice key={context.turn} status={status} pause={context.pause}
      running={running} first={context.first} tone={tone} busy={saving} save={save} open={() => setOpen(true)}
      error={error || readError} resume={onResume} />, context.host)}
    <Popover open={open} onOpenChange={next => { setOpen(next); setDestination('task'); setError(''); clearColorEdits(); }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label="Build task token allowance"
          aria-description={allowanceDescription} data-allowance-tone={tone}
          title={(unlimited ? 'Unlimited. ' : status ? status.remaining.toLocaleString() + ' tokens available. ' : '') +
            'Build token limit counts all agents and cached history. Click to increase, automate or remove this task limit. Provider limits still apply.'}
          className="build-token-allowance h-7 shrink-0 gap-1 rounded-full px-2 text-[11px]">
          {unlimited ? <span>∞</span> : remainingFraction === null ? <Gauge className="size-3.5" aria-hidden="true" /> : (
            <svg className="size-4 -rotate-90" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <circle cx="10" cy="10" r="8" opacity="0.22" />
              <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={Math.min(100, Math.max(0, remainingFraction * 100)) + ' 100'} />
            </svg>
          )}
          {remainingPercent && <span className="build-token-percent">{remainingPercent} · </span>}
          {unlimited && status ? <><span className="build-token-percent">Unlimited · </span>{compactNumber.format(status.used)} used</>
            : status?.policy?.mode === 'warn' ? compactNumber.format(status.used) + ' used'
            : status ? compactNumber.format(status.remaining) + ' left' : 'Tokens'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="max-h-[var(--radix-popover-content-available-height)] w-[min(21rem,calc(100vw-2rem))] space-y-3 overflow-y-auto">
        <h3 className="text-sm font-semibold">Build token limit</h3>
        <p className="text-xs text-muted-foreground">Used includes all agents and cached history. Reserved is held for requests in progress or awaiting usage reports. Available is what remains. The context window is what the model can read at once. Provider quotas are separate.</p>
        {status && <dl className="grid grid-cols-3 gap-2 text-xs">
          {([['Used', status.used], ['Reserved', status.reserved], ['Available', status.remaining]] as const).map(([label, count]) =>
            <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{unlimited && label === 'Available' ? 'Unlimited' : count.toLocaleString()}</dd>
              {label === 'Used' && status.cachedInput !== undefined && <dd className="text-[11px] text-muted-foreground" title="Cached input reported by the provider and included in Used">
                {status.cachedInput.toLocaleString()} cached
              </dd>}
              {label === 'Available' && remainingPercent && <dd className="text-[11px] text-muted-foreground">{remainingPercent} left</dd>}
            </div>)}
        </dl>}
        {readError && <p role="alert" className="text-xs text-destructive">{readError}</p>}
        {status && <BudgetForm initial={status.policy || fixedBudget(status.limit)} disabled={saving}
          save={(value, resume) => save(value, resume, destination)} resume={!!onResume}
          destination={<BudgetDestination scope={destination} change={setDestination} agent={context.agent} workspace={context.workspace} />} />}
        {!!status?.increases?.length && <details className="text-xs">
          <summary className="cursor-pointer">Automatic increases · task history</summary>
          {status.increases.map((item, index) => <p key={index}>{new Date(item.at).toLocaleString()} · {item.from.toLocaleString()} → {item.to.toLocaleString()}</p>)}
        </details>}
        <form className="border-t border-border pt-3" onSubmit={event => {
          event.preventDefault();
          saveColorThresholds(pendingThresholds);
        }}>
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold">Indicator colors</legend>
            <p className="text-[11px] text-muted-foreground">Green at or above the orange threshold.</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs">Orange below (%)
                <Input type="number" min={1} max={100} step={1} required value={orangeEdit ?? colorThresholds.orangeBelow}
                  onChange={event => { setOrangeEdit(event.target.value); setColorError(''); }} />
              </label>
              <label className="block space-y-1 text-xs">Red below (%)
                <Input type="number" min={1} max={100} step={1} required value={redEdit ?? colorThresholds.redBelow}
                  onChange={event => { setRedEdit(event.target.value); setColorError(''); }} />
              </label>
            </div>
            {colorError && <p role="alert" className="text-xs text-destructive">{colorError}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={!colorsChanged}>Save colors</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => saveColorThresholds(DEFAULT_COLOR_THRESHOLDS)}>Reset defaults</Button>
            </div>
          </fieldset>
        </form>
      </PopoverContent>
    </Popover>
  </>;
}
