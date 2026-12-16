import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

export const field =
  'w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-muted-foreground';
export const card = 'min-w-0 space-y-3 rounded-xl border border-border bg-background/50 p-3';
export const muted = 'text-xs leading-relaxed text-muted-foreground';
export const button =
  'rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed';
export const primary =
  'rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed';
export const pair = 'grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),1fr))]';
export type Agent = { id: string; name: string };

export function Label({ text, children, help }: { text: string; children: ReactNode; help?: ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1 text-xs font-medium">
      <span>{text}</span>
      {children}
      {help && <span className={'block font-normal ' + muted}>{help}</span>}
    </label>
  );
}
export function Toggle({
  label,
  checked,
  set,
  help,
}: {
  label: string;
  checked: boolean;
  set: (v: boolean) => void;
  help?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 text-left"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => set(!checked)}
    >
      <span className="flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {help && <span className={'block ' + muted}>{help}</span>}
      </span>
      <span
        aria-hidden
        className={
          'flex h-5 w-9 shrink-0 rounded-full p-0.5 ' + (checked ? 'bg-primary' : 'bg-muted-foreground/50')
        }
      >
        <span
          className={
            'flex h-4 w-4 items-center justify-center rounded-full bg-background transition-transform ' +
            (checked ? 'translate-x-4' : '')
          }
        >
          {checked && <Check size={11} />}
        </span>
      </span>
    </button>
  );
}
