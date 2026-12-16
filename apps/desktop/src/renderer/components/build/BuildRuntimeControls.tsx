import { useState } from 'react';
import { Check, ClipboardList, Ellipsis, Loader2, Play, RefreshCw, Search, Square, Wrench } from 'lucide-react';
import type { BuildProjectPreset, BuildSessionSnapshot } from '@accomplish/shared';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { BuildTooltip } from './BuildTooltip';

interface RuntimeControlsProps {
  runtime?: BuildSessionSnapshot['runtime'];
  status: string;
  busy: boolean;
  onAction: (action: 'start' | 'stop' | 'restart' | 'build') => void;
  presets: BuildProjectPreset[];
  selectedPresetId: string | null;
  onPreset: (id: string | null) => void;
  autoRestart: boolean;
  autoRepair: boolean;
  onRestartChange: (value: boolean) => void;
  onRepairChange: (value: boolean) => void;
  suggestScan: boolean;
  scanning: boolean;
  canScan: boolean;
  onScan: () => void;
  onRecipes: () => void;
}

const iconButton = 'inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background/30 hover:bg-accent disabled:opacity-50';
const actionButton = 'flex w-full items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-accent disabled:opacity-50';

export default function BuildRuntimeControls(props: RuntimeControlsProps) {
  const { runtime, status, busy, onAction, autoRepair, autoRestart } = props;
  const [open, setOpen] = useState(false);
  const running = runtime?.status === 'running' || runtime?.status === 'starting';
  const actions = [
    { id: 'start', label: 'Start preview', Icon: Play },
    { id: 'restart', label: 'Restart preview', Icon: RefreshCw },
    { id: 'stop', label: 'Stop preview', Icon: Square },
    { id: 'build', label: 'Build project', Icon: Wrench },
  ] as const;
  const inBar = (id: string) => id === 'restart' || id === (running ? 'stop' : 'start');
  const description = ['Preview is ' + status.toLowerCase(), runtime?.port && 'Port ' + runtime.port,
    runtime?.buildStatus && runtime.buildStatus !== 'unknown' && 'Build ' + runtime.buildStatus,
    runtime?.lastError || runtime?.healthMessage].filter(Boolean).join(' · ');
  return (
    <>
      <BuildTooltip content={description} side="bottom">
        <span className="inline-flex items-center gap-2 px-2 text-sm font-medium">
          <span className={cn('size-2.5 rounded-full bg-muted-foreground',
            runtime?.status === 'running' && 'bg-emerald-400',
            runtime?.status === 'starting' && 'bg-amber-400',
            runtime?.status === 'error' && 'bg-destructive')} />
          <span className="hidden lg:inline">{status}</span>
        </span>
      </BuildTooltip>
      {actions.filter(action => inBar(action.id)).map(({ id, label, Icon }) => (
        <BuildTooltip key={id} content={label} side="bottom">
          <button type="button" className={iconButton} disabled={busy} aria-label={label}
            onClick={() => onAction(id)}><Icon className="size-4" /></button>
        </BuildTooltip>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <BuildTooltip content="Build project, presets, workspace scan, recipes and automation" side="bottom" align="end">
          <PopoverTrigger asChild>
            <button type="button" aria-label="Build tools" className={cn(iconButton, 'relative')}>
              <Ellipsis className="size-4" />
              {props.suggestScan && <span className="absolute right-0 top-0 size-2 rounded-full bg-primary" />}
            </button>
          </PopoverTrigger>
        </BuildTooltip>
        <PopoverContent align="end" className="max-h-[80vh] w-72 space-y-1 overflow-y-auto p-2" aria-label="Build tools">
          {actions.filter(action => !inBar(action.id)).map(({ id, label, Icon }) => (
            <button type="button" key={id} className={actionButton} disabled={busy}
              onClick={() => { setOpen(false); onAction(id); }}>
              <Icon className="size-4" />{label}
              {id === 'build' && runtime?.buildStatus && runtime.buildStatus !== 'unknown' &&
                <span className="ml-auto text-xs text-muted-foreground">{runtime.buildStatus}</span>}
            </button>
          ))}
          <button type="button" className={actionButton} disabled={!props.canScan || props.scanning}
            onClick={() => { setOpen(false); props.onScan(); }}>
            {props.scanning ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}Scan workspace
          </button>
          <button type="button" className={actionButton} onClick={() => { setOpen(false); props.onRecipes(); }}>
            <ClipboardList className="size-4" />Open recipe library
          </button>
          <label className="block border-y border-border p-2 text-xs text-muted-foreground">
            Build preset
            <select className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
              value={props.selectedPresetId ?? ''} onChange={event => {
                setOpen(false);
                props.onPreset(event.target.value || null);
              }}>
              <option value="">No preset</option>
              {props.presets.map(preset =>
                <option key={preset.id} value={preset.id}>{preset.name} · {preset.workspaceRelativePath || '.'}</option>
              )}
            </select>
          </label>
          <button type="button" className={actionButton} aria-pressed={autoRestart}
            onClick={() => props.onRestartChange(!autoRestart)}>
            <RefreshCw className="size-4" />Auto-restart{autoRestart && <Check className="ml-auto size-4 text-primary" />}
          </button>
          <button type="button" className={actionButton} aria-pressed={autoRepair}
            onClick={() => props.onRepairChange(!autoRepair)}>
            <Wrench className="size-4" />Auto-repair with AI{autoRepair && <Check className="ml-auto size-4 text-primary" />}
          </button>
          <p className="px-2 pb-1 text-xs text-muted-foreground">
            Auto-restart reloads the preview after runtime settings change. Auto-repair can send errors to the agent for a follow-up task.
          </p>
        </PopoverContent>
      </Popover>
    </>
  );
}
