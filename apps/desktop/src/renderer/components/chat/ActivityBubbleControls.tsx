import { ChevronRight, ListTree } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ActivityDisclosure } from '@/lib/activity-bubbles';
import {
  normalizeActivityBubbleVisibility, setActivityBubbleVisibility, useActivityBubbleVisibility,
  type ActivityBubbleVisibility,
} from '@/stores/activityBubbleStore';

const visibilityLabels: Record<ActivityBubbleVisibility, string> = {
  always: 'Always show',
  'while-working': 'Only while working',
  never: 'Never show',
};

export function ChatActivityBubbleSetting({ agentId }: { agentId?: string | null }) {
  const visibility = useActivityBubbleVisibility('chat', agentId);
  return (
    <label className="flex items-center justify-between gap-3 text-xs font-medium">
      Activity bubbles
      <select value={visibility} className="min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-xs"
        onChange={event => setActivityBubbleVisibility('chat', agentId, normalizeActivityBubbleVisibility(event.target.value))}>
        {Object.entries(visibilityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  );
}

export function BuildActivityBubbleMenu({ agentId }: { agentId?: string | null }) {
  const visibility = useActivityBubbleVisibility('build', agentId);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0"
          aria-label="Activity bubbles" title={`Activity bubbles · ${visibilityLabels[visibility]}`}>
          <ListTree className="size-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Activity bubbles</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={visibility}
          onValueChange={value => setActivityBubbleVisibility('build', agentId, normalizeActivityBubbleVisibility(value))}>
          {Object.entries(visibilityLabels).map(([value, label]) => (
            <DropdownMenuRadioItem key={value} value={value}>{label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ActivityBubbleDisclosure({ disclosure, onToggle }: {
  disclosure: ActivityDisclosure;
  onToggle: (turnId: string) => void;
}) {
  return (
    <button type="button" aria-expanded={disclosure.expanded}
      className="my-0.5 flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => onToggle(disclosure.turnId)}>
      <ChevronRight className={disclosure.expanded ? 'size-3.5 rotate-90' : 'size-3.5'} aria-hidden="true" />
      {disclosure.expanded ? 'Hide activity' : 'Show activity'} ({disclosure.count})
    </button>
  );
}
