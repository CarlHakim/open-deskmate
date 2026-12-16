import { ChevronDown, CircleCheck, ListChecks } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatPlanStatusLabel, type ParsedPlanItem } from '@/lib/conversation-plan';
import { cn } from '@/lib/utils';

export function TaskSteps({ plan, working, title = 'Task steps', className, variant = 'chat' }: {
  plan: ParsedPlanItem[];
  working: boolean;
  title?: string;
  className?: string;
  variant?: 'chat' | 'build';
}) {
  if (!plan.length) return null;
  const completed = plan.filter(item => item.status === 'completed').length;
  const currentStep = working ? plan.find(item => item.status === 'in_progress') : undefined;
  const blocked = plan.filter(item => item.status === 'blocked' || item.status === 'failed').length;
  const label = `${completed} of ${plan.length} done${blocked ? ` · ${blocked} blocked or failed` : ''}${currentStep ? ` · ${currentStep.content}` : ''}`;
  const build = variant === 'build';
  const complete = completed === plan.length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn('flex h-6 min-w-0 items-center gap-1.5 rounded px-1.5 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
          aria-label={`${title}, ${label}`} title={`${title} · ${label}`}>
          {build && complete
            ? <CircleCheck className="size-4 shrink-0 fill-emerald-500 text-white dark:fill-teal-300 dark:text-slate-950" aria-hidden="true" />
            : <ListChecks className={cn('size-3.5 shrink-0 text-muted-foreground', build && blocked > 0 && 'text-amber-700 dark:text-amber-300')} aria-hidden="true" />}
          {build && <span className="build-step-short hidden">{completed}/{plan.length} steps</span>}
          <span className={cn("truncate", build && "build-step-long")}>
            {build && complete ? `${completed} of ${plan.length} ${completed === 1 ? 'step' : 'steps'} complete` : label}
          </span>
          {build && <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={title} className="max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-2rem))] space-y-2 overflow-auto p-3 text-xs">
        <h3 className="font-semibold">{title}</h3>
        <ol className="space-y-1">
          {plan.map((item, index) => (
            <li key={`${item.id}:${index}`} className="flex items-start gap-2 rounded-md border border-border/60 px-2 py-1.5">
              <span className="min-w-0 flex-1 break-words">{item.content}</span>
              <span className={cn('shrink-0 text-muted-foreground', item.status === 'completed' && 'text-emerald-700 dark:text-emerald-300',
                (item.status === 'blocked' || item.status === 'failed') && 'text-destructive',
                item.status === 'in_progress' && 'text-primary')}>
                {formatPlanStatusLabel(item.status)}
              </span>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  );
}
