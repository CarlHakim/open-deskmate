import { useEffect, useRef } from 'react';
import type { Panel } from './Tools';

type Frame = { data?: string; revision?: number };
type Input = { kind: string; fields: Record<string, unknown> };
type Feed = {
  id: string;
  size: string;
  stream: boolean;
  lowData: boolean;
  project: string;
  request: Panel['request'];
  receive: (image: string) => void;
  failed: (error: unknown) => void;
};

// Keep the regular same-origin paired request. The additional Accept header
// lets a capable Windows host deliver multiple frames per round trip.
export async function receiveFrames(
  feed: Pick<Feed, 'id' | 'project' | 'lowData'>,
  signal: AbortSignal,
  deliver: (frame: Frame) => void
) {
  const { project, id, lowData } = feed;
  const response = await fetch('/web/request', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json', 'X-ODM-Web': '1' },
    body: JSON.stringify({ op: 'tools.frame', id: crypto.randomUUID(), input: { project, id, lowData } }),
  });
  if (!response.ok || !response.body || !response.headers.get('Content-Type')?.startsWith('application/x-ndjson')) {
    if (response.status === 401 || response.status === 403) window.dispatchEvent(new Event('odm-access-changed'));
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) break;
      pending += decoder.decode(value, { stream: true });
      if (pending.length > 8 * 1024 * 1024) throw Error('Preview frame too large.');
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        const frame: Frame = JSON.parse(line);
        if (frame.data && !frame.data.startsWith('data:image/jpeg;base64,')) throw Error('Invalid preview.');
        deliver(frame);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function usePreviewFeed(feed: Feed) {
  const { id, size, project, lowData, stream, request } = feed;
  const handlers = useRef(feed);
  handlers.current = feed;
  const wake = useRef<() => void>(() => {});
  useEffect(() => {
    if (!id) return;
    let active = true;
    let loading = false;
    let revision: number | undefined;
    let next: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    let burst = 0;
    let pendingWake = false;
    let generation = 0;
    const accept = (frame: Frame) => {
      revision = frame.revision;
      if (frame.data) handlers.current.receive(frame.data);
    };
    const schedule = (ms: number) => {
      clearTimeout(next);
      next = setTimeout(poll, ms);
    };
    // Older hosts and buffering proxies use one read at a time. Input wakes
    // the idle timer and a short burst catches delayed paints and transitions.
    const poll = async () => {
      if (!active || loading || document.hidden) return;
      loading = true;
      pendingWake = false;
      const current = generation;
      const start = Date.now();
      try {
        const frame = await request<Frame>('frame', { id, lowData, live: true, since: revision });
        if (!active || document.hidden) return;
        if (generation !== current) return;
        accept(frame);
        const interval = Date.now() < burst ? (lowData ? 150 : 70) : lowData ? 3000 : 500;
        schedule(Math.max(0, interval - (Date.now() - start)));
      } catch (e) {
        if (active && !document.hidden && generation === current) handlers.current.failed(e);
      } finally {
        loading = false;
        // A slow connection can take longer than the interval between gestures.
        // Paint each ordered response and catch up without starving the screen.
        if (active && !document.hidden && !controller && (pendingWake || generation !== current)) schedule(0);
      }
    };
    const start = () => {
      if (!active || document.hidden) return;
      if (!stream || typeof ReadableStream === 'undefined') return void poll();
      const connection = new AbortController();
      controller = connection;
      const fallback = () => {
        if (controller !== connection) return;
        controller = undefined;
        connection.abort();
        clearTimeout(next);
        void poll();
      };
      next = setTimeout(fallback, 2200);
      void receiveFrames({ id, project, lowData }, connection.signal, (frame) => {
        if (controller !== connection) return;
        clearTimeout(next);
        next = setTimeout(fallback, lowData ? 6500 : 2500);
        accept(frame);
      }).then(fallback, fallback);
    };
    const suspend = () => {
      ++generation;
      clearTimeout(next);
      const previous = controller;
      controller = undefined;
      previous?.abort();
    };
    wake.current = () => {
      if (controller || !active) return;
      burst = Date.now() + 700;
      if (loading) pendingWake = true;
      else schedule(0);
    };
    const visibility = () => (document.hidden ? suspend() : start());
    document.addEventListener('visibilitychange', visibility);
    start();
    return () => {
      active = false;
      wake.current = () => {};
      suspend();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [id, size, project, lowData, stream, request]);
  return wake;
}

export function usePreviewInput(
  id: string,
  request: Panel['request'],
  success: (event: Input) => void,
  failure: (error: unknown) => void
) {
  const callbacks = useRef({ success, failure });
  callbacks.current = { success, failure };
  const queue = useRef<(item: Input) => void>(() => {});
  useEffect(() => {
    if (!id) return;
    const events: (Input & { time: number })[] = [];
    let alive = true;
    let sending = false;
    let typing = false;
    let nextScroll = 0;
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      events.length = 0;
      clearTimeout(timer);
    };
    const send = async () => {
      if (!alive || sending || !events.length) return;
      if (document.hidden || !navigator.onLine) return clear();
      if (events[0].kind === 'scroll' && nextScroll > Date.now()) {
        clearTimeout(timer);
        timer = setTimeout(send, nextScroll - Date.now());
        return;
      }
      const item = events.shift()!;
      if (Date.now() - item.time > 1500) {
        clear();
        callbacks.current.failure(Error('Preview was delayed. Check the current page before trying again.'));
        return;
      }
      if (item.kind === 'scroll') nextScroll = Date.now() + 65;
      sending = true;
      typing = item.kind === 'text';
      try {
        await request('previewInput', { id, kind: item.kind, ...item.fields });
        if (alive) callbacks.current.success(item);
      } catch (e) {
        // The PC may already have acted. Never replay or send later clicks
        // which were meant for a page state we can no longer confirm.
        clear();
        if (alive) callbacks.current.failure(e);
      } finally {
        sending = false;
        typing = false;
        void send();
      }
    };
    queue.current = (item) => {
      if (item.kind === 'text' && (typing || events.some((event) => event.kind === 'text'))) return;
      const tail = events.at(-1);
      if (item.kind === 'scroll' && tail?.kind === 'scroll') {
        const delta = Number(tail.fields.delta) + Number(item.fields.delta);
        if (!delta) events.pop();
        else tail.fields = { ...item.fields, delta: Math.max(-1000, Math.min(1000, delta)) };
      } else if (events.length < 16) events.push({ ...item, time: Date.now() });
      else {
        clear();
        callbacks.current.failure(Error('Preview is catching up. Wait for the next image before continuing.'));
      }
      void send();
    };
    document.addEventListener('visibilitychange', clear);
    window.addEventListener('offline', clear);
    window.addEventListener('odm-access-changed', clear);
    return () => {
      alive = false;
      queue.current = () => {};
      clear();
      document.removeEventListener('visibilitychange', clear);
      window.removeEventListener('offline', clear);
      window.removeEventListener('odm-access-changed', clear);
    };
  }, [id, request]);
  return (kind: string, fields: Input['fields']) => queue.current({ kind, fields });
}
