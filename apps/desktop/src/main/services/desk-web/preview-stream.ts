import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { onDeviceClosed } from './events';
import { nextPreviewFrame } from './tools-preview';

const watching = new Map<string, () => void>();

// Use the paired POST connection for ordered, disposable JPEGs. No project
// URLs, credentials or input commands are sent through this stream.
export async function streamPreview(
  res: ServerResponse,
  device: string,
  id: string,
  low: boolean,
  active: () => boolean,
  read: (since?: number) => Promise<unknown>
) {
  const control = new AbortController();
  const { signal } = control;
  const close = () => {
    control.abort();
    if (!res.writableEnded && !res.destroyed) res.end();
  };
  const revoke = onDeviceClosed((key) => {
    if (device === key) close();
  });
  res.once('close', close);
  let revision: number | undefined;
  try {
    while (!signal.aborted && !res.destroyed && active()) {
      const start = Date.now();
      // Re-enter the ordinary project, grant, path and ownership checks for
      // every frame. Wait for a slow connection to drain before another read.
      const frame = (await read(revision)) as { data?: string; revision: number };
      if (signal.aborted || res.destroyed || !active()) break;
      if (revision === undefined) {
        watching.get(device)?.();
        watching.set(device, close);
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        });
      }
      revision = frame.revision;
      if (!res.write(JSON.stringify(frame) + '\n')) {
        const timeout = setTimeout(close, 8000);
        try {
          await once(res, 'drain', { signal });
        } finally {
          clearTimeout(timeout);
        }
      }
      if (!(await nextPreviewFrame(device, id, start, low, signal))) break;
    }
    if (!res.headersSent && !res.destroyed && !signal.aborted) throw Error('Preview access changed.');
  } catch (error) {
    if (!res.headersSent && !signal.aborted) throw error;
    // The browser will recheck the session with a normal frame request.
  } finally {
    if (watching.get(device) === close) watching.delete(device);
    revoke();
    res.off('close', close);
    if (res.headersSent) close();
  }
}
