import { useState, type ReactNode } from 'react';
import { ChevronDown, Code, GitBranch, Loader2, Undo2 } from 'lucide-react';
import type { BuildWorkspaceDiff } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { pathLeaf } from '@/lib/workspace-paths';
import { cn } from '@/lib/utils';
import { getFileIcon } from './BuildFileTree';

export interface BuildChangedFileSummary {
  relativePath: string;
  changeType?: NonNullable<BuildWorkspaceDiff['files']>[number]['changeType'];
  addedLines: number;
  deletedLines: number;
}

export interface BuildChangedFilesSummaryResult {
  files: BuildChangedFileSummary[];
  totalAddedLines: number;
  totalDeletedLines: number;
}

function LineCounts({ added, deleted }: { added: number; deleted: number }) {
  return (
    <span className="inline-flex shrink-0 gap-3 text-xs font-medium tabular-nums">
      <span className="text-emerald-700 dark:text-emerald-300">+{added}</span>
      <span className="text-rose-700 dark:text-rose-400">−{deleted}</span>
    </span>
  );
}

function FileName({ path }: { path: string }) {
  const name = pathLeaf(path);
  const directory = path.slice(0, -name.length - 1);
  return (
    <span className="min-w-0 flex-1 truncate">
      {name}
      {directory && <span className="ml-2 text-xs text-muted-foreground">{directory}</span>}
    </span>
  );
}

export function BuildChangedFilesSummaryCard({ summary, canUndo, undoBusy, onUndo, onReview, progress }: {
  progress?: ReactNode;
  summary: BuildChangedFilesSummaryResult;
  canUndo: boolean;
  undoBusy: boolean;
  onUndo: () => void;
  onReview: (relativePath?: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const files = summary.files;
  if (!files.length) return progress ?? null;

  return (
    <section aria-label="Edited files" className="space-y-2.5">
      <div className="overflow-hidden rounded-lg border border-border bg-background/40">
        <button
          type="button"
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold hover:bg-accent/70"
          aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}
        >
          <Code className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="mr-auto">{files.length} {files.length === 1 ? 'file' : 'files'} edited</span>
          <LineCounts added={summary.totalAddedLines} deleted={summary.totalDeletedLines} />
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', expanded && 'rotate-180')} aria-hidden="true" />
        </button>
        {expanded && (
          <div className="divide-y divide-border/60 border-t border-border/70">
            {files.slice(0, 6).map(file => (
              <button
                key={file.relativePath}
                type="button"
                className="flex w-full items-center gap-2.5 py-1.5 pl-3 pr-9 text-left text-[13px] hover:bg-accent/60"
                onClick={() => onReview(file.relativePath)}
                title={file.relativePath}
                aria-label={`Review changes in ${file.relativePath}, ${file.addedLines} added, ${file.deletedLines} deleted`}
              >
                {getFileIcon(file.relativePath, false)}
                <FileName path={file.relativePath} />
                <LineCounts added={file.addedLines} deleted={file.deletedLines} />
              </button>
            ))}
            {files.length > 6 && (
              <button type="button" className="w-full px-3 py-2 text-left text-xs text-muted-foreground hover:bg-accent" onClick={() => onReview()}>
                +{files.length - 6} more {files.length === 7 ? 'file' : 'files'}
              </button>
            )}
          </div>
        )}
      </div>
      {progress}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="button" className="h-8 gap-2 px-3 text-xs dark:bg-teal-300 dark:text-slate-950 dark:hover:bg-teal-200"
          onClick={() => onReview()} title="Open the Changes & Git review panel.">
          <GitBranch aria-hidden="true" className="size-3.5" />
          Review changes
        </Button>
        <Button
          size="sm"
          type="button"
          variant="outline"
          className="h-8 gap-2 px-3 text-xs"
          disabled={!canUndo || undoBusy}
          onClick={onUndo}
          title={canUndo ? 'Undo pending Build changes and restore the captured baseline.' : 'Undo is available while a Build preview or approval baseline is active.'}
        >
          {undoBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />}
          Undo
        </Button>
      </div>
    </section>
  );
}
