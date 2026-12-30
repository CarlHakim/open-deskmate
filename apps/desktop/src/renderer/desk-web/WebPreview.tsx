import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Columns2,
  Settings2,
  FileImage,
  Keyboard,
  Maximize,
  MessageSquarePlus,
  Minimize,
  Monitor,
  MonitorPlay,
  Pause,
  PencilLine,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import type { BuildWorkspaceFingerprint } from '@accomplish/shared';
import { bytes, MAX_FILE_BYTES } from './web-state';
import { ProjectPage } from './ProjectTools';
import { PreviewSurface } from './PreviewSurface';
import { usePreviewFeed, usePreviewInput } from './preview-live';
import type { Panel } from './Tools';
import './web-preview.css';

export type Preset = {
  id: string;
  name: string;
  updatedAt: string;
  commands: Record<string, string>;
  locked: string[];
  grouped: boolean;
  activeEnvProfileId?: string;
  profiles: { id: string; name: string; keys: string[] }[];
};
const failure = (e: unknown) =>
  e instanceof Error ? e.message : 'Action unavailable. Refresh to check the latest state.';
const cmdNames = ['startCommand', 'buildCommand', 'runCommand', 'testCommand', 'typecheckCommand', 'lintCommand'];
const saveFile = (name: string, url: string) => {
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
};

