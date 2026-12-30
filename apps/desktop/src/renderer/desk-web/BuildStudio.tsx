import { useEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import {
  Activity,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Columns2,
  Ellipsis,
  FileCode2,
  Files,
  FlaskConical,
  GitBranch,
  ListChecks,
  LockKeyhole,
  Maximize2,
  Minimize2,
  Monitor,
  PanelLeft,
  PanelsTopLeft,
  SquareTerminal,
  Text,
  X,
} from 'lucide-react';
import { webBuildAccess } from '@shared/types/desk-web';
import { type WebCall } from './api';
import { type Chat, type View } from './web-state';
import { type BuildLayout, type Destination, type Drawer, useDimension } from './build-layout';
import { ProjectOverview, ReportPanel, type ProjectActions } from './ProjectOverview';
import type { StudioCallbacks, ToolProps } from './Tools';
import './studio.css';

export const toolIcons = {
  files: Files,
  preview: Monitor,
  git: GitBranch,
  terminal: SquareTerminal,
  checks: ListChecks,
  lab: FlaskConical,
};

export function Divider({
  axis = 'vertical',
  name,
  size,
  flip = false,
  css,
}: {
  name: string;
  axis?: 'horizontal' | 'vertical';
  size: ReturnType<typeof useDimension>;
  flip?: boolean;
  css: string;
}) {
  const vertical = axis === 'vertical';
  const direction = flip ? -1 : 1;
  return (
    <div
      role="separator"
      aria-label={name}
      aria-orientation={axis}
      aria-valuenow={size.value}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      className={'od-divider ' + css}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        el.dataset.origin = String((vertical ? e.clientX : e.clientY) - size.value * direction);
        el.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const el = e.currentTarget;
        if (el.hasPointerCapture(e.pointerId))
          size.resize(direction * ((vertical ? e.clientX : e.clientY) - Number(el.dataset.origin)));
      }}
      onKeyDown={(e) => {
        if (e.key === (vertical ? 'ArrowLeft' : 'ArrowUp')) {
          e.preventDefault();
          size.resize(size.value - 16 * direction);
        }
        if (e.key === (vertical ? 'ArrowRight' : 'ArrowDown')) {
          e.preventDefault();
          size.resize(size.value + 16 * direction);
        }
      }}
    />
  );
}

export type StudioProps = ProjectActions & {
  layout: BuildLayout;
  operator: ReturnType<typeof useDimension>;
  previewCaption?: HTMLSpanElement | null;
  project: string;
  name: string;
  call: WebCall;
  lowData: boolean;
  online: boolean;
  Tools?: ComponentType<ToolProps>;
  placeholder: ReactNode;
  close: () => void;
  stop?: () => void;
  busy: boolean;
  tasks: Chat[];
  select: (task: Chat) => void;
  ask?: StudioCallbacks['ask'];
  attachShot?: StudioCallbacks['attachShot'];
};
const drawerTabs: [Drawer, string, typeof Files][] = [
  ['terminal', 'Terminal', SquareTerminal],
  ['logs', 'Logs', Text],
  ['problems', 'Problems', AlertCircle],
  ['changes', 'Changes', Files],
  ['git', 'Git', GitBranch],
  ['checks', 'Checks', ListChecks],
  ['activity', 'Activity', Activity],
  ['lab', 'Harness Lab', FlaskConical],
];

