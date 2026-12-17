import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Grid } from '../data/Grid';
import { delimited, officePreview } from './documents';

const VisualPreview = lazy(() => import('../VisualPreview').then((m) => ({ default: m.VisualPreview })));

export const button =
  'inline-flex min-h-7 items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-40 aria-pressed:bg-primary/15';

function Pager({ index, total, set }: { index: number; total: number; set: (page: number) => void }) {
  if (total < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <button className={button} type="button" disabled={!index} onClick={() => set(index - 1)}>
        Previous
      </button>
      <span aria-live="polite">
        {index + 1} of {total}
      </span>
      <button className={button} type="button" disabled={index >= total - 1} onClick={() => set(index + 1)}>
        Next
      </button>
    </div>
  );
}

function PDF({ bytes }: { bytes: Uint8Array }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    void Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
      .then(([engine, script]) => {
        if (cancelled) return;
        engine.GlobalWorkerOptions.workerSrc = script.default;
        const task = engine.getDocument({
          data: bytes.slice(),
          isEvalSupported: false,
          disableAutoFetch: true,
          disableFontFace: true,
          useSystemFonts: false,
          useWasm: false,
          maxImageSize: 16_000_000,
          enableXfa: false,
        });
        destroy = () => {
          void task.destroy();
        };
        return task.promise.then((doc) => {
          if (!cancelled) setPdf(doc);
        });
      })
      .catch(() => {
        if (!cancelled) setError('Cannot read this PDF. It may be encrypted or damaged.');
      });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [bytes]);
  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    let render: RenderTask | undefined;
    void pdf
      .getPage(index + 1)
      .then((page) => {
        const element = canvas.current;
        if (!element || cancelled) return;
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, 1600 / size.width, 2400 / size.height) });
        element.width = viewport.width;
        element.height = viewport.height;
        render = page.render({ canvas: element, viewport });
        return render.promise;
      })
      .catch(() => {
        if (!cancelled) setError('Cannot draw this page.');
      });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [index, pdf]);
  if (error) return <p role="status">{error}</p>;
  return pdf ? (
    <>
      <Pager index={index} set={setIndex} total={pdf.numPages} />
      <canvas className="mx-auto max-w-full" aria-label={'PDF page ' + (index + 1)} ref={canvas} />
    </>
  ) : (
    <p role="status">Reading PDF…</p>
  );
}

function Rows({ rows, title, worksheet }: { rows: string[][]; title: string; worksheet: boolean }) {
  const [header, setHeader] = useState(!worksheet);
  const matrix = useMemo(() => {
    const width = Math.max(0, ...rows.map((row) => row.length));
    const columns = Array.from(
      { length: width },
      (_, index) =>
        (header && rows[0]?.[index]) ||
        (worksheet
          ? (index >= 26 ? String.fromCharCode(64 + Math.floor(index / 26)) : '') +
            String.fromCharCode(65 + (index % 26))
          : 'Column ' + (index + 1))
    );
    return {
      title,
      columns,
      rows: rows.slice(Number(header)).map((row) => columns.map((_, i) => row[i] ?? '')),
    };
  }, [rows, title, header, worksheet]);
  if (!matrix.columns.length) return <p>No visible cells.</p>;
  return (
    <>
      {rows.length > 1 && (
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={header} onChange={(event) => setHeader(event.target.checked)} />
          Use first row as column headings
        </label>
      )}
      <Grid key={String(header)} matrix={matrix} />
    </>
  );
}

function Tree({ label, item, depth = 0 }: { label: string; item: unknown; depth?: number }) {
  const [open, setOpen] = useState(!depth);
  if (!item || typeof item !== 'object' || depth > 12)
    return (
      <div>
        {label} · {depth > 12 ? '…' : String(item)}
      </div>
    );
  const entries = Object.entries(item);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} {label} ({entries.length})
      </button>
      {open && (
        <div className="border-l pl-3">
          {entries.slice(0, 100).map(([k, v]) => (
            <Tree key={k} label={k} item={v} depth={depth + 1} />
          ))}
          {entries.length > 100 && <div>Showing the first 100 entries.</div>}
        </div>
      )}
    </div>
  );
}