export function Presets({
  request,
  run,
  can,
  selected,
  pick,
}: Pick<Panel, 'request' | 'run' | 'can'> & { selected?: Preset; pick: (item?: Preset) => void }) {
  const [items, setItems] = useState<Preset[]>([]);
  const [draft, change] = useState<Record<string, string>>({});
  const [profile, setProfile] = useState('');
  const [secret, setSecret] = useState('');
  const select = (item?: Preset) => {
    pick(item);
    setProfile(item?.activeEnvProfileId || '');
    setSecret('');
    change(item ? { ...item.commands, name: item.name } : {});
  };
  const refresh = async (id?: string) => {
    const next = await request<Preset[]>('presets');
    setItems(next);
    select(next.find((i) => i.id === id));
  };
  useEffect(() => {
    void refresh().catch(() => {});
  }, [request]);
  const active = selected?.profiles.find((p) => p.id === profile);
  const fields = ['name', ...cmdNames];
  return (
    <details>
      <summary>Project commands · {selected?.name || 'Auto-detect'}</summary>
      <div className="od-tools-row">
        <select
          aria-label="Project preset"
          value={selected?.id || ''}
          onChange={(e) => select(items.find((i) => i.id === e.target.value))}
        >
          <option value="">Auto-detect</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        <button onClick={() => run(() => refresh(selected?.id))}>Reload presets</button>
        {selected && can('edit') && (
          <button
            onClick={() =>
              run(async () => {
                if (!confirm('Delete this preset from the PC, including all saved environment settings?')) return;
                await request('presetDelete', {
                  preset: selected.id,
                  updatedAt: selected.updatedAt,
                  confirm: 'presetDelete',
                });
                await refresh();
              })
            }
          >
            Delete preset
          </button>
        )}
      </div>
      {selected?.grouped && (
        <small>This preset includes grouped commands. Review or change those commands on the PC.</small>
      )}
      {can('edit') && (
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const key = (draft.variable || '').trim().toUpperCase();
              const replace = !draft.newProfile && active?.keys.includes(key) ? key : undefined;
              const warning = replace ? ' This replaces the existing value of ' + key + '.' : '';
              if (
                !confirm((selected ? 'Update this preset on the PC?' : 'Create this preset on the PC?') + warning)
              )
                return;
              const result = await request<{ id: string }>('presetSave', {
                ...draft,
                profile,
                variable: key,
                replacement: secret,
                replace,
                preset: selected?.id,
                updatedAt: selected?.updatedAt,
                confirm: 'presetSave',
              });
              setSecret('');
              await refresh(result.id);
            });
          }}
        >
          {fields.map((key) => (
            <label key={key}>
              {key.replace('Command', '')}
              <input
                aria-label={key}
                disabled={selected?.locked.includes(key)}
                placeholder={selected?.locked.includes(key) ? 'Protected on PC' : ''}
                value={draft[key] || ''}
                onChange={(e) => change({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
          <details>
            <summary>Environment · {active?.name || 'None'}</summary>
            <p>
              Saved values stay on the PC. Add or replace one variable per save. Remove values or edit system
              variables on the PC.
            </p>
            {!!selected?.profiles.length && (
              <select
                aria-label="Active environment"
                value={profile}
                onChange={(e) => {
                  setProfile(e.target.value);
                  setSecret('');
                  change({ ...draft, variable: '', newProfile: '' });
                }}
              >
                {selected.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {active && <small>Saved keys · {active.keys.join(', ') || 'None'}</small>}
            <label>
              New profile
              <input
                maxLength={80}
                value={draft.newProfile || ''}
                onChange={(e) => change({ ...draft, newProfile: e.target.value })}
              />
            </label>
            <label>
              Variable
              <input
                maxLength={128}
                value={draft.variable || ''}
                onChange={(e) => change({ ...draft, variable: e.target.value })}
              />
            </label>
            <label>
              New value
              <input
                type="password"
                autoComplete="new-password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
          </details>
          <button disabled={!draft.name}>{selected ? 'Update preset' : 'Save new preset'}</button>
        </form>
      )}
    </details>
  );
}

type Runtime = {
  status: string;
  buildStatus?: string;
  other?: boolean;
  startedAt?: string;
  healthy?: boolean;
  canClear?: boolean;
};
type Snapshot = { src: string; page: boolean };
type Point = { x: number; y: number };
type Highlight = { start: Point; end: Point; note: string };

const sizes = [
  { id: 'desktop', name: 'Desktop', width: 1280, height: 800, icon: Monitor },
  { id: 'tablet', name: 'Tablet', width: 820, height: 1024, icon: Tablet },
  { id: 'phone', name: 'Phone', width: 390, height: 844, icon: Smartphone },
] as const;
type Screen = (typeof sizes)[number]['id'];
type Comparison = { src: string; size: Screen };
type Annotations = { marks: Highlight[]; note: string };
type PreviewMemory = {
  project: string;
  size: Screen;
  zoom: number;
  before?: Comparison;
  shot?: Snapshot;
  annotation?: Annotations;
};
// Keep at most one comparison and annotated draft in this tab per permission
// session. Never carry the live view id, typed input or preset secrets forward.
const drafts = new WeakMap<string[], PreviewMemory>();
function memoryFor(grants: string[], project: string): PreviewMemory {
  const prior = drafts.get(grants);
  return prior?.project === project ? prior : { project, size: 'desktop', zoom: 0 };
}
function useCurrent<T>(value: T) {
  const current = useRef(value);
  current.current = value;
  return current;
}

// A mark can be described for a text-only request even when this device
// cannot attach a file. Include only the selected areas and user annotations.
function describeShot(
  shot: Snapshot,
  canvas: HTMLCanvasElement,
  marks: Highlight[],
  note: string,
  attached: boolean
) {
  const descriptions = marks.map(({ start, end, note }) => {
    const point = (value: Point) => Math.round(value.x) + ', ' + Math.round(value.y);
    const rect =
      Math.hypot(start.x - end.x, start.y - end.y) < 5
        ? 'spot (' + point(start) + ')'
        : 'from (' + point(start) + ') to (' + point(end) + ')';
    return '• ' + rect + (note ? ' — ' + note : '');
  });
  const dimensions = canvas.width + ' × ' + canvas.height + ' px';
  return [
    (marks.length ? 'Update the highlighted area' + (marks.length > 1 ? 's' : '') : 'Review the layout') +
      ' in this project’s ' +
      (shot.page ? 'full page' : 'visible area') +
      ' (' +
      dimensions +
      ').',
    attached ? 'Use the attached preview as a reference.' : 'Coordinates start at the top left of the preview.',
    ...descriptions,
    note.trim(),
  ]
    .filter(Boolean)
    .join('\n');
}

function ScreenshotEditor({
  shot,
  close,
  memory,
  attachShot,
  ask,
}: {
  shot: Snapshot;
  close: () => void;
  memory: PreviewMemory;
} & Pick<Panel, 'attachShot' | 'ask'>) {
  const base = useRef<HTMLImageElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [note, setNote] = useState(memory.annotation?.note || '');
  const [scroll, setScroll] = useState(shot.page);
  const [marks, setMarks] = useState<Highlight[]>(memory.annotation?.marks || []);
  useEffect(() => {
    memory.annotation = { marks, note };
  }, [memory, marks, note]);
  const [drag, setDrag] = useState<Highlight>();
  const [message, setMessage] = useState('');
  const [sharing, setSharing] = useState(false);
  const target = useCurrent(attachShot);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const canCopy = !!navigator.clipboard?.write && typeof ClipboardItem !== 'undefined';
  useEffect(() => {
    const image = base.current;
    const canvas = surface.current;
    if (!loaded || !canvas || !image) return;
    if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) {
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setMessage('This browser cannot draw on the screenshot.');
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    const font = Math.max(14, Math.min(42, Math.round(canvas.width / 55)));
    ctx.font = 'bold ' + font + 'px sans-serif';
    ctx.lineWidth = Math.max(3, font / 5);
    for (const { start, end, note } of drag ? [...marks, drag] : marks) {
      const tap = Math.hypot(start.x - end.x, start.y - end.y) < 5;
      const w = tap ? font * 3 : Math.abs(start.x - end.x);
      const h = tap ? font * 2 : Math.abs(start.y - end.y);
      const x = tap ? Math.max(0, Math.min(canvas.width - w, start.x - w / 2)) : Math.min(start.x, end.x);
      const y = tap ? Math.max(0, Math.min(canvas.height - h, start.y - h / 2)) : Math.min(start.y, end.y);
      ctx.strokeStyle = ctx.fillStyle = '#ffcc3d';
      ctx.strokeRect(x, y, w, h);
      if (note) {
        const width = Math.min(canvas.width, ctx.measureText(note).width + font);
        const left = Math.min(x, canvas.width - width);
        const top = y >= font * 1.6 ? y - font * 1.6 : Math.min(canvas.height - font * 1.6, y + h);
        ctx.fillRect(left, top, width, font * 1.6);
        ctx.fillStyle = '#171a24';
        ctx.fillText(note, left + font / 2, top + font * 1.14, width - font);
      }
    }
  }, [loaded, marks, drag]);
  const position = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const box = canvas.getBoundingClientRect();
    const bound = (ratio: number) => Math.max(0, Math.min(1, ratio));
    return {
      x: canvas.width * bound((event.clientX - box.left) / box.width),
      y: canvas.height * bound((event.clientY - box.top) / box.height),
    };
  };
  const exportPng = async (copy: boolean, attach = false) => {
    const canvas = surface.current;
    if (!canvas) return;
    try {
      const png = new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error())), 'image/png')
      );
      if (attach) {
        setSharing(true);
        const file = await png;
        if (!alive.current || !attachShot || !target.current) return;
        if (file.size > MAX_FILE_BYTES) {
          setMessage('This image is too large to attach. Try a screenshot of the visible area.');
          return;
        }
        target.current(
          new File([file], shot.page ? 'project-full-page.png' : 'project-preview.png', { type: 'image/png' }),
          describeShot(shot, canvas, marks, note, true)
        );
        setMessage('Review the screenshot and prompt in chat before sending.');
      } else if (copy) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        setMessage('Copied PNG.');
      } else {
        const url = URL.createObjectURL(await png);
        try {
          saveFile(shot.page ? 'project-full-page.png' : 'project-annotated.png', url);
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        }
      }
    } catch {
      if (alive.current)
        setMessage(
          attach
            ? 'Could not attach the image.'
            : copy
              ? 'Cannot copy in this browser. Download the PNG instead.'
              : 'Could not save this image.'
        );
    } finally {
      if (attach && alive.current) setSharing(false);
    }
  };
  return (
    <article aria-label="Screenshot editor">
      <div className="od-tools-row">
        <strong>{shot.page ? 'Full page' : 'Visible area'}</strong>
        <button disabled={!loaded || !!drag} onClick={() => void exportPng(false)}>
          Download PNG
        </button>
        {canCopy && (
          <button disabled={!loaded || !!drag} onClick={() => void exportPng(true)}>
            Copy PNG
          </button>
        )}
        {attachShot && (
          <button
            className="primary"
            disabled={!loaded || !!drag || sharing}
            onClick={() => void exportPng(false, true)}
          >
            Attach to chat
          </button>
        )}
        {ask && (
          <button
            disabled={!loaded || !!drag || !marks.length}
            onClick={() => {
              if (surface.current) ask(describeShot(shot, surface.current, marks, note, false));
            }}
          >
            Ask about selection
          </button>
        )}
        <button onClick={close}>Close editor</button>
      </div>
      <small>
        {attachShot ? 'Attach to chat uploads this image to your PC for review in a draft. ' : ''}
        {ask ? 'Ask about selection adds the coordinates and notes only. ' : ''}Closing the editor discards your
        marks.
      </small>
      <div className="od-tools-row">
        <button aria-pressed={!scroll} onClick={() => setScroll(false)}>
          Highlight
        </button>
        <button aria-pressed={scroll} onClick={() => setScroll(true)}>
          Scroll
        </button>
        <input
          aria-label="Annotation text"
          placeholder="Optional note for next highlight"
          value={note}
          maxLength={70}
          onChange={(e) => setNote(e.target.value)}
        />
        <button disabled={!marks.length} onClick={() => setMarks(marks.slice(0, -1))}>
          Undo
        </button>
        <button disabled={!marks.length} onClick={() => setMarks([])}>
          Clear marks
        </button>
      </div>
      <small>
        {marks.length >= 50
          ? 'Undo a mark to add another.'
          : scroll
            ? 'Scroll to the area you want, then select Highlight.'
            : 'Tap to mark a spot or drag a rectangle.'}
      </small>
      {message && <small role="status">{message}</small>}
      <img
        hidden
        ref={base}
        src={shot.src}
        alt=""
        onLoad={() => setLoaded(true)}
        onError={() => setMessage('Could not open this screenshot.')}
      />
      <div className="od-tools-markup">
        <canvas
          aria-label="Screenshot to annotate"
          ref={surface}
          style={{ touchAction: scroll ? 'auto' : 'none', cursor: scroll ? 'auto' : 'crosshair' }}
          onPointerDown={(e) => {
            if (scroll || !loaded || e.button !== 0 || e.isPrimary === false || marks.length >= 50) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            const start = position(e);
            setDrag({ start, end: start, note: note.trim() });
            setMessage('');
          }}
          onPointerMove={(e) => {
            if (drag && e.isPrimary !== false) setDrag({ ...drag, end: position(e) });
          }}
          onPointerCancel={() => setDrag(undefined)}
          onPointerUp={(e) => {
            if (!drag || e.isPrimary === false) return;
            setMarks([...marks, { ...drag, end: position(e) }]);
            setDrag(undefined);
            setNote('');
          }}
        />
      </div>
    </article>
  );
}

