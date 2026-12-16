import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from 'react';
import {
  Code2,
  ExternalLink,
  Info,
  Loader2,
  Maximize,
  Minimize,
  Monitor,
  PanelBottomClose,
  RefreshCw,
  RotateCw,
  Scissors,
  Smartphone,
  Tablet,
} from 'lucide-react';
import type { BuildSessionSnapshot, BuildWorkspaceFingerprint } from '@accomplish/shared';
import { cn } from '@/lib/utils';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { BuildTooltip } from './BuildTooltip';
import PreviewComparison from './PreviewComparison';
import './BuildPreviewPane.css';

const viewports = [
  { label: 'Desktop', width: 0, icon: Monitor },
  { label: 'Tablet', width: 768, icon: Tablet },
  { label: 'Mobile', width: 390, icon: Smartphone },
] as const;
const views = [
  { id: 'preview', label: 'Preview', icon: Monitor },
  { id: 'editor', label: 'File Editor', icon: Code2 },
] as const;
type View = (typeof views)[number]['id'];

type Props = {
  view: View;
  onView: (view: View) => void;
  onHide: () => void;
  snapshot: BuildSessionSnapshot | null;
  fingerprint: BuildWorkspaceFingerprint | null;
  refreshing: boolean;
  onRefresh: () => void;
  browserUrl: string | null;
  onOpenBrowser: () => void;
  frameUrl?: string;
  captureRef: Ref<HTMLDivElement>;
  captureComparison: ComponentProps<typeof PreviewComparison>['capture'];
  capturing: boolean;
  selectArea: () => void;
  captureFullPage: () => void;
  selectionOverlay: ReactNode;
  children: ReactNode;
  answerPreview?: ReactNode;
};

const iconButton = 'size-8 rounded-md text-foreground/80 hover:bg-muted hover:text-foreground';

