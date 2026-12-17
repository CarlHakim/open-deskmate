import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TaskMessage } from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';
import { useRichAnswer } from './context';
import {
  imageTypes,
  linkedMedia,
  mediaSource,
  parseMedia,
  videoTypes,
  type MediaSource,
} from './media/sources';
import { Photo } from './media/Photo';
import DocumentViewer, { button } from './media/DocumentViewer';

type Loaded = { item: MediaSource; src?: string; bytes?: Uint8Array; chosen?: boolean };
const isPhoto = (item: MediaSource) => !!imageTypes[item.ext] || item.ext === 'image';

async function readFile(item: MediaSource, taskId: string, file?: File): Promise<Loaded> {
  if (!file && item.kind !== 'local') return { item, src: item.url };
  if (file && (file.size < 1 || file.size > 24 * 1024 * 1024)) throw Error('File size');
  const bytes = file
    ? new Uint8Array(await file.arrayBuffer())
    : await getAccomplish().readAnswerPreview({ taskId, path: item.url });
  if (
    !ArrayBuffer.isView(bytes) ||
    bytes.BYTES_PER_ELEMENT !== 1 ||
    !bytes.byteLength ||
    bytes.byteLength > 24 * 1024 * 1024
  )
    throw Error('Missing file');
  const mime = imageTypes[item.ext] || videoTypes[item.ext];
  if (!mime) return { item, bytes, chosen: !!file };
  const blob = new Blob([bytes.slice()], { type: mime });
  if (videoTypes[item.ext]) return { item, src: URL.createObjectURL(blob), chosen: !!file };
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return { item, src, chosen: !!file };
}

function LoadedPreview({ active, comparison }: { active: Loaded; comparison?: Loaded }) {
  const { item, src, bytes } = active;
  if (bytes) return <DocumentViewer bytes={bytes} ext={item.ext} />;
  if (!src) return null;
  if (isPhoto(item)) return <Photo item={item} url={src} comparison={comparison?.src} />;
  return videoTypes[item.ext].startsWith('audio') ? (
    <audio className="w-full" src={src} controls preload="metadata" />
  ) : (
    <video className="ra-media-view max-h-96 w-full" src={src} controls preload="metadata" />
  );
}

function release(files: Loaded[]) {
  for (const { src } of files) if (src?.startsWith('blob:')) URL.revokeObjectURL(src);
}

