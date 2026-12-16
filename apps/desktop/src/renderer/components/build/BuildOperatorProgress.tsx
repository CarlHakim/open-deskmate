import { useMemo } from 'react';
import { ChevronDown, CircleCheck, ClipboardCheck } from 'lucide-react';
import type { BuildDeliverableCheck, BuildQualityCheckRun, TaskMessage } from '@accomplish/shared';
import DeliveryRequirements from '@/components/chat/DeliveryRequirements';
import { TaskSteps } from '@/components/chat/TaskSteps';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { manualCheckForTurn, summarizeBuildProgress, type BuildProgressRow, type BuildRecordedCheck, type ParsedPlanItem } from '@/lib/build-task-progress';
import { cn } from '@/lib/utils';

const triggerClass = 'flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const panelClass = 'max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-2rem))] space-y-2 overflow-auto p-3 text-xs';

const checkStatusLabel = {
  success: 'passed', failed: 'failed', running: 'running', queued: 'incomplete', skipped: 'incomplete',
} as const;

// Older turns are parsed only when their virtualized row is on screen.
export function BuildPastProgress({ messages, row, sessionCheck, diffSignature }: {
  messages: TaskMessage[];
  row: BuildProgressRow;
  sessionCheck?: BuildQualityCheckRun;
  diffSignature?: string;
}) {
  const { start, end } = row;
  const progress = useMemo(() => summarizeBuildProgress(messages.slice(start, end), false), [messages, start, end]);
  const projectRun = manualCheckForTurn(sessionCheck, progress, diffSignature, messages[end]?.timestamp);
  return <BuildOperatorProgress {...progress} projectRun={projectRun} working={false} />;
}

export function BuildOperatorProgress({ plan, checks, outputs = [], projectRun, working }: {
  plan: ParsedPlanItem[];
  checks: BuildRecordedCheck[];
  outputs?: BuildDeliverableCheck[];
  projectRun?: BuildQualityCheckRun;
  working: boolean;
}) {
  const projectChecks = projectRun?.checks ?? [];
  const hasVerification = checks.length > 0 || outputs.length > 0 || projectChecks.length > 0;
  if (!plan.length && !hasVerification) return null;

  const recordedStatuses = [...checks.map(check => check.status), ...projectChecks.map(check => checkStatusLabel[check.status])];
  const outputCount = outputs.filter(check => check.passed).length;
  const verificationLabel = [
    ...(['failed', 'incomplete', 'running', 'passed'] as const).flatMap(status => {
      const count = recordedStatuses.filter(item => item === status).length;
      return count ? [`${count} ${status}`] : [];
    }),
    ...(outputs.length ? [`${outputCount}/${outputs.length} outputs verified`] : []),
  ].join(' · ');
  const needsAttention = recordedStatuses.includes('failed') || recordedStatuses.includes('incomplete') || outputCount < outputs.length;
  const allPassed = !needsAttention && !recordedStatuses.includes('running');
  const verificationSummary = allPassed && recordedStatuses.length > 0 && !outputs.length
    ? `${recordedStatuses.length} ${recordedStatuses.length === 1 ? 'check' : 'checks'} passed`
    : verificationLabel;

  return (
    <div
      className={cn(
        'flex min-w-0 shrink-0 items-center text-xs',
        working ? 'border-b border-border/70 bg-muted/30 px-1.5' : 'mt-2 rounded-lg border border-border bg-muted/25',
      )}
      aria-label="Build progress"
      role="group"
    >
      <TaskSteps plan={plan} working={working} title="Project steps" variant="build" className={triggerClass} />
      {plan.length > 0 && hasVerification && <span className="h-4 w-px bg-border" aria-hidden="true" />}
      {hasVerification && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={cn(triggerClass, allPassed && 'text-emerald-700 dark:text-teal-300')}
              aria-label={`Verification, ${verificationLabel}`} title={verificationLabel}>
              {allPassed
                ? <CircleCheck className="size-4 shrink-0" aria-hidden="true" />
                : <ClipboardCheck className={cn('size-4 shrink-0 text-muted-foreground', needsAttention && 'text-amber-700 dark:text-amber-300')} aria-hidden="true" />}
              {verificationLabel === verificationSummary ? <span className="truncate">{verificationSummary}</span> : <>
                <span className="build-check-short hidden truncate">{verificationLabel}</span>
                <span className="build-check-long truncate">{verificationSummary}</span>
              </>}
              <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label="Build verification" className={panelClass}>
            <h3 className="font-semibold">Build verification</h3>
            {checks.length > 0 && <section aria-label="Agent checks">
              <h4 className="mb-1 font-medium text-muted-foreground">Agent checks</h4>
              <ul className="space-y-1">
                {checks.map(check => <li key={check.key}><CheckDetails {...check} /></li>)}
              </ul>
            </section>}
            {projectChecks.length > 0 && <section aria-label="Workspace checks">
              <h4 className="mb-1 font-medium text-muted-foreground">Workspace checks</h4>
              <ul className="space-y-1">
                {projectChecks.map(check => (
                  <li key={check.kind}><CheckDetails label={check.label} status={checkStatusLabel[check.status]} detail={check.output || check.summary} /></li>
                ))}
              </ul>
            </section>}
            {outputs.length > 0 && <section aria-label="Required outputs">
              <h4 className="mb-1 font-medium text-muted-foreground">Required outputs</h4>
              <ul className="space-y-1">
                {outputs.map(check => <li key={check.path}><DeliveryRequirements check={check} /></li>)}
              </ul>
            </section>}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function CheckDetails({ label, status, detail }: Pick<BuildRecordedCheck, 'label' | 'status' | 'detail'>) {
  const text = <span className="break-words">{label} · <strong>{status}</strong></span>;
  if (!detail) return text;
  return (
    <details>
      <summary className="cursor-pointer">{text}</summary>
      <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-2 text-[11px]">
        {detail.slice(0, 4000)}
      </pre>
    </details>
  );
}
