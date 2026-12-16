import { useCallback, useState } from 'react';
import { ChevronDown, ChevronUp, CircleCheck, Columns3, FileText, GitBranch, ListChecks, Terminal } from 'lucide-react';
import type { BuildQualityCheckRun } from '@accomplish/shared';
import type { BuildRecordedCheck } from '@/lib/build-task-progress';
import { cn } from '@/lib/utils';
import { BuildTooltip } from './BuildTooltip';

const tools = [
  { id: 'terminal', title: 'Terminal', Icon: Terminal },
  { id: 'runtimeLogs', title: 'Runtime logs', Icon: FileText },
  { id: 'diff', title: 'Changes & Git', Icon: GitBranch },
] as const;
export type BuildTool = typeof tools[number]['id'];
export type BuildToolSelection = BuildTool | 'split';
export type ToolVisibility = Record<BuildTool, boolean>;

export function activeBuildTool(selection: BuildToolSelection, visible: ToolVisibility): BuildToolSelection | undefined {
  const available = tools.filter(tool => visible[tool.id]);
  if (selection === 'split' && available.length > 1) return 'split';
  if (selection !== 'split' && visible[selection]) return selection;
  return available[0]?.id;
}

const initialPanel = { tool: 'terminal' as BuildTool, open: false, split: false, wasOpen: false };

export function useBuildToolsPanel(visible: ToolVisibility, previewHidden: boolean) {
  const [panel, setPanel] = useState(initialPanel);
  const activeTool = activeBuildTool(panel.split ? 'split' : panel.tool, visible);
  const expandedTools = panel.open || previewHidden;
  const sideBySide = expandedTools && activeTool === 'split';
  const selectTool = useCallback((tool: BuildToolSelection) => {
    if (tool !== 'split') {
      setPanel({ ...initialPanel, tool, open: true });
    } else if (sideBySide) {
      setPanel(previous => ({ ...previous, split: false, open: previous.wasOpen }));
    } else {
      setPanel(previous => ({
        tool: activeTool && activeTool !== 'split' ? activeTool : previous.tool,
        split: true, open: true, wasOpen: previous.open,
      }));
    }
  }, [activeTool, sideBySide]);
  const resetPanel = useCallback(() => setPanel(initialPanel), []);
  const togglePanel = useCallback(() => setPanel(previous => ({ ...previous, open: !previous.open })), []);
  return { activeTool, expandedTools, sideBySide, selectTool, resetPanel, togglePanel };
}

export function checkSummary(checks: BuildRecordedCheck[], run?: BuildQualityCheckRun) {
  const results = [...checks.map(check => check.status),
    ...(run?.checks ?? []).map(check => check.status === 'success' ? 'passed'
      : check.status === 'skipped' || check.status === 'queued' ? 'incomplete' : check.status)];
  for (const status of ['failed', 'running', 'incomplete', 'passed'] as const) {
    const count = results.filter(result => result === status).length;
    if (count) return { status, label: count + ' ' + status };
  }
  return null;
}

interface Props {
  visible: ToolVisibility;
  selection?: BuildToolSelection;
  expanded: boolean;
  canCollapse: boolean;
  changedFiles: number;
  checks: BuildRecordedCheck[];
  run?: BuildQualityCheckRun;
  onSelect: (tool: BuildToolSelection) => void;
  onToggle: () => void;
  onReview: () => void;
}

export function BuildToolsBar({ visible, selection, expanded, canCollapse, changedFiles,
  checks, run, onSelect, onToggle, onReview }: Props) {
  const available = tools.filter(tool => visible[tool.id]);
  const summary = checkSummary(checks, run);
  const control = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground';
  const selected = 'bg-accent text-foreground';
  const toggleLabel = expanded ? 'Collapse tools' : 'Expand tools';
  const sideBySide = expanded && selection === 'split';
  const splitLabel = sideBySide ? 'Turn off side by side' : 'Show visible tools side by side';
  return (
    <div data-focus-secondary="build-tools" className="build-tools-bar shrink-0 border-y border-border bg-card">
      <div role="group" aria-label="Build tools panel" className="flex h-11 min-w-0 items-center gap-1 overflow-x-auto px-2">
        {available.map(({ id, title, Icon }) => (
          <BuildTooltip key={id} content={title}>
            <button type="button" aria-label={title} aria-pressed={expanded && selection === id}
              className={cn(control, selection === id && selected)}
              onClick={() => expanded && selection === id && canCollapse ? onToggle() : onSelect(id)}>
              <Icon className="size-4" />
              <span className="build-tool-name">{title}</span>
              {id === 'diff' && changedFiles > 0 && (
                <span className="rounded-full bg-amber-500/10 px-1.5 font-semibold tabular-nums text-amber-700 dark:text-amber-300">{changedFiles}</span>
              )}
            </button>
          </BuildTooltip>
        ))}
        <div className="ml-auto" />
        {summary && (
          <BuildTooltip content={'Review checks · ' + summary.label}>
            <button type="button" className={cn(control,
              summary.status === 'passed' ? 'text-emerald-700 dark:text-teal-300'
                : summary.status === 'failed' ? 'text-destructive' : 'text-amber-600 dark:text-amber-300')}
              aria-label={'Review checks, ' + summary.label} onClick={onReview}>
              {summary.status === 'passed' ? <CircleCheck className="size-4" /> : <ListChecks className="size-4" />}
              <span className="build-check-label">{summary.label}</span>
            </button>
          </BuildTooltip>
        )}
        {available.length > 1 && (
          <BuildTooltip content={<span>{splitLabel}</span>}>
            <button type="button" className={cn(control, sideBySide && selected)}
              aria-label={splitLabel} aria-pressed={sideBySide}
              onClick={() => onSelect('split')}><Columns3 className="size-4" /></button>
          </BuildTooltip>
        )}
        {canCollapse && (
          <BuildTooltip content={toggleLabel}>
            <button type="button" className={control} aria-expanded={expanded} aria-label={toggleLabel} onClick={onToggle}>
              {expanded ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
            </button>
          </BuildTooltip>
        )}
      </div>
    </div>
  );
}
