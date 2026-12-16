import { Images, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { TaskSteps } from '@/components/chat/TaskSteps';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getAccomplish } from '@/lib/accomplish';
import type { ChatOutputArtifact } from '@/lib/chat-task-results';
import type { ParsedPlanItem } from '@/lib/conversation-plan';

export function ChatTaskProgress({ activity, plan, artifacts, working }: {
  activity?: { label: string; icon: LucideIcon };
  plan: ParsedPlanItem[];
  artifacts: ChatOutputArtifact[];
  working: boolean;
}) {
  const [openError, setOpenError] = useState('');
  if (!activity && !plan.length && !artifacts.length) return null;
  const ActivityIcon = activity?.icon;

  const openOutput = async (path: string) => {
    setOpenError('');
    try {
      const result = await getAccomplish().openPath(path);
      if (!result.ok) setOpenError(result.error || 'Could not open this output.');
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : 'Could not open this output.');
    }
  };

  return (
    <div role="group" aria-label="Chat progress" className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-xs">
      {activity && ActivityIcon && <span role="status" className="flex h-6 min-w-0 items-center gap-1.5 px-1 text-muted-foreground" title={activity.label}>
        <ActivityIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        <span className="truncate">{activity.label}</span>
      </span>}
      <TaskSteps plan={plan} working={working} />
      {artifacts.length > 0 && (
        <Popover onOpenChange={() => setOpenError('')}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost" className="h-6 gap-1.5 px-1.5 text-xs" aria-label={`Chat outputs, ${artifacts.length}`}>
              <Images aria-hidden="true" className="size-3.5" /> Outputs ({artifacts.length})
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label="Chat outputs" className="max-h-[min(26rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-2rem))] space-y-2 overflow-auto p-3 text-xs">
            <h3 className="font-semibold">Chat outputs</h3>
            {openError && <p role="alert" className="break-words text-destructive">{openError}</p>}
            <ul className="space-y-1">
              {artifacts.map((artifact, index) => (
                <li key={artifact.kind === 'file' ? artifact.path : `screenshot-${index}`} className="rounded-md border border-border/60 px-2 py-1.5">
                  {artifact.kind === 'file' ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate" title={artifact.path}>{artifact.label}</span>
                      <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs"
                        aria-label={`Open ${artifact.label}`} onClick={() => void openOutput(artifact.path)}>Open</Button>
                    </div>
                  ) : (
                    <details>
                      <summary className="cursor-pointer">Preview {artifact.label.toLowerCase()}</summary>
                      <img src={artifact.data} alt={artifact.label} loading="lazy"
                        className="mt-1 max-h-60 w-full rounded object-contain" />
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