export function BuildStudio(props: StudioProps) {
  const { layout: l, grants, go, project, data, close, access, Tools, stop, busy, online } = props;
  const options = webBuildAccess(grants);
  const mode = (view: View) => options.find((t) => t.id === view)!.mode;
  const tree = useDimension(l.layoutKey + 'tree-width', 264, 175, 490);
  const dock = useDimension(l.layoutKey + 'height', 202, 106, 800);
  const editor = useDimension(l.layoutKey + 'code-width', 412, 215, 1400);
  const operator = props.operator;
  const split = l.panel === 'split';
  const expanded = l.expanded;
  const drawer = l.drawer;
  const full = expanded === 'drawer';
  const hasExplorer = !l.tablet && !expanded && l.explorer && grants.includes('files');
  const showCode = !full && expanded !== 'preview' && (split || l.panel === 'files');
  const showPreview = !full && expanded !== 'files' && (split || l.panel === 'preview');
  const [previewHeader, setPreviewHeader] = useState<HTMLDivElement | null>(null);
  const [previewKeyboard, setPreviewKeyboard] = useState<HTMLDivElement | null>(null);
  const mobile = l.small;
  const overview = l.panel === 'overview' && (!expanded || mobile);
  const inspect = data.inspect;
  const lastRefresh = useRef(data.revision);
  useEffect(() => {
    // Overview uses only the bounded read-only project operations. Do not
    // start native Git, launch a preview, execute checks or spend tokens.
    const manual = data.revision !== lastRefresh.current;
    lastRefresh.current = data.revision;
    if (online && overview && !(mobile && drawer)) return inspect(true, !props.lowData || manual);
  }, [online, inspect, overview, mobile, mobile && !!drawer, props.lowData, data.revision]);
  const panel = (view: View, options: StudioCallbacks = {}, key = view as string) =>
    Tools ? (
      <Tools
        key={key}
        view={view}
        call={props.call}
        grants={grants}
        project={project}
        lowData={props.lowData}
        observe={data.observe}
        studio={!l.tablet}
        ask={props.ask}
        attachShot={props.attachShot}
        onOpenFile={(path) => {
          data.opened(path);
          l.opened();
        }}
        onExplorer={l.showExplorer}
        hideExplorer={!hasExplorer}
        activeFile={l.requested}
        changedFiles={data.files}
        onEdited={data.edited}
        onRuntime={data.onRuntime}
        {...options}
      />
    ) : (
      <div key={key} className={'od-studio-placeholder od-wait-' + view}>
        {props.placeholder}
      </div>
    );
  const secondary =
    drawer &&
    (drawer === 'activity' || drawer === 'changes' || drawer === 'problems' ? (
      <ReportPanel {...props} mode={drawer} />
    ) : drawer === 'logs' ? (
      mode('preview') === 'full' ? (
        panel('preview', { logsOnly: true }, 'logs')
      ) : (
        <div className="od-report">
          <p>
            Runtime logs require a trusted device with permission to execute project scripts and view previews. Use
            Checks for the available project results.
          </p>
          <button className="od-quiet" onClick={access}>
            Review access
          </button>
        </div>
      )
    ) : (
      panel(drawer)
    ));
  const stopControl = stop && (
    <button className="od-btn danger od-stop-tool" disabled={busy || !online} onClick={stop}>
      Stop
    </button>
  );
  const closeControl = (
    <button className="od-icon" aria-label="Close tools" onClick={close}>
      <X />
    </button>
  );
  if (mobile)
    return (
      <section className="od-dev od-small-tools">
        <div className="od-tools-bar">
          <button className="od-icon od-all-tools" aria-label="All Build tools" onClick={access}>
            <Ellipsis />
          </button>
          <div className="od-tabs" aria-label="Development tools">
            {l.landscape && mode('preview') !== 'locked' && mode('files') !== 'locked' && (
              <button
                className="od-tab"
                aria-pressed={split && !drawer}
                onClick={() => go(split && !drawer ? 'files' : 'split')}
              >
                <Columns2 />
                Split
              </button>
            )}
            {options.map(({ id, label, mode }) => {
              const Icon = mode === 'locked' ? LockKeyhole : toolIcons[id];
              const title = id === 'terminal' && mode === 'project' ? 'Console' : label;
              return (
                <button
                  key={id}
                  className="od-tab"
                  aria-label={mode === 'locked' ? title + ' · Locked, view permissions' : title}
                  aria-pressed={l.target === id}
                  onClick={() => go(id)}
                >
                  <Icon />
                  {title}
                </button>
              );
            })}
          </div>
          {stopControl}
          {closeControl}
        </div>
        <div
          className={'od-toolviews od-mobile-tool' + (split && !drawer && l.landscape ? ' od-landscape-split' : '')}
        >
          {drawer ? (
            secondary
          ) : overview ? (
            <ProjectOverview {...props} />
          ) : (
            <>
              {split && l.landscape && <div className="od-tools od-pv-host" ref={setPreviewHeader} />}
              {l.panel !== 'preview' && panel('files')}
              {(l.panel === 'preview' || (split && l.landscape)) &&
                panel('preview', {
                  previewSlots: split && l.landscape
                    ? { header: previewHeader, keyboard: null, caption: null }
                    : undefined,
                })}
            </>
          )}
        </div>
      </section>
    );
  const css = {
    '--od-tree': tree.value + 'px',
    '--od-code': editor.value + 'px',
    '--od-dock': dock.value + 'px',
  } as CSSProperties;
  const includeFiles = grants.includes('files') && (hasExplorer || showCode);
  return (
    <section
      className="od-dev od-studio"
      style={css}
      aria-label="Development tools"
      data-tree={hasExplorer}
      data-editor={showCode}
      data-preview={showPreview}
      data-expanded={expanded || ''}
      data-drawer={!!drawer}
      data-tablet={l.tablet}
    >
      <div className="od-studio-top">
        {!l.tablet && grants.includes('files') && (
          <button
            className="od-icon"
            aria-label={hasExplorer ? 'Hide file explorer' : 'Show file explorer'}
            aria-pressed={hasExplorer}
            onClick={() => l.showExplorer(!hasExplorer)}
          >
            <PanelLeft />
          </button>
        )}
        <div className="od-tabs" aria-label="Workspace views">
          {(
            [
              ['overview', 'Overview', PanelsTopLeft],
              ['files', 'Editor', FileCode2],
              ['preview', 'Preview', Monitor],
              ['split', 'Split', Columns2],
            ] as const
          ).map(([id, label, Icon]) => {
            const locked =
              ((id === 'files' || id === 'split') && mode('files') === 'locked') ||
              ((id === 'preview' || id === 'split') && mode('preview') === 'locked');
            return (
              <button
                key={id}
                className="od-tab"
                aria-label={locked ? label + ' · Locked, view permissions' : label}
                aria-pressed={l.panel === id}
                onClick={() => go(id === 'split' && split ? 'files' : id)}
              >
                {locked ? <LockKeyhole /> : <Icon />}
                {label}
              </button>
            );
          })}
        </div>
        {showPreview && <div className="od-tools od-pv-host od-preview-head" ref={setPreviewHeader} />}
        <button
          className="od-icon"
          aria-label={drawer ? 'Hide developer panel' : 'Show developer panel'}
          aria-pressed={!!drawer}
          onClick={() => (drawer ? l.closeDrawer() : go('changes'))}
        >
          {drawer ? <ChevronDown /> : <ChevronUp />}
        </button>
        {closeControl}
      </div>
      {includeFiles && panel('files', { onMaximize: () => l.expand('files'), maximized: expanded === 'files' })}
      {hasExplorer && <Divider name="Resize explorer" size={tree} css="od-tree-resizer" />}
      {overview && <ProjectOverview {...props} />}
      {showPreview &&
        panel('preview', {
          onMaximize: () => l.expand('preview'),
          maximized: expanded === 'preview',
          previewSlots: {
            header: previewHeader,
            keyboard: expanded ? null : previewKeyboard,
            caption: props.previewCaption ?? null,
          },
        })}
      {showPreview && showCode && !l.tablet && <Divider name="Resize editor" size={editor} css="od-code-resizer" />}
      <section className="od-drawer" aria-label="Developer panel">
        {drawer && !full && (
          <Divider name="Resize developer panel" size={dock} css="od-dock-resizer" axis="horizontal" flip />
        )}
        <div className="od-dock-row">
          <div className="od-tabs">
            {drawerTabs.map(([id, text, Icon]) => {
              const locked =
                id === 'logs'
                  ? mode('preview') !== 'full'
                  : options.some((t) => t.id === id && t.mode === 'locked');
              const title = id === 'terminal' && mode('terminal') === 'project' ? 'Console' : text;
              const count =
                id === 'changes'
                  ? data.files.length
                  : id === 'problems'
                    ? data.failed.length + data.problems.length
                    : 0;
              return (
                <button
                  key={id}
                  className="od-tab"
                  title={locked ? title + ' · Locked, view permissions' : title}
                  aria-label={locked ? title + ' · Locked, view permissions' : title}
                  aria-pressed={drawer === id}
                  onClick={() => (drawer === id ? l.closeDrawer() : go(id))}
                >
                  <Icon />
                  <span>{title}</span>
                  {locked && <LockKeyhole />}
                  {count > 0 && <b>{count}</b>}
                </button>
              );
            })}
          </div>
          {showPreview && !expanded && (
            <div className="od-tools od-pv-host od-preview-keyboard" ref={setPreviewKeyboard} />
          )}
          {full && stopControl}
          {drawer && (
            <>
              <button
                className="od-icon"
                aria-label={full ? 'Restore panel' : 'Maximise panel'}
                onClick={() => l.expand('drawer')}
              >
                {full ? <Minimize2 /> : <Maximize2 />}
              </button>
              <button className="od-icon" aria-label="Hide panel" onClick={l.closeDrawer}>
                <X />
              </button>
            </>
          )}
        </div>
        {drawer && <div className="od-drawer-content">{secondary}</div>}
      </section>
      {!expanded && <Divider name="Resize operator" size={operator} css="od-operator-resizer" flip />}
      {expanded && (
        <div className="od-full-actions">
          {stopControl}
          <button className="od-icon" aria-label="Restore workspace" onClick={() => l.expand()}>
            <Minimize2 />
          </button>
        </div>
      )}
    </section>
  );
}