function RuntimeLogs({ panel, runtime, hide }: { panel: Panel; runtime?: Runtime; hide?: () => void }) {
  const { request, run, notify, can } = panel;
  const [lines, setLines] = useState<string[]>();
  const [logStart, setLogStart] = useState<string>();
  const [error, fail] = useState('');
  const [reload, refresh] = useState(0);
  const started = runtime?.startedAt;
  const scope = !runtime ? 'loading' : runtime.other ? 'other' : 'active';
  const permitted = can('preview', 'trusted', 'execute');
  useEffect(() => {
    if (!permitted || scope !== 'active') return;
    let closed = false;
    fail('');
    void request<string[]>('logs')
      .then((logs) => {
        if (!closed) {
          setLines(logs);
          setLogStart(started);
        }
      })
      .catch((e) => {
        if (!closed) fail(failure(e));
      });
    return () => {
      closed = true;
    };
  }, [request, reload, permitted, scope, started]);
  if (!permitted) return <p>Runtime logs require preview and Windows command access. View them on your PC.</p>;
  if (scope === 'other') return <p>Another project is running. Switch to that project to see its logs.</p>;
  return (
    <section className="od-pv-logs">
      <div className="od-tools-row">
        <strong>Runtime logs</strong>
        <button onClick={() => refresh((n) => n + 1)}>Refresh</button>
        {runtime?.canClear && can('edit') && logStart ? (
          <button
            disabled={runtime.startedAt !== logStart || !!error}
            onClick={() =>
              run(async () => {
                if (
                  !confirm(
                    'Clear all runtime logs and diagnostic entries for this agent across its projects on the PC? Terminal output is kept.'
                  )
                )
                  return;
                await request('clearLogs', { confirm: 'clearLogs', startedAt: logStart });
                setLines([]);
                notify('Runtime logs cleared.');
              })
            }
          >
            Clear agent logs
          </button>
        ) : (
          <small>Clear the agent’s runtime logs on the PC or with whole-workspace access.</small>
        )}
        {hide && <button onClick={hide}>Hide</button>}
      </div>
      {error ? (
        <div role="alert">{error}</div>
      ) : (
        <pre>
          {lines && logStart === started ? lines.join('\n') || 'No recent output.' : 'Loading runtime logs…'}
        </pre>
      )}
    </section>
  );
}

