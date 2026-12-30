// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { receiveFrames, usePreviewFeed } from '@renderer/desk-web/preview-live';

type Feed = Parameters<typeof usePreviewFeed>[0];
const target = { project: 'site', id: 'private-view', lowData: false };
const first = 'data:image/jpeg;base64,AAAA';
const second = 'data:image/jpeg;base64,BBBB';
const line = (revision: number, data?: string) => JSON.stringify({ revision, data }) + '\n';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function advance(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function streams() {
  const connections: { signal: AbortSignal; write: (chunk: string) => void }[] = [];
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const signal = init.signal!;
        connections.push({ signal, write: (chunk) => controller.enqueue(new TextEncoder().encode(chunk)) });
        signal.addEventListener('abort', () => controller.close(), { once: true });
      },
    });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
  });
  vi.stubGlobal('fetch', fetcher);
  return { connections, fetcher };
}

function watch(options: Partial<Feed> = {}) {
  const receive = vi.fn();
  const failed = vi.fn();
  const request = vi.fn(async () => ({ revision: 3, data: second }));
  const props: Feed = {
    ...target,
    size: 'desktop',
    stream: true,
    request: request as Feed['request'],
    receive,
    failed,
    ...options,
  };
  const hook = renderHook((feed: Feed) => usePreviewFeed(feed), { initialProps: props });
  return { ...hook, props, request, receive, failed };
}

it('assembles split JPEG records, handles multiple records per chunk and skips heartbeats', async () => {
  const { connections, fetcher } = streams();
  const { request, result, receive } = watch();
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe('/web/request');
  expect(options).toMatchObject({
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/x-ndjson', 'X-ODM-Web': '1' },
  });
  expect(JSON.parse(String(options.body))).toMatchObject({ op: 'tools.frame', input: target });
  const record = line(1, first);
  connections[0].write(record.slice(0, -4));
  await advance();
  expect(receive).not.toHaveBeenCalled();
  connections[0].write(record.slice(-4) + line(1) + line(2, second));
  await advance();
  expect(receive.mock.calls).toEqual([[first], [second]]);
  result.current.current();
  await advance(100);
  expect(request).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledOnce();
});

it('aborts a buffered stream that never sends its first frame and uses the legacy read path', async () => {
  const { connections, fetcher } = streams();
  const { request, receive, failed } = watch({ lowData: true });
  await advance(2000);
  expect(request).not.toHaveBeenCalled();
  await advance(300);
  expect(connections[0].signal.aborted).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith('frame', { id: target.id, lowData: true, live: true, since: undefined });
  expect(receive.mock.calls).toEqual([[second]]);
  expect(failed).not.toHaveBeenCalled();
});

it('resumes reads from the latest delivered revision if a working stream goes silent', async () => {
  const { connections } = streams();
  const { request, receive } = watch();
  connections[0].write(line(2, first));
  await advance(2300);
  expect(request).not.toHaveBeenCalled();
  await advance(300);
  expect(request).toHaveBeenCalledWith('frame', { id: target.id, lowData: false, live: true, since: 2 });
  expect(receive.mock.calls).toEqual([[first], [second]]);
});

function slowReads() {
  const finish: ((frame: { revision: number; data: string }) => void)[] = [];
  const read = vi.fn(() => new Promise<{ revision: number; data: string }>((done) => finish.push(done)));
  const hook = watch({ stream: false, lowData: true, request: read as Feed['request'] });
  return { ...hook, read, finish };
}

it('paints ordered slow replies during continual input, with at most one frame read in flight', async () => {
  const { read, finish, receive, result } = slowReads();
  for (const [index, data] of [first, second, first].entries()) {
    for (let i = 0; i < 6; i++) {
      result.current.current();
      await advance(75);
      expect(read).toHaveBeenCalledTimes(index + 1);
    }
    finish[index]({ revision: index + 1, data });
    await advance(5);
    expect(receive).toHaveBeenNthCalledWith(index + 1, data);
    expect(read).toHaveBeenCalledTimes(index + 2);
    expect(read).toHaveBeenLastCalledWith('frame', expect.objectContaining({ since: index + 1 }));
  }
});

it('suspends on pause, backgrounding and unmount without activating the fallback timer', async () => {
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { connections } = streams();
  const { request, props, rerender, unmount, receive } = watch();
  rerender({ ...props, id: '' });
  expect(connections[0].signal.aborted).toBe(true);
  await advance(7000);
  expect(connections).toHaveLength(1);
  rerender(props);
  visibility.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(connections[1].signal.aborted).toBe(true);
  await advance(7000);
  expect(connections).toHaveLength(2);
  visibility.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  connections[2].write(line(1, first));
  await advance();
  expect(receive.mock.calls).toEqual([[first]]);
  unmount();
  expect(connections[2].signal.aborted).toBe(true);
  await advance(7000);
  expect(request).not.toHaveBeenCalled();
});

it('discards a legacy read started before the tab was hidden and catches up on return', async () => {
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { finish, read, receive } = slowReads();
  for (const hidden of [true, false]) {
    visibility.mockReturnValue(hidden);
    fireEvent(document, new Event('visibilitychange'));
  }
  finish[0]({ revision: 1, data: first });
  await advance(5);
  expect(receive).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(2);
  finish[1]({ revision: 2, data: second });
  await advance();
  expect(receive.mock.calls).toEqual([[second]]);
});

it('signals revoked device access without delivering a response body as a frame', async () => {
  const revoked = vi.fn();
  const receive = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(line(1, first), { status: 403 }))
  );
  window.addEventListener('odm-access-changed', revoked);
  try {
    await receiveFrames(target, new AbortController().signal, receive);
    expect(revoked).toHaveBeenCalledOnce();
    expect(receive).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('odm-access-changed', revoked);
  }
});
