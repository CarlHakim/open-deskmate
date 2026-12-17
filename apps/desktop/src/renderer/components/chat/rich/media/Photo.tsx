import { useRef, useState, type PointerEvent } from 'react';
import { useRichAnswer } from '../context';
import { button } from './DocumentViewer';
import type { MediaSource } from './sources';

type Point = { x: number; y: number };
type Selection = { from: Point; to: Point };

function point(event: PointerEvent<HTMLDivElement>): Point {
  const box = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
    y: Math.max(0, Math.min(1, (event.clientY - box.top) / box.height)),
  };
}

function rectangle({ from, to }: Selection) {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(from.x - to.x),
    h: Math.abs(from.y - to.y),
  };
}

export function Photo({ url, item, comparison }: { url: string; item: MediaSource; comparison?: string }) {
  const { draft, build, save, incognito } = useRichAnswer();
  const image = useRef<HTMLImageElement>(null);
  const [dimensions, setDimensions] = useState('');
  const [zoom, setZoom] = useState(1);
  const [region, setRegion] = useState<Selection>();
  const [drawing, setDrawing] = useState(false);
  const [caption, setCaption] = useState('');
  const [notice, setNotice] = useState('');
  const [divider, setDivider] = useState(50);
  const [view, setView] = useState('Slider');
  const box = region && rectangle(region);
  const ref = item.kind === 'embedded' ? item.label : item.url;
  const detail =
    ref +
    (box
      ? '\nSelected area (left, top, width, height) ' +
        [box.x, box.y, box.w, box.h].map((v) => Math.round(v * 100) + '%').join(', ')
      : '') +
    (caption.trim() ? '\n' + caption.trim() : '');

  async function exportImage(copy: boolean) {
    const source = image.current;
    if (!source?.complete || !source.naturalWidth) return;
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 4096 / Math.max(source.naturalWidth, source.naturalHeight));
      canvas.width = Math.max(1, source.naturalWidth * scale);
      canvas.height = Math.max(1, source.naturalHeight * scale);
      const context = canvas.getContext('2d')!;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      if (box) {
        context.strokeStyle = '#00a999';
        context.lineWidth = Math.max(2, canvas.width / 300);
        context.strokeRect(
          box.x * canvas.width,
          box.y * canvas.height,
          box.w * canvas.width,
          box.h * canvas.height
        );
      }
      if (caption.trim()) {
        const size = Math.max(12, Math.round(canvas.width / 44));
        context.fillStyle = '#111e';
        context.fillRect(0, canvas.height - 2 * size, canvas.width, 2 * size);
        context.fillStyle = 'white';
        context.font = size + 'px sans-serif';
        context.fillText(caption, size / 2, canvas.height - size / 2, canvas.width - size);
      }
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject()))
      );
      if (copy) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setNotice('Image copied.');
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'image-preview.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    } catch {
      setNotice('This image cannot be exported here. Use a saved local copy.');
    }
  }

  if (comparison)
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1">
          {['Slider', 'Side by side', 'Before', 'After', 'Changes'].map((mode) => (
            <button
              key={mode}
              type="button"
              className={button}
              aria-pressed={view === mode}
              onClick={() => setView(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
        <div className={view === 'Side by side' ? 'grid grid-cols-2 gap-1' : 'relative isolate'}>
          {view !== 'After' && (
            <img className="block h-auto w-full" src={url} alt="Before" referrerPolicy="no-referrer" />
          )}
          {view !== 'Before' && (
            <img
              alt="After"
              referrerPolicy="no-referrer"
              className={
                view === 'Side by side' || view === 'After'
                  ? 'block h-auto w-full'
                  : 'absolute inset-0 h-full w-full object-contain'
              }
              style={
                view === 'Slider'
                  ? { clipPath: 'inset(0 0 0 ' + divider + '%)' }
                  : view === 'Changes'
                    ? { mixBlendMode: 'difference' }
                    : undefined
              }
              src={comparison}
            />
          )}
          {view === 'Slider' && (
            <span className="absolute inset-y-0 w-0.5 bg-teal-400" style={{ left: divider + '%' }} />
          )}
        </div>
        {view === 'Slider' && (
          <label className="flex items-center gap-2 text-xs">
            Before
            <input
              type="range"
              min="0"
              max="100"
              aria-label="Comparison divider"
              value={divider}
              onChange={(event) => setDivider(Number(event.target.value))}
              className="min-w-0 flex-1 accent-teal-500"
            />
            After
          </label>
        )}
        {view === 'Changes' && (
          <span className="text-xs">Black pixels match. Compare equal-size images for best results.</span>
        )}
      </div>
    );

  return (
    <div className="space-y-2">
      <div className="ra-media-view max-h-[55vh] overflow-auto">
        <div
          className="relative select-none"
          style={{
            width: zoom * 100 + '%',
            cursor: drawing ? 'crosshair' : 'default',
            touchAction: drawing ? 'none' : 'auto',
          }}
          onPointerDown={(e) => {
            if (!drawing) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setRegion({ from: point(e), to: point(e) });
          }}
          onPointerMove={(e) => {
            if (drawing && e.currentTarget.hasPointerCapture(e.pointerId)) {
              const to = point(e);
              setRegion((old) => old && { from: old.from, to });
            }
          }}
          onPointerUp={() => setDrawing(false)}
        >
          <img
            ref={image}
            alt={item.label}
            className="block h-auto w-full"
            src={url}
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={(e) =>
              setDimensions(e.currentTarget.naturalWidth + ' × ' + e.currentTarget.naturalHeight)
            }
            onError={() => setNotice('Could not display this image.')}
          />
          {box && (
            <div
              className="pointer-events-none absolute border-2 border-teal-400"
              style={{
                left: box.x * 100 + '%',
                top: box.y * 100 + '%',
                width: box.w * 100 + '%',
                height: box.h * 100 + '%',
              }}
            />
          )}
        </div>
      </div>
      {dimensions && (
        <>
          <div className="flex flex-wrap items-center gap-1 text-xs">
            <span className="mr-auto text-muted-foreground">
              {dimensions} · {item.ext.toUpperCase()}
            </span>
            <button
              type="button"
              className={button}
              disabled={zoom <= 1}
              aria-label="Zoom out"
              onClick={() => setZoom(zoom - 0.5)}
            >
              −
            </button>
            <button type="button" className={button} onClick={() => setZoom(1)}>
              {zoom * 100}%
            </button>
            <button
              type="button"
              className={button}
              disabled={zoom >= 4}
              aria-label="Zoom in"
              onClick={() => setZoom(zoom + 0.5)}
            >
              +
            </button>
            <button
              type="button"
              className={button}
              aria-pressed={drawing}
              onClick={() => setDrawing(!drawing)}
            >
              Mark area
            </button>
            {box && (
              <button type="button" className={button} onClick={() => setRegion(undefined)}>
                Clear
              </button>
            )}
          </div>
          {(drawing || box) && (
            <input
              className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
              maxLength={150}
              placeholder={drawing ? 'Drag to mark an area' : 'Add a note or describe the edit'}
              value={caption}
              aria-label="Image annotation"
              onChange={(event) => setCaption(event.target.value)}
            />
          )}
          <div className="flex flex-wrap gap-1">
            <button className={button} type="button" onClick={() => void exportImage(false)}>
              Save PNG
            </button>
            <button className={button} type="button" onClick={() => void exportImage(true)}>
              Copy image
            </button>
            {draft && (
              <button type="button" className={button} onClick={() => draft('Edit this image — ' + detail)}>
                Request edit
              </button>
            )}
            {build && !incognito && (
              <button
                type="button"
                className={button}
                onClick={() => build('Use this image as a design reference — ' + detail)}
              >
                Use in Build
              </button>
            )}
            {save && !incognito && (
              <button type="button" className={button} onClick={() => save(detail)}>
                Save reference
              </button>
            )}
          </div>
        </>
      )}
      {notice && (
        <span role="status" className="text-xs">
          {notice}
        </span>
      )}
    </div>
  );
}