function Gallery({ items, compare }: { items: MediaSource[]; compare: boolean }) {
  const { taskId, save, incognito } = useRichAnswer();
  const [index, setIndex] = useState(0);
  const [before, setBefore] = useState<number | null>(compare ? 0 : null);
  const [after, setAfter] = useState(1);
  const [loaded, setLoaded] = useState<Loaded[]>(() =>
    !compare && items[0].kind === 'embedded' ? [{ item: items[0], src: items[0].url }] : []
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const ticket = useRef(0);
  const photos = items.map((item, i) => (isPhoto(item) ? i : -1)).filter((i) => i >= 0);
  const sources = before === null ? [items[index]] : [items[before], items[after]];
  const remote = sources.filter((item) => item.kind === 'https');
  const active = loaded[0];
  const previewable = remote.every(isPhoto);
  const [current] = sources;
  const [full, setFull] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [host] = useState(() => document.createElement('div'));

  // Keep the mounted page, grid state and drawing intact while expanding.
  useLayoutEffect(() => {
    (full ? dialog.current : dock.current)?.appendChild(host);
    return () => host.remove();
  }, [full, host]);

  useEffect(() => () => release(loaded), [loaded]);
  useEffect(
    () => () => {
      ticket.current++;
    },
    []
  );
  function clear() {
    ticket.current++;
    setBusy(false);
    setLoaded([]);
    setError('');
  }
  async function load(batch: MediaSource[], chosen?: File) {
    const identity = ++ticket.current;
    setBusy(true);
    setError('');
    try {
      const result = await Promise.all(batch.map((item) => readFile(item, taskId, chosen)));
      if (identity !== ticket.current) {
        release(result);
        return;
      }
      setLoaded(result);
      setRevision((value) => value + 1);
    } catch {
      if (identity === ticket.current)
        setError('Unavailable here. Choose a local copy up to 24 MB, or use a file produced by this task.');
    } finally {
      if (identity === ticket.current) setBusy(false);
    }
  }
  function select(next: number) {
    clear();
    setIndex(next);
    setBefore(null);
    if (items[next].kind !== 'https') void load([items[next]]);
  }
  function comparePhotos(first: number, second: number) {
    clear();
    setBefore(first);
    setAfter(second);
    const pair = [items[first], items[second]];
    if (pair.every((item) => item.kind !== 'https')) void load(pair);
  }
  const viewer = (
    <div className="space-y-2">
      {items.length > 1 && (
        <div className="flex items-center gap-1">
          <select
            aria-label="Select preview file"
            value={index}
            className="min-w-0 flex-1 truncate rounded border border-border bg-background px-1 py-1 text-xs"
            onChange={(event) => select(Number(event.target.value))}
          >
            {items.map((item, i) => (
              <option key={i} value={i}>
                {i + 1}. {item.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={button}
            aria-label="Previous file"
            onClick={() => select((index + items.length - 1) % items.length)}
          >
            ‹
          </button>
          <button
            type="button"
            className={button}
            aria-label="Next file"
            onClick={() => select((index + 1) % items.length)}
          >
            ›
          </button>
          {photos.length > 1 && (
            <button
              type="button"
              className={button}
              aria-pressed={before !== null}
              onClick={() => {
                if (before !== null) select(index);
                else {
                  const first = photos.includes(index) ? index : photos[0];
                  comparePhotos(first, photos.find((i) => i !== first)!);
                }
              }}
            >
              Compare
            </button>
          )}
        </div>
      )}
      {before !== null && (
        <div className="grid grid-cols-2 gap-1">
          {(['Before', 'After'] as const).map((label, pos) => (
            <label key={label} className="text-xs">
              {label}
              <select
                className="block w-full truncate rounded border border-border bg-background px-1 py-1"
                value={pos ? after : before}
                onChange={(event) =>
                  pos
                    ? comparePhotos(before, Number(event.target.value))
                    : comparePhotos(Number(event.target.value), after)
                }
              >
                {photos.map((i) => (
                  <option key={i} value={i}>
                    {items[i].label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {!active && items.length === 1 && <p className="truncate font-medium">{current.label}</p>}
      {!active && remote.length > 0 && (
        <p className="break-all text-xs text-muted-foreground">
          {previewable ? 'Loading this preview will contact ' : 'Download a local copy first from '}
          {[...new Set(remote.map((item) => new URL(item.url).host))].join(', ')}.
        </p>
      )}
      {!active && (
        <div className="flex flex-wrap gap-1">
          {previewable && (
            <button type="button" disabled={busy} className={button} onClick={() => void load(sources)}>
              {busy
                ? 'Loading…'
                : before !== null
                  ? 'Load comparison'
                  : remote.length
                    ? 'Load image'
                    : 'Preview'}
            </button>
          )}
          {remote.length === 1 && before === null && (
            <button
              type="button"
              className={button}
              onClick={() => {
                void getAccomplish()
                  .openExternal(current.url)
                  .catch(() => setError('Could not open this link.'));
              }}
            >
              Open website
            </button>
          )}
          {before === null && (
            <label className={button + ' relative cursor-pointer focus-within:ring-1'}>
              Choose local copy
              <input
                type="file"
                aria-label="Choose local copy"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  const item = mediaSource(file.name);
                  if (!item) {
                    setError('Unsupported file format.');
                    return;
                  }
                  void load([item], file);
                }}
              />
            </label>
          )}
        </div>
      )}
      {active && (
        <>
          <div className="flex items-center gap-1">
            <span className="mr-auto truncate text-xs" title={active.item.label}>
              {active.item.label}
            </span>
            {!full && (
              <button
                type="button"
                className={button}
                onClick={() => {
                  dialog.current?.showModal();
                  setFull(true);
                }}
              >
                Expand
              </button>
            )}
            {!active.chosen && active.item.kind === 'local' && save && !incognito && (
              <button type="button" className={button} onClick={() => save(active.item.url)}>
                Save link
              </button>
            )}
            <button
              type="button"
              className={button}
              onClick={() => {
                clear();
                if (full) dialog.current?.close();
              }}
            >
              Hide
            </button>
          </div>
          <LoadedPreview key={revision} active={active} comparison={loaded[1]} />
        </>
      )}
      {error && (
        <p role="status" className="text-xs text-muted-foreground">
          {error}
        </p>
      )}
    </div>
  );
  return (
    <section
      aria-label="Answer files"
      className="not-prose min-w-0 space-y-2 rounded-lg border border-border bg-card p-2 text-sm text-foreground"
    >
      <div ref={dock} />
      {createPortal(viewer, host)}
      <dialog
        ref={dialog}
        onClose={() => setFull(false)}
        aria-label="Expanded file preview"
        className="ra-media-dialog m-auto max-h-[92vh] w-[90vw] overflow-y-auto rounded-xl border border-border bg-background p-4 text-foreground backdrop:bg-black/60"
      >
        <button type="button" className={button + ' mb-2'} onClick={() => dialog.current?.close()}>
          Close
        </button>
      </dialog>
    </section>
  );
}

export function MediaVisual({ data }: { data: Record<string, unknown> }) {
  const items = useMemo(() => parseMedia(data), [data]);
  const { taskId } = useRichAnswer();
  if (!items.length) return null;
  return (
    <Gallery
      key={taskId + JSON.stringify(items.map((i) => i.url.slice(0, 2048)))}
      items={items}
      compare={data.type === 'image-comparison'}
    />
  );
}

// Show an image on its own message, or on the next answer to a tool that
// delivered it. Never take attachments from another turn or a user prompt.
export function answerImages(messages: TaskMessage[], messageId: string): MediaSource[] {
  const pos = messages.findIndex((message) => message.id === messageId);
  if (pos < 0 || messages[pos].type !== 'assistant') return [];
  const images = new Map<string, MediaSource>();
  for (let i = pos; i >= 0 && images.size < 8; i--) {
    const message = messages[i];
    if (message.type === 'user' || (i !== pos && message.type === 'assistant')) break;
    for (const attachment of message.attachments ?? []) {
      if (attachment.type !== 'image' || images.size >= 8) continue;
      const item = mediaSource({ url: attachment.data, label: attachment.label }, true);
      if (item) images.set(item.url, item);
    }
  }
  return [...images.values()];
}

export function RichMediaLinks({ content, messageId = '' }: { content: string; messageId?: string }) {
  const { display, taskId, messages } = useRichAnswer();
  const native = useMemo(() => (messageId ? answerImages(messages, messageId) : []), [messages, messageId]);
  const [expanded, setOpen] = useState<boolean>();
  const open = expanded ?? (native.length > 0 && display !== 'compact');
  const items = useMemo(() => [...native, ...linkedMedia(content)].slice(0, 16), [native, content]);
  if (!items.length || display === 'text') return null;
  return (
    <div className="not-prose my-1 min-w-0">
      <button
        className="text-xs font-medium text-primary hover:underline"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open
          ? 'Hide previews'
          : native.length
            ? 'Show images'
            : items.length === 1
              ? 'Inspect file'
              : 'Inspect ' + items.length + ' files'}
      </button>
      {open && (
        <Gallery
          key={taskId + messageId + JSON.stringify(items.map((item) => item.url.slice(0, 2048)))}
          items={items}
          compare={false}
        />
      )}
    </div>
  );
}
