import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { cleanMarkup, invalid } from './preview/markup';
import { adaptDiagram } from './preview/diagram';
import { readVisual } from './data/model';
import { downloadText, useRichAnswer } from './context';

const ReactPreview = lazy(() => import('./preview/ReactPreview'));
const DataVisual = lazy(() => import('./DataVisuals').then((module) => ({ default: module.DataVisual })));
const button =
  'inline-flex h-7 items-center rounded-md border border-border px-2 text-xs hover:bg-accent disabled:opacity-40';
const blocked =
  'This diagram could not be rendered. Use a smaller flowchart, class, state, sequence, ER or XY diagram.';

function Diagram({ source }: { source: string }) {
  const adapted = useMemo(() => {
    try {
      return adaptDiagram(source);
    } catch {
      return null;
    }
  }, [source]);
  if (!adapted || (adapted.kind === 'data' && !readVisual(adapted.data))) {
    return (
      <p className="p-3 text-xs" role="status">
        Check the diagram format, dates and values in the source.
      </p>
    );
  }
  if (adapted.kind === 'data')
    return (
      <Suspense fallback={<p role="status">Reading chart…</p>}>
        <DataVisual data={adapted.data} />
      </Suspense>
    );
  if (adapted.kind === 'timeline')
    return (
      <div className="ra-fill not-prose max-h-[50vh] overflow-auto p-3 text-sm">
        <h4 className="mb-2 font-semibold">{adapted.title}</h4>
        <ol className="ml-1 border-l border-primary/40">
          {adapted.periods.map(({ period, events }, index) => (
            <li key={index} className="relative pb-3 pl-4">
              <span className="absolute -left-1 top-1.5 h-2 w-2 rounded-full bg-primary" />
              <strong>{period}</strong>
              {events.map((event, i) => (
                <p key={i} className="break-words text-muted-foreground">
                  {event}
                </p>
              ))}
            </li>
          ))}
        </ol>
      </div>
    );
  return <LayoutDiagram source={adapted.source} />;
}

// A long answer may have many diagrams. Bound parallel layout work, and avoid
// launching a fresh worker for every token of a still-streaming diagram.
const queued = new Set<() => void>();
let rendering = 0;
function runNext() {
  if (rendering < 2) queued.values().next().value?.();
}

function LayoutDiagram({ source }: { source: string }) {
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (source.length > 12000) {
      setError(invalid);
      return;
    }
    let worker: Worker | undefined;
    let timer = window.setTimeout(() => {
      queued.add(start);
      runNext();
    }, 180);
    function stop() {
      window.clearTimeout(timer);
      queued.delete(start);
      if (worker) {
        worker.terminate();
        worker = undefined;
        rendering--;
        runNext();
      }
    }
    function fail() {
      stop();
      setError(blocked);
    }
    function start() {
      queued.delete(start);
      try {
        worker = new Worker(new URL('./preview/diagram.worker.ts', import.meta.url), { type: 'module' });
        rendering++;
        timer = window.setTimeout(fail, 8000);
        worker.onmessage = ({ data }) => {
          stop();
          if (typeof data === 'string') setSvg(data);
          else setError(blocked);
        };
        worker.onerror = fail;
        worker.postMessage({ source, dark: document.documentElement.classList.contains('dark') });
      } catch {
        fail();
      }
    }
    return stop;
  }, [source]);
  if (svg) return <Markup source={svg} vector diagram />;
  return (
    <p className="p-3 text-xs" role="status">
      {error || 'Drawing diagram…'}
    </p>
  );
}