export function Preview(panel: Panel) {
  const { request, lowData, can, logsOnly, onRuntime } = panel;
  const surface = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [screenError, setScreenError] = useState('');
  useEffect(() => {
    const changed = () => setFull(!!surface.current && document.fullscreenElement === surface.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  const maximize = async () => {
    setScreenError('');
    try {
      if (document.fullscreenElement === surface.current) await document.exitFullscreen();
      else await surface.current?.requestFullscreen();
    } catch {
      setScreenError('This browser blocked full screen. You can still zoom the preview.');
    }
  };
  const [runtime, setRuntime] = useState<Runtime>();
  const [error, setError] = useState('');
  const publish = useCurrent(onRuntime);
  const allowed = can('preview') && (!logsOnly || can('trusted', 'execute'));
  // Status checks never open a view or run a command. Keep log-only
  // devices away from presets, thumbnails, environment and input controls.
  const sequence = useRef(0);
  const refresh = async () => {
    const n = ++sequence.current;
    try {
      const current = await request<Runtime>('runtime');
      if (sequence.current === n) {
        setError('');
        setRuntime(current);
        publish.current?.(current.other ? 'stopped' : current.status);
      }
    } catch (e) {
      if (sequence.current === n) {
        setError(failure(e));
        setRuntime(undefined);
        publish.current?.('unavailable');
      }
    }
  };
  useEffect(() => {
    if (!allowed) return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!document.hidden) await refresh();
      if (!ended) timer = setTimeout(poll, lowData ? 15000 : 4000);
    };
    void poll();
    return () => {
      ended = true;
      sequence.current++;
      clearTimeout(timer);
    };
  }, [request, lowData, allowed]);
  return (
    <div className="od-live-preview" data-logs={!!logsOnly} ref={surface}>
      {screenError && (
        <div role="alert">
          {screenError}
          <button onClick={() => setScreenError('')}>Dismiss</button>
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      {logsOnly ? (
        <RuntimeLogs panel={panel} runtime={runtime} />
      ) : (
        <LivePreview
          panel={
            panel.onMaximize || !document.fullscreenEnabled
              ? panel
              : {
                  ...panel,
                  onMaximize: maximize,
                  maximized: full,
                  previewSlots: full ? undefined : panel.previewSlots,
                }
          }
          runtime={runtime}
          refresh={refresh}
        />
      )}
    </div>
  );
}

// Render the same controls inline when the host is absent (phones, fullscreen
// and standalone previews). Changing a device never remounts the live feed.
function place(content: ReactElement, host?: HTMLElement | null) {
  return host ? createPortal(content, host) : content;
}

function MoreKeys({ children }: { children: ReactNode }) {
  const keys = useRef<HTMLDetailsElement>(null);
  // The native toggle event is queued. Handle Escape as soon as the menu
  // opens, before it can reach the shortcut that restores the whole preview.
  useLayoutEffect(() => {
    const current = keys.current;
    if (!current) return;
    const dismiss = (event: Event) => {
      if (current.open && !current.contains(event.target as Node)) current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !current.open) return;
      event.preventDefault();
      event.stopPropagation();
      current.open = false;
      current.querySelector('summary')?.focus();
    };
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);
  return (
    <details ref={keys}>
      <summary title="More keys" aria-label="More keys">
        <Keyboard />
        <span className="od-pv-short">More keys</span>
      </summary>
      <div className="od-tools-row">{children}</div>
    </details>
  );
}

function LivePreview({
  panel,
  runtime,
  refresh,
}: {
  panel: Panel;
  runtime?: Runtime;
  refresh: () => Promise<void>;
}) {
  const { request, run, can, notify, lowData, ask, attachShot, onMaximize, maximized } = panel;
  const [memory] = useState(() => memoryFor(panel.grants, panel.project));
  const [zoom, setZoom] = useState(memory.zoom);
  const [showLogs, show] = useState(false);
  const [settings, configure] = useState(false);
  const [preset, pick] = useState<Preset>();
  const [id, setId] = useState('');
  const [stream, setStream] = useState(false);
  const [resizing, changing] = useState<Screen>();
  const targetSize = useRef<{ id: string; next: Screen } | undefined>(undefined);
  const [size, setSize] = useState<Screen>(memory.size);
  const [image, setImage] = useState('');
  const [pictureSize, setPictureSize] = useState<Screen>();
  const [before, setBefore] = useState<Comparison | undefined>(memory.before);
  const [shot, setShot] = useState<Snapshot | undefined>(memory.shot);
  const [overlay, setOverlay] = useState(false);
  const [divide, setDivide] = useState(50);
  const compare = overlay && before?.size === size && !!image;
  const [fingerprint, setFingerprint] = useState<BuildWorkspaceFingerprint>();
  const [text, setText] = useState('');
  const [paused, pause] = useState(false);
  const [status, setStatus] = useState('');
  const input = can('input');
  const execute = can('trusted', 'execute');
  const active = !runtime?.other && (runtime?.status === 'running' || runtime?.status === 'starting');
  const dimensions = sizes.find((item) => item.id === size)!;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    Object.assign(memory, { before, shot, zoom, size });
    if (!shot) delete memory.annotation;
    drafts.set(panel.grants, memory);
  }, [panel.grants, memory, before, shot, zoom, size]);
  const resize = async (next: Screen) => {
    if (targetSize.current?.id === id) {
      targetSize.current.next = next;
      changing(next);
      return;
    }
    if (size === next) return;
    if (!id) {
      setSize(next);
      return;
    }
    const pending = { id, next };
    targetSize.current = pending;
    changing(next);
    setStatus('');
    try {
      // Collapse fast switches into the most recent choice. Keep the toolbar
      // and the previous picture mounted while Windows changes the viewport.
      while (alive.current && targetSize.current === pending) {
        const requested = pending.next;
        await request('previewResize', { id, size: requested });
        if (!alive.current || targetSize.current !== pending) return;
        setSize(requested);
        if (requested === pending.next) break;
      }
    } catch (e) {
      if (targetSize.current === pending) setStatus(failure(e));
    } finally {
      if (targetSize.current === pending) {
        targetSize.current = undefined;
        changing(undefined);
      }
    }
  };
  useEffect(() => {
    if (!id) setText('');
    changing(undefined);
    return () => {
      targetSize.current = undefined;
    };
  }, [id]);
  const wake = usePreviewFeed({
    id: shot || resizing || (paused && pictureSize === size) ? '' : id,
    project: panel.project,
    size,
    stream,
    lowData,
    request,
    receive: (data) => {
      setPictureSize(size);
      setImage(data);
    },
    failed: (error) => {
      setStatus(failure(error));
      setId('');
      setImage('');
    },
  });
  const interactive = input && !paused && !compare && !shot && !resizing && !!image && pictureSize === size;
  const interact = usePreviewInput(
    interactive ? id : '',
    request,
    ({ kind, fields }) => {
      if (kind === 'text') setText((current) => (current === fields.value ? '' : current));
      setStatus('');
      wake.current();
    },
    (e) => setStatus(failure(e))
  );
  useEffect(
    () => () => {
      if (id) void request('previewClose', { id }).catch(() => {});
    },
    [request, id]
  );
  const open = (screen: Screen) =>
    run(async () => {
      setImage('');
      setPictureSize(undefined);
      setId('');
      pause(false);
      const result = await request<{ id: string; stream?: boolean }>('previewOpen', { size: screen });
      if (!alive.current) {
        await request('previewClose', { id: result.id }).catch(() => {});
        return;
      }
      setId(result.id);
      setStream(result.stream === true);
      configure(false);
      setStatus('');
      setSize(screen);
    });
  const control = (op: string) =>
    run(async () => {
      const profile = preset?.profiles.find((p) => p.id === preset.activeEnvProfileId);
      const action = op === 'runOnce' ? 'Run once' : op[0].toUpperCase() + op.slice(1);
      const warning =
        (profile ? ' This shares the saved ' + profile.name + ' environment with the script.' : '') +
        (preset?.grouped && ['start', 'restart'].includes(op) ? ' Includes all grouped start commands.' : '');
      if (
        !confirm(
          op === 'stop'
            ? 'Stop the project runtime for all devices?'
            : action + ' on your Windows PC with your account permissions?' + warning
        )
      )
        return;
      const result = await request<{ message?: string }>(op, {
        confirm: op,
        preset: preset?.id,
        updatedAt: preset?.updatedAt,
        environment: profile?.id,
        startedAt: runtime?.startedAt,
      });
      if (op !== 'build' && op !== 'runOnce') {
        setId('');
        setImage('');
      }
      await refresh();
      if (result?.message) notify(result.message);
    });
  const attach = can('upload', 'build', 'files') ? attachShot : undefined;
  const destination = useCurrent(attach);
  const screenshot = (kind: 'download' | 'before' | 'markup' | 'page' | 'attach') =>
    run(async () => {
      if (targetSize.current) throw Error('Wait for the preview to finish resizing.');
      const { data } = await request<{ data: string }>('frame', {
        id,
        screenshot: true,
        ...(kind === 'page' ? { fullPage: true } : {}),
      });
      if (!alive.current) return;
      if (kind === 'before') {
        setBefore({ src: data, size });
        setOverlay(false);
        setDivide(50);
      } else if (kind === 'attach') {
        if (!attach || !destination.current) return;
        const prefix = 'data:image/png;base64,';
        if (!data.startsWith(prefix) || data.length - prefix.length > 4 * Math.ceil(MAX_FILE_BYTES / 3))
          throw Error('This screenshot cannot be attached. Try a smaller preview.');
        const file = new File([bytes(data.slice(prefix.length))], 'project-preview.png', { type: 'image/png' });
        if (!file.size || file.size > MAX_FILE_BYTES) throw Error('Choose a smaller preview.');
        destination.current(
          file,
          'Review this project’s ' +
            dimensions.name.toLowerCase() +
            ' layout in the attached preview (' +
            dimensions.width +
            ' × ' +
            dimensions.height +
            ').'
        );
      } else if (kind === 'download') saveFile('project-preview.png', data);
      else setShot({ src: data, page: kind === 'page' });
    });
  const identify = () => run(async () => setFingerprint(await request<BuildWorkspaceFingerprint>('fingerprint')));
  if (shot)
    return (
      <ScreenshotEditor
        shot={shot}
        close={() => setShot(undefined)}
        memory={memory}
        attachShot={attach}
        ask={can('build', 'files') ? ask : undefined}
      />
    );
  const label = runtime?.other ? 'Another project is running' : runtime?.status || 'Checking runtime…';
  const picture: CSSProperties = {
    '--pv-ratio': dimensions.width / dimensions.height,
    '--pv-width': zoom ? (dimensions.width * zoom) / 100 + 'px' : undefined,
  } as CSSProperties;
  const hint = compare
    ? 'Move the divider to compare. Switch to side by side to interact'
    : input && !paused
      ? zoom
        ? 'Tap to interact. Fit to scroll'
        : 'Tap or scroll'
      : 'View only';
  const caption = hint + ' · ' + (paused ? 'Paused' : lowData ? 'Low data' : 'Live') +
    ' · ' + dimensions.width + ' × ' + dimensions.height;
  return (
    <>
      {place(
        <div className="od-pv-toolbar" data-open={!!id} role="group" aria-label="Preview controls">
          <div className="od-pv-main">
            <div className="od-pv-state" title={label}>
              <span className="od-pv-led" data-active={active && !paused} />
              <strong>{label}</strong>
            </div>
            <div className="od-pv-devices" role="group" aria-label="Preview device" aria-busy={!!resizing}>
              {sizes.map(({ id: screen, name, width, height, icon: Icon }) => (
                <button
                  type="button"
                  key={screen}
                  title={name + ' · ' + width + ' × ' + height}
                  aria-pressed={screen === (resizing ?? size)}
                  aria-label={name + ' preview'}
                  onClick={() => resize(screen)}
                >
                  <Icon />
                </button>
              ))}
            </div>
            <select
              aria-label="Preview zoom"
              title="Zoom"
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
            >
              <option value="0">Fit</option>
              {[50, 75, 100, 125, 150, 200, 300].map((value) => (
                <option key={value} value={value}>
                  {value}%
                </option>
              ))}
            </select>
            <button
              type="button"
              title={id ? 'Reload' : 'Refresh status'}
              aria-label={id ? 'Reload' : 'Refresh preview status'}
              onClick={() => (id ? open(size) : void refresh())}
            >
              <RefreshCw />
            </button>
            {id && (
              <button aria-label="Screenshot" title="Download screenshot" onClick={() => screenshot('download')}>
                <Camera />
              </button>
            )}
            {onMaximize && (
              <button
                type="button"
                aria-label={maximized ? 'Restore preview' : 'Expand preview'}
                title={maximized ? 'Restore preview' : 'Expand preview'}
                onClick={onMaximize}
              >
                {maximized ? <Minimize /> : <Maximize />}
              </button>
            )}
          </div>
          {id && (
            <div className="od-pv-actions">
              <button title={paused ? 'Resume' : 'Pause'} onClick={() => pause(!paused)}>
                {paused ? <Play /> : <Pause />}
                <span className="od-pv-short">{paused ? 'Resume' : 'Pause'}</span>
              </button>
              <button title="Mark a region" aria-label="Annotate" onClick={() => screenshot('markup')}>
                <PencilLine />
                <span className="od-pv-annotate">Annotate</span>
              </button>
              {attach && (
                <button
                  title="Attach screenshot to the chat draft"
                  aria-label="Attach screenshot to chat"
                  onClick={() => screenshot('attach')}
                >
                  <MessageSquarePlus />
                  <span className="od-pv-short">Add to chat</span>
                </button>
              )}
              <button title="Capture full page" onClick={() => screenshot('page')}>
                <FileImage />
                <span className="od-pv-short">Full page</span>
              </button>
              <button
                title={before ? 'Clear comparison' : 'Keep before'}
                onClick={() => (before ? setBefore(undefined) : screenshot('before'))}
              >
                <Columns2 />
                <span className="od-pv-short">{before ? 'Clear comparison' : 'Keep before'}</span>
              </button>
              {before?.size === size && (
                <button
                  title={overlay ? 'Side by side' : 'Compare slider'}
                  aria-pressed={overlay}
                  onClick={() => setOverlay(!overlay)}
                >
                  {overlay ? <Columns2 /> : <SlidersHorizontal />}
                  <span className="od-pv-short">{overlay ? 'Side by side' : 'Compare slider'}</span>
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            className="od-pv-options"
            title="Preview options"
            aria-label="Preview options"
            aria-expanded={settings}
            onClick={() => configure(!settings)}
          >
            <Settings2 />
            <span>Options</span>
          </button>
          {id && (
            <button
              className="od-pv-close"
              title="Close view"
              aria-label="Close view"
              onClick={() => {
                setId('');
                setImage('');
                setBefore(undefined);
                setOverlay(false);
              }}
            >
              <X />
            </button>
          )}
        </div>,
        panel.previewSlots?.header
      )}
      {status && <small role="alert">{status}</small>}
      <div className="od-pv-settings" hidden={!settings}>
        <div className="od-tools-row">
          <span>Viewport · {label}</span>
          <select
            aria-label="Screen size"
            value={resizing ?? size}
            onChange={(e) => resize(e.target.value as Screen)}
          >
            {sizes.map(({ id, name, width, height }) => (
              <option key={id} value={id}>
                {name} · {width} × {height}
              </option>
            ))}
          </select>
          {runtime?.buildStatus && runtime.buildStatus !== 'unknown' && <small>Build {runtime.buildStatus}</small>}
        </div>
        {execute && (
          <div className="od-tools-row">
            {id && (
              <button disabled={active || runtime?.other} onClick={() => control('start')}>
                Start
              </button>
            )}
            <button disabled={!active} onClick={() => control('stop')}>
              Stop
            </button>
            <button disabled={!active} onClick={() => control('restart')}>
              Restart
            </button>
            <button disabled={runtime?.other} onClick={() => control('build')}>
              Build
            </button>
            <button disabled={runtime?.other} onClick={() => control('runOnce')}>
              Run once
            </button>
            <button disabled={runtime?.other} onClick={() => show(true)}>
              Logs
            </button>
            {can('files') && <button onClick={identify}>Fingerprint</button>}
          </div>
        )}
        {execute ? (
          <Presets request={request} run={run} can={can} selected={preset} pick={pick} />
        ) : (
          <small>Starting or restarting the runtime and reading its logs requires Windows command access.</small>
        )}
      </div>
      {fingerprint && (
        <details open>
          <summary>Build fingerprint · {new Date(fingerprint.generatedAt).toLocaleTimeString()}</summary>
          <p>
            Package · {fingerprint.packageName || 'Unavailable'} {fingerprint.packageVersion}
          </p>
          <p>
            Git ·{' '}
            {fingerprint.git.available
              ? [
                  fingerprint.git.branch,
                  fingerprint.git.shortCommit,
                  fingerprint.git.dirty ? 'Uncommitted changes' : 'Clean',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'No standalone repository'}
          </p>
          {fingerprint.next.isNextProject && (
            <p>
              Next.js ·{' '}
              {fingerprint.next.buildId || (fingerprint.next.buildDirExists ? 'No build ID' : 'No build yet')}
            </p>
          )}
          <button onClick={identify}>Refresh fingerprint</button>
          <button onClick={() => setFingerprint(undefined)}>Hide</button>
        </details>
      )}
      {showLogs && execute && <RuntimeLogs panel={panel} runtime={runtime} hide={() => show(false)} />}
      {!id && (
        <div className="od-pv-idle">
          <section>
            <MonitorPlay aria-hidden="true" />
            <h3>
              {runtime?.other
                ? 'Another project is running'
                : active
                  ? 'Live preview available'
                  : runtime
                    ? 'Preview is stopped'
                    : 'Connecting to the PC'}
            </h3>
            <p>
              {runtime?.other
                ? 'Switch to the running project or stop it on the PC before opening this preview.'
                : active
                  ? 'Open the isolated view at ' + dimensions.width + ' × ' + dimensions.height + ' pixels.'
                  : execute
                    ? 'Start the project on Windows, then open its preview here.'
                    : 'Start this project’s preview on the PC to monitor it here.'}
            </p>
            <div className="od-tools-row">
              {execute && (
                <button
                  className="primary"
                  disabled={!runtime || active || runtime?.other}
                  onClick={() => control('start')}
                >
                  <Play />
                  Start
                </button>
              )}
              <button className="primary" disabled={!active} onClick={() => open(size)}>
                Open live preview
              </button>
            </div>
            {before && <small>A before image is available for the {before.size} preview.</small>}
            {execute && (
              <button onClick={() => configure(!settings)} aria-expanded={settings}>
                {settings ? 'Hide runtime controls' : 'Runtime controls'}
              </button>
            )}
          </section>
          {can('files') && (
            <OfflinePreview
              request={request}
              run={run}
              width={dimensions.width}
              height={dimensions.height}
              zoom={zoom}
            />
          )}
        </div>
      )}
      {id && (
        <>
          {before && before.size !== size && <small>Switch to {before.size} to compare matching screens.</small>}
          <div className="od-pv-stage" data-pair={!!before && !compare} style={picture}>
            <div className="od-pv-panes">
              {!image && <small>Loading preview…</small>}
              {compare && before && (
                <figure>
                  <div className="od-tools-wipe">
                    <img src={image} alt="Current project" />
                    <img
                      src={before.src}
                      alt="Project before changes"
                      style={{ clipPath: 'inset(0 ' + (100 - divide) + '% 0 0)' }}
                    />
                    <i style={{ left: divide + '%' }} />
                  </div>
                </figure>
              )}
              {before && !compare && (
                <figure>
                  <figcaption>Before · {before.size}</figcaption>
                  <img src={before.src} alt="Project before changes" />
                </figure>
              )}
              {image && !compare && (
                <figure>
                  {before && <figcaption>Now</figcaption>}
                  <PreviewSurface
                    src={image}
                    enabled={interactive}
                    width={dimensions.width}
                    height={dimensions.height}
                    interact={interact}
                    zoomed={!!zoom}
                  />
                </figure>
              )}
            </div>
          </div>
          {compare && (
            <div className="od-pv-divider">
              <span>Before</span>
              <input
                type="range"
                min="0"
                max="100"
                aria-label="Before and after divider"
                value={divide}
                onChange={(e) => setDivide(Number(e.target.value))}
              />
              <span>Now</span>
            </div>
          )}
          {place(
            <small className="od-pv-caption" title={caption}>{caption}</small>,
            panel.previewSlots?.caption
          )}
        </>
      )}
      {input && id && !paused && !compare && place(
        <form
          className="od-tools-row od-pv-input"
          onSubmit={(e) => {
            e.preventDefault();
            if (interactive && text) interact('text', { value: text });
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type in selected field"
            aria-label="Text for project"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={2048}
          />
          <button disabled={!interactive || !text}>Type</button>
          {[-360, 360].map((delta) => (
            <button
              key={delta}
              disabled={!interactive}
              type="button"
              aria-label={delta < 0 ? 'Scroll up' : 'Scroll down'}
              title={delta < 0 ? 'Scroll up' : 'Scroll down'}
              onClick={() => interact('scroll', { x: 0.5, y: 0.5, delta })}
            >
              {delta < 0 ? <ArrowUp /> : <ArrowDown />}
            </button>
          ))}
          <MoreKeys>
            <button disabled={!interactive} type="button" onClick={() => interact('key', { value: 'Tab', reverse: true })}>
              Shift+Tab
            </button>
            {[
              'Tab',
              'Backspace',
              'Enter',
              'Escape',
              'ArrowLeft',
              'ArrowRight',
              'ArrowUp',
              'ArrowDown',
              'Delete',
              'Home',
              'End',
            ].map((value) => (
              <button key={value} disabled={!interactive} type="button" onClick={() => interact('key', { value })}>
                {value.replace('Arrow', 'Arrow ')}
              </button>
            ))}
          </MoreKeys>
        </form>,
        panel.previewSlots?.keyboard
      )}
    </>
  );
}

// Offline files keep ProjectPage's script-free, sandboxed rendering.
// Scale the iframe element, without trying to access its isolated document.
function OfflinePreview({
  request,
  run,
  width,
  height,
  zoom,
}: Pick<Panel, 'request' | 'run'> & {
  width: number;
  height: number;
  zoom: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setAvailable(Math.max(0, node.clientWidth - 26));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const scale = zoom ? zoom / 100 : available ? Math.min(1, available / width) : 1;
  return (
    <div
      ref={box}
      className="od-pv-offline"
      style={
        {
          '--pv-static-width': width + 'px',
          '--pv-static-height': height + 'px',
          '--pv-static-scale': scale,
        } as CSSProperties
      }
    >
      <ProjectPage request={request} run={run} />
    </div>
  );
}
