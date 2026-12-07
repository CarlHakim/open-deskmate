import type { BuildWorkspaceBaselineCaptureResult } from '@accomplish/shared';

type Props = {
  items: BuildWorkspaceBaselineCaptureResult[];
  selected: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  onReview: (path: string) => void;
};

export function BuildCheckpointSelector({ items, selected, disabled, onSelect, onReview }: Props) {
  const active = items.find(item => item.baselineId === selected);
  if (!active || (items.length < 2 && !active.reviewFiles?.length)) return null;
  return <section className="space-y-1.5 rounded-md border border-border/60 px-2 py-1.5 text-xs" aria-label="Build checkpoints">
    {items.length > 1 && <label className="flex items-center gap-2">
      Checkpoint
      <select value={selected ?? ''} disabled={disabled} onChange={event => onSelect(event.target.value)}
        className="min-w-0 flex-1 rounded border border-border bg-background px-1 py-1">
        {items.map(item => <option key={item.baselineId} value={item.baselineId}>
          {new Date(item.capturedAt).toLocaleString()}{item.reviewFiles?.length ? ` · ${item.reviewFiles.length} for review` : ''}
        </option>)}
      </select>
    </label>}
    {!!active.reviewFiles?.length && <>
      <p className="font-medium">Kept for review</p>
      <ul className="max-h-28 overflow-auto">
        {active.reviewFiles.map(path => <li key={path}><button type="button" className="max-w-full truncate text-left text-primary underline"
          onClick={() => onReview(path)}>{path}</button></li>)}
      </ul>
    </>}
  </section>;
}