function ProjectInfo({
  snapshot,
  fingerprint,
  refreshing,
  onRefresh,
}: Pick<Props, 'snapshot' | 'fingerprint' | 'refreshing' | 'onRefresh'>) {
  const git = fingerprint?.git;
  const next = fingerprint?.next;
  const details = [
    ['Project type', snapshot?.detection.projectType],
    ['Preview', snapshot?.detection.previewStrategy],
    ['Workspace', fingerprint?.workspaceRoot || snapshot?.workspaceRoot],
    ['Package', [fingerprint?.packageName, fingerprint?.packageVersion].filter(Boolean).join('@')],
    [
      'Git',
      git?.available
        ? [git.branch || 'detached', git.shortCommit || git.commit, git.dirty ? 'dirty' : 'clean']
            .filter(Boolean)
            .join(' · ')
        : 'Not detected',
    ],
    ['Next build', next?.buildId || (next?.isNextProject ? 'No .next/BUILD_ID yet' : 'Not a Next project')],
    ['Runtime command', snapshot?.runtime.activeCommand],
    ['Refreshed', fingerprint?.generatedAt && new Date(fingerprint.generatedAt).toLocaleString()],
  ];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className={iconButton}
          aria-label="Build fingerprint"
          title="Show project details and build fingerprint."
        >
          <Info className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[75vh] w-[min(390px,90vw)] overflow-auto p-3"
        aria-label="Project details"
      >
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Build Fingerprint</h3>
          <Button
            size="icon"
            variant="ghost"
            className={iconButton}
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Refresh build fingerprint"
            title="Recalculate and refresh project fingerprint details."
          >
            {refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          </Button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs">
          {details.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value || 'N/A'}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function ScreenshotMenu({
  available,
  capturing,
  selectArea,
  captureFullPage,
}: Pick<Props, 'capturing' | 'selectArea' | 'captureFullPage'> & { available: boolean }) {
  const [open, setOpen] = useState(false);
  const disabled = !available || capturing;
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <BuildTooltip
        side="bottom"
        content={
          available ? 'Take a screenshot of the preview.' : 'Start the runtime preview to take a screenshot.'
        }
      >
        <span className="inline-flex">
          <PopoverTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className={iconButton}
              disabled={disabled}
              aria-label="Screenshot"
            >
              {capturing ? <Loader2 className="size-4 animate-spin" /> : <Scissors className="size-4" />}
            </Button>
          </PopoverTrigger>
        </span>
      </BuildTooltip>
      <PopoverContent align="end" className="w-60 p-1.5" aria-label="Capture preview">
        <button
          type="button"
          className="flex w-full items-start gap-2 rounded-md p-2 text-left text-xs hover:bg-muted"
          onClick={() => {
            setOpen(false);
            selectArea();
          }}
        >
          <Scissors className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            <span className="block font-medium">Select area</span>
            <span className="text-muted-foreground">Drag over the current preview to capture a region.</span>
          </span>
        </button>
        <button
          type="button"
          className="flex w-full items-start gap-2 rounded-md p-2 text-left text-xs hover:bg-muted"
          onClick={() => {
            setOpen(false);
            captureFullPage();
          }}
        >
          <Maximize className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            <span className="block font-medium">Full preview</span>
            <span className="text-muted-foreground">Capture the entire page at desktop width.</span>
          </span>
        </button>
      </PopoverContent>
    </Popover>
  );
}

// Keep the iframe's CSS viewport at the selected breakpoint even when the pane is
// narrower. Only the rendered frame scales. Area capture uses the unscaled host.
function PreviewFrame({ url, width, selecting }: { url: string; width: number; selecting: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !width) return;
    setAvailableWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  const scale = width && availableWidth ? Math.min(1, availableWidth / width) : 1;
  return (
    <div className="h-full overflow-hidden" ref={host}>
      <iframe
        title="Build Preview"
        aria-label="Build Preview"
        src={url}
        className={cn('block h-full w-full origin-top-left', selecting && 'pointer-events-none select-none')}
        style={width ? { width, height: `${100 / scale}%`, transform: `scale(${scale})` } : undefined}
      />
    </div>
  );
}

export default function BuildPreviewPane(props: Props) {
  const { view, frameUrl, browserUrl, onView, selectionOverlay } = props;
  const [width, setWidth] = useState<number>(0);
  const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const preview = view === 'preview';
  const live = Boolean(preview && frameUrl);
  const toggleLabel = expanded ? 'Restore panel size' : 'Maximize panel';
  const info = (
    <ProjectInfo
      snapshot={props.snapshot}
      fingerprint={props.fingerprint}
      refreshing={props.refreshing}
      onRefresh={props.onRefresh}
    />
  );

  useEffect(() => {
    if (!expanded || selectionOverlay) return;
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="menu"]')
      ) {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [expanded, selectionOverlay]);

  return (
    <section
      aria-label="Runtime Preview and File Editor"
      className={cn(
        'build-preview-pane flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
        expanded ? 'fixed inset-0 z-40' : 'relative',
      )}
    >
      <div className="build-preview-toolbar flex shrink-0 items-center justify-between gap-1 overflow-x-auto border-b border-border bg-card px-2">
        <div className="flex items-center" role="group" aria-label="Workspace view">
          {views.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              onClick={() => onView(id)}
              aria-pressed={view === id}
              title={id === 'preview' ? 'Show runtime preview.' : 'Show file editor.'}
              aria-label={label}
              className={cn(
                'build-preview-tab flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap border-b-2 text-[13px] transition-colors hover:bg-muted/60',
                view === id
                  ? 'border-primary font-semibold text-foreground'
                  : 'border-transparent text-foreground/75',
              )}
            >
              <Icon className="size-[17px]" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!preview && info}
          <PreviewComparison available={live} capture={props.captureComparison} />
          <ScreenshotMenu
            available={live}
            capturing={props.capturing}
            selectArea={props.selectArea}
            captureFullPage={props.captureFullPage}
          />
          <BuildTooltip
            side="bottom"
            content={
              browserUrl
                ? `Open runtime in external browser (${browserUrl}).`
                : 'A preview URL is required to open in your browser.'
            }
          >
            <span className="inline-flex">
              <Button
                size="icon"
                variant="ghost"
                className={iconButton}
                aria-label="Open in browser"
                disabled={!browserUrl}
                onClick={props.onOpenBrowser}
              >
                <ExternalLink className="size-4" />
              </Button>
            </span>
          </BuildTooltip>
          <BuildTooltip side="bottom" content={toggleLabel}>
            <Button
              size="icon"
              variant="ghost"
              className={iconButton}
              aria-label={toggleLabel}
              aria-pressed={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
            </Button>
          </BuildTooltip>
          <Button
            size="icon"
            variant="ghost"
            className={iconButton}
            title="Hide Runtime Preview section."
            data-focus-secondary="preview-layout-control"
            aria-label="Hide Runtime Preview"
            onClick={props.onHide}
          >
            <PanelBottomClose className="size-4" />
          </Button>
        </div>
      </div>
      {preview && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-card px-2 py-1.5">
          <Button
            size="icon"
            variant="ghost"
            className={iconButton}
            disabled={!live}
            title="Reload the project at its preview URL."
            aria-label="Reload preview"
            onClick={() => setRevision((value) => value + 1)}
          >
            <RotateCw className="size-4" />
          </Button>
          <div className="flex min-w-0 flex-1 items-center rounded-lg border border-input bg-muted/70">
            {info}
            <input
              aria-label="Preview URL"
              readOnly
              value={browserUrl || ''}
              placeholder="Preview URL"
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 bg-transparent pr-2 text-xs text-foreground/90 placeholder:text-muted-foreground"
            />
          </div>
          <div className="flex shrink-0 gap-0.5" role="group" aria-label="Preview width">
            {viewports.map(({ label, width: target, icon: Icon }) => (
              <Button
                key={label}
                size="icon"
                variant="ghost"
                aria-pressed={target === width}
                aria-label={`${label} preview`}
                title={target ? `${label} preview at ${target}px wide.` : 'Desktop preview fits the panel.'}
                onClick={() => setWidth(target)}
                className={cn(
                  iconButton,
                  'border border-transparent',
                  target === width && 'border-primary/50 bg-primary/15 text-primary hover:text-primary',
                )}
              >
                <Icon className="size-[17px]" />
              </Button>
            ))}
          </div>
        </div>
      )}
      <div
        ref={props.captureRef}
        className="relative mx-auto min-h-0 w-full flex-1 overflow-hidden bg-background"
        style={live && width ? { maxWidth: width } : undefined}
      >
        {preview && frameUrl ? (
          <PreviewFrame key={revision} url={frameUrl} width={width} selecting={Boolean(selectionOverlay)} />
        ) : (
          props.children
        )}
        {selectionOverlay}
      </div>
      {props.answerPreview}
    </section>
  );
}