function Vector({ svg, diagram }: { svg: string; diagram: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState(false);
  const { display, draft } = useRichAnswer();
  const compact = display === 'compact';
  const src = useMemo(() => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), [svg]);
  const labels = useMemo(() => {
    if (!diagram) return [];
    // Only the already sanitized image is parsed, and only its text is exposed.
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const words = Array.from(doc.querySelectorAll('text'), (el) => el.textContent?.trim() || '');
    return [...new Set(words.filter(Boolean))].slice(0, 100);
  }, [svg, diagram]);

  function png() {
    const img = image.current;
    if (!img?.naturalWidth || !img.naturalHeight) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(2, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const link = document.createElement('a');
    link.download = 'illustration.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  if (error)
    return (
      <p className="p-3 text-xs" role="alert">
        This image cannot be displayed. Check the source.
      </p>
    );
  return (
    <div className="ra-pane not-prose">
      <div
        ref={frame}
        tabIndex={0}
        role="region"
        aria-label="Image preview"
        className={`ra-fill ra-vector ${compact ? 'max-h-[32vh]' : 'max-h-[60vh]'} cursor-grab overflow-auto overscroll-contain bg-white active:cursor-grabbing`}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.pointerType !== 'mouse') return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            x: event.clientX + event.currentTarget.scrollLeft,
            y: event.clientY + event.currentTarget.scrollTop,
          };
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          event.currentTarget.scrollLeft = drag.current.x - event.clientX;
          event.currentTarget.scrollTop = drag.current.y - event.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <img
          ref={image}
          alt={diagram ? 'Mermaid diagram' : 'SVG illustration'}
          src={src}
          draggable={false}
          onError={() => setError(true)}
          className="mx-auto block max-w-none select-none object-contain"
          style={{ width: zoom * 100 + '%', maxHeight: zoom * (compact ? 32 : 60) + 'vh', '--ra-zoom': zoom } as React.CSSProperties}
        />
      </div>
      <div className="flex flex-wrap items-center gap-1 p-1.5 text-xs">
        <button
          type="button"
          className={button}
          aria-label="Zoom out"
          disabled={zoom <= 0.5}
          onClick={() => setZoom(zoom - 0.25)}
        >
          <Minus size={13} />
        </button>
        <span className="w-10 text-center tabular-nums">{zoom * 100}%</span>
        <button
          type="button"
          className={button}
          aria-label="Zoom in"
          disabled={zoom >= 5}
          onClick={() => setZoom(zoom + 0.25)}
        >
          <Plus size={13} />
        </button>
        <button type="button" className={button} aria-label="Fit image" onClick={() => setZoom(1)}>
          <Maximize size={13} />
        </button>
        <button
          type="button"
          className={button + ' ml-auto'}
          onClick={() => downloadText(svg, 'illustration.svg', 'image/svg+xml')}
        >
          SVG
        </button>
        <button type="button" className={button} onClick={png}>
          PNG
        </button>
      </div>
      {labels.length > 0 && (
        <details className="p-2 text-xs">
          <summary className="cursor-pointer">
            {draft ? 'Ask about a diagram label' : 'Diagram labels'}
          </summary>
          <div className="mt-1 flex flex-wrap gap-1">
            {labels.map((label) =>
              draft ? (
                <button
                  type="button"
                  key={label}
                  className={button + ' h-auto break-all py-1 text-left'}
                  onClick={() =>
                    draft(
                      'Explain this label in the diagram above and how it relates to the other parts. ' +
                        JSON.stringify(label)
                    )
                  }
                >
                  {label}
                </button>
              ) : (
                <span key={label}>{label}</span>
              )
            )}
          </div>
        </details>
      )}
    </div>
  );
}

function Markup({
  source,
  vector = false,
  diagram = false,
}: {
  source: string;
  vector?: boolean;
  diagram?: boolean;
}) {
  const { display } = useRichAnswer();
  const result = useMemo(() => {
    try {
      return { content: cleanMarkup(source, vector) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Preview unavailable.' };
    }
  }, [source, vector]);
  if (!result.content)
    return (
      <p role="status" className="p-3 text-xs">
        {result.error}
      </p>
    );
  if (vector) return <Vector svg={result.content} diagram={diagram} />;
  return (
    <div className="ra-pane not-prose">
      <iframe
        title="Offline HTML preview"
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={result.content}
        className="ra-fill block w-full border-0 bg-white"
        style={{
          height:
            display === 'compact'
              ? 'clamp(150px, 21vh, 230px)'
              : display === 'rich' || source.length > 1200
                ? '48vh'
                : 'clamp(180px, 26vh, 280px)',
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-1 p-2 text-xs text-muted-foreground">
        <span>Offline preview · Scripts and links disabled</span>
        <button
          type="button"
          className="underline"
          onClick={() => downloadText(result.content!, 'preview.html', 'text/html')}
        >
          Save preview
        </button>
      </div>
    </div>
  );
}

export function VisualPreview({ language, source }: { language: string; source: string }) {
  switch (language.toLowerCase()) {
    case 'html':
    case 'htm':
      return <Markup source={source} />;
    case 'svg':
      return <Markup key={source} source={source} vector />;
    case 'mermaid':
      return <Diagram key={source} source={source} />;
    case 'jsx':
    case 'react':
    case 'tsx':
      return (
        <Suspense fallback={<p role="status">Reading component…</p>}>
          <ReactPreview key={source} source={source} />
        </Suspense>
      );
    default:
      return null;
  }
}
