import { DEFAULT_BUILD_TOKEN_LIMIT, type BuildTokenBudgetStatus } from '@accomplish/shared';
import { Gauge } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getAccomplish } from '@/lib/accomplish';

const compactNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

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
  const [edit, setEdit] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  useEffect(() => {
    if (!scopeId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const status = await getAccomplish().getBuildTokenBudget(scopeId);
        if (active) {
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
  }, [scopeId, running, open]);

  const status: BuildTokenBudgetStatus | null = scopeId ? reported : { limit: draftLimit, used: 0, reserved: 0, remaining: draftLimit };
  const onSave = async (resume = false) => {
    if (!edit || !/^\d+$/.test(edit) || !Number.isSafeInteger(Number(edit)) || Number(edit) < 1) {
      setError('Enter a positive whole number of tokens.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (scopeId) setReported(await getAccomplish().setBuildTokenBudget(scopeId, Number(edit)));
      else onDraftLimitChange(Number(edit));
      setEdit(null);
      setOpen(false);
      if (resume) onResume?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the task allowance.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); setEdit(null); setError(''); }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label="Build task token allowance"
          className="h-7 shrink-0 gap-1 rounded-full px-2 text-[11px]">
          <Gauge className="size-3.5" aria-hidden="true" />
          {status ? `${compactNumber.format(status.remaining)} left` : 'Tokens'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-72 space-y-3">
        <h3 className="text-sm font-semibold">Build task token allowance</h3>
        <p className="text-xs text-muted-foreground">Counts cached history and all agents from this task’s first request protected by the allowance.</p>
        {status && <dl className="grid grid-cols-3 gap-2 text-xs">
          {([['Used', status.used], ['Reserved', status.reserved], ['Available', status.remaining]] as const).map(([label, count]) =>
            <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{count.toLocaleString()}</dd>
              {label === 'Used' && status.cachedInput !== undefined && <dd className="text-[11px] text-muted-foreground" title="Cached input reported by the provider and included in Used">
                {status.cachedInput.toLocaleString()} cached
              </dd>}
            </div>)}
        </dl>}
        <form className="space-y-2" onSubmit={e => { e.preventDefault(); void onSave(); }}>
          <label className="block space-y-1 text-xs">Task limit
            <Input type="number" min={1} step={1} value={edit ?? status?.limit ?? ''} disabled={saving || !status}
              placeholder={String(DEFAULT_BUILD_TOKEN_LIMIT)} onChange={event => setEdit(event.target.value)} />
          </label>
          {(error || readError) && <p role="alert" className="text-xs text-destructive">{error || readError}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={saving || edit === null}>{saving ? 'Saving…' : 'Save limit'}</Button>
            {onResume && <Button type="button" size="sm" variant="outline" disabled={saving || Number(edit) <= (status?.limit ?? 0)}
              onClick={() => void onSave(true)}>Save and resume</Button>}
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