export default function DocumentViewer({ bytes, ext }: { bytes: Uint8Array; ext: string }) {
  const [index, setIndex] = useState(0);
  const content = useMemo(() => {
    try {
      if (ext === 'pdf') return { pdf: true };
      if (['docx', 'xlsx', 'pptx', 'zip'].includes(ext)) return officePreview(bytes, ext);
      const text = new TextDecoder().decode(bytes.subarray(0, 120000));
      if (ext === 'json' && bytes.length <= 120000) return { json: JSON.parse(text) as unknown };
      if (ext === 'csv' || ext === 'tsv')
        return {
          pages: [{ name: 'Table', rows: delimited(text, ext === 'csv' ? ',' : '\t') }],
          note: 'Preview of the first 120 KB, up to 500 rows and 60 columns.',
        };
      return { text };
    } catch {
      return { error: 'Could not preview this file. Check its format and size.' };
    }
  }, [bytes, ext]);
  if ('error' in content) return <p role="status">{content.error}</p>;
  if ('pdf' in content) return <PDF bytes={bytes} />;
  if ('text' in content && content.text && ['html', 'htm', 'svg'].includes(ext) && bytes.length <= 120000) {
    return (
      <Suspense fallback={<p role="status">Preparing preview…</p>}>
        <VisualPreview source={content.text} language={ext} />
      </Suspense>
    );
  }
  if ('json' in content)
    return (
      <div className="ra-media-view max-h-96 overflow-auto break-words font-mono text-xs">
        <Tree label="JSON" item={content.json} />
      </div>
    );
  if ('pages' in content) {
    const { pages, note } = content;
    const page = pages[index];
    return (
      <>
        <Pager index={index} set={setIndex} total={pages.length} />
        {ext === 'pptx' && (
          <div className="flex gap-1 overflow-x-auto">
            {pages.map((slide, i) => (
              <button
                key={i}
                aria-pressed={i === index}
                className={
                  button + ' aspect-video w-28 shrink-0 flex-col items-start overflow-hidden text-left'
                }
                type="button"
                onClick={() => setIndex(i)}
              >
                <span className="w-full truncate text-[10px] font-semibold">
                  {i + 1}. {slide.paragraphs?.[0]?.text || slide.name}
                </span>
                {slide.paragraphs?.slice(1, 3).map((part, n) => (
                  <span className="w-full truncate text-[9px] leading-3" key={n}>
                    {part.text}
                  </span>
                ))}
              </button>
            ))}
          </div>
        )}
        <b>{page.name}</b>
        {page.rows && <Rows key={index} rows={page.rows} title={page.name} worksheet={ext === 'xlsx'} />}
        {'paragraphs' in page && page.paragraphs && (
          <div className="ra-media-view max-h-96 space-y-2 overflow-auto break-words rounded border border-border bg-background p-3">
            {page.paragraphs.map(({ heading, text }, i) =>
              heading || (i === 0 && ext === 'pptx') ? (
                <h4 key={i} className="font-bold">
                  {text}
                </h4>
              ) : (
                <p key={i}>{text}</p>
              )
            )}
            {!page.paragraphs.length && <p>No readable text.</p>}
          </div>
        )}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </>
    );
  }
  return (
    <div className="ra-media-view max-h-96 overflow-auto break-words">
      {bytes.length > 120000 && <p className="text-xs text-muted-foreground">Showing the first 120 KB.</p>}
      {ext === 'md' ? (
        <div className="prose prose-sm dark:prose-invert">
          <ReactMarkdown
            skipHtml
            remarkPlugins={[remarkGfm]}
            components={{
              img: ({ alt }) => <span>{alt}</span>,
              a: ({ children }) => <span>{children}</span>,
            }}
          >
            {content.text}
          </ReactMarkdown>
        </div>
      ) : (
        <pre className="whitespace-pre-wrap">{content.text}</pre>
      )}
    </div>
  );
}
