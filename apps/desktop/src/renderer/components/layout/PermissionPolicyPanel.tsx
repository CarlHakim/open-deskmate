import { useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Ban, Check, ChevronRight, CircleHelp, FileText, Folder, Info, Settings2, SlidersHorizontal, Terminal, User } from 'lucide-react';
import type { PermissionPolicyAction } from '@accomplish/shared';

const pages = [
  { title: 'Defaults', Icon: Settings2 },
  { title: 'Tool rules', Icon: SlidersHorizontal },
  { title: 'Agent preview', Icon: User },
  { title: 'Decision log', Icon: FileText },
] as const;
type Page = typeof pages[number]['title'];

const choices = [
  { value: 'prompt', label: 'Ask', Icon: CircleHelp, color: 'bg-sky-300 text-slate-950' },
  { value: 'allow', label: 'Allow', Icon: Check, color: 'bg-emerald-300 text-slate-950' },
  { value: 'deny', label: 'Deny', Icon: Ban, color: 'bg-rose-300 text-slate-950' },
] as const;

type Control<T> = { value: T; change: (value: T) => void };
type RowProps = { title: string; description: string } & (Control<boolean> | Control<PermissionPolicyAction>);

function isSwitch(row: RowProps): row is RowProps & Control<boolean> {
  return typeof row.value === 'boolean';
}

function PolicyRow(props: RowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3 first-of-type:border-0">
      <div className="min-w-[13rem] flex-1">
        <p className="text-sm font-medium">{props.title}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{props.description}</p>
      </div>
      {isSwitch(props) ? (
        <button type="button" role="switch" aria-label={props.title} aria-checked={props.value}
          className="flex h-6 w-11 items-center rounded-full bg-muted-foreground p-1 transition-colors aria-checked:justify-end aria-checked:bg-emerald-500"
          onClick={() => props.change(!props.value)}>
          <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
        </button>
      ) : (
        <div role="group" aria-label={props.title} className="grid w-[18rem] max-w-full grid-cols-3 divide-x divide-border overflow-hidden rounded-lg border border-input bg-background">
          {choices.map(({ value, label, Icon, color }) => (
            <button type="button" key={value} aria-pressed={props.value === value}
              onClick={() => props.change(value)}
              className={'flex items-center justify-center gap-1.5 py-2 text-sm font-medium focus-visible:outline-offset-[-3px] ' +
                (props.value === value ? color : 'hover:bg-muted')}>
              <Icon className="h-4 w-4" />{label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PermissionPolicyPanel(props: {
  workspace: Control<boolean>;
  task: Control<boolean>;
  files: Control<PermissionPolicyAction>;
  tools: Control<PermissionPolicyAction>;
  questions: Control<PermissionPolicyAction>;
  ruleCount: number;
  auditCount: number;
  dirty: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  message: string | null;
  rules: ReactNode;
  preview: ReactNode;
  log: ReactNode;
  actions: ReactNode;
}) {
  const [page, selectPage] = useState<Page>('Defaults');
  const top = useRef<HTMLDivElement>(null);
  const setPage = (next: Page) => {
    const viewport = top.current?.closest('.overflow-y-auto');
    if (top.current && viewport && top.current.getBoundingClientRect().top < viewport.getBoundingClientRect().top) {
      top.current.scrollIntoView?.({ block: 'start' });
    }
    selectPage(next);
  };
  return (
    <div ref={top} className="min-w-0">
      <div role="group" aria-label="Permission policy sections"
        className="sticky -top-4 z-10 mb-4 flex flex-wrap gap-x-5 border-b border-border bg-card">
        {pages.map(({ title, Icon }) => (
          <button key={title} type="button" aria-pressed={page === title} onClick={() => setPage(title)}
            className="flex items-center gap-2 border-b-2 border-transparent px-1 py-3 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-sky-500 aria-pressed:text-sky-700 dark:aria-pressed:text-sky-300">
            <Icon className="h-4 w-4" />{title}
            {title === 'Decision log' && <span aria-hidden="true" className="rounded-full bg-muted px-2 text-xs">{props.auditCount}</span>}
          </button>
        ))}
      </div>
      <fieldset disabled={props.loading || props.saving} className="min-w-0">
        <div hidden={page !== 'Defaults'} className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-sm">
            <Info className="h-4 w-4 text-sky-500" />
            <span className="min-w-[12rem] flex-1">Global defaults apply unless an agent has its own rules.</span>
            <button type="button" onClick={() => setPage('Agent preview')} className="flex items-center gap-2 text-xs font-medium text-sky-700 hover:underline dark:text-sky-300">
              Preview agent rules <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          <section className="rounded-xl border border-border bg-background/30 px-4 pb-1 pt-4">
            <h3 className="flex items-center gap-2 font-semibold"><Folder className="h-5 w-5 text-sky-500" />File permissions</h3>
            <PolicyRow title="Allow workspace edits" description="Skip prompts for writes inside the active workspace." {...props.workspace} />
            <PolicyRow title="Honor “Allow all” for this task" description="Apply a task’s file approval to later file requests in that task." {...props.task} />
            <PolicyRow title="Other file operations" description="Used when neither file approval applies." {...props.files} />
          </section>
          <section className="rounded-xl border border-border bg-background/30 px-4 pb-1 pt-4">
            <h3 className="flex items-center gap-2 font-semibold"><Terminal className="h-5 w-5 text-sky-500" />Runtime permissions</h3>
            <PolicyRow title="Tool calls" description="Default for tools without a specific rule." {...props.tools} />
            <PolicyRow title="Interactive questions" description="Choose how to handle questions from an agent." {...props.questions} />
          </section>
          <button type="button" onClick={() => setPage('Tool rules')} className="flex w-full items-center gap-3 rounded-lg border border-border bg-background/30 px-4 py-3 text-left hover:bg-muted">
            <SlidersHorizontal className="h-4 w-4" /><span className="text-sm font-semibold">Tool rules</span>
            <span className="flex-1 text-xs text-muted-foreground">{props.ruleCount} built-in tools and custom allow and block lists</span><ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <div hidden={page !== 'Tool rules'} className="space-y-4">{props.rules}</div>
        <div hidden={page !== 'Agent preview'} className="space-y-4">
          {props.dirty && <p className="text-sm text-amber-700 dark:text-amber-300">This preview uses the saved policy. Save changes to update it.</p>}
          {props.preview}
        </div>
        <div hidden={page !== 'Decision log'} className="space-y-4">{props.log}</div>
      </fieldset>
      <div className="sticky -bottom-4 z-10 -mb-4 mt-4 flex flex-wrap items-center gap-2 border-t border-border bg-card py-3">
        <div className="mr-auto text-xs" role="status">
          <span className="flex items-center gap-2">
            <span className={'h-2 w-2 rounded-full ' + (props.dirty ? 'bg-amber-400' : 'bg-emerald-400')} />
            {props.loading ? 'Loading…' : props.dirty ? 'Unsaved changes' : 'Saved'}
          </span>
          {props.error ? <p role="alert" className="mt-1 text-destructive">{props.error}</p>
            : props.message && <p className="mt-1 text-muted-foreground">{props.message}</p>}
        </div>
        {props.actions}
      </div>
    </div>
  );
}
