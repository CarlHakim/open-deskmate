// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { checkingResults, stopChecking, webCall } from '@/desk-web/api';

afterEach(() => {
  stopChecking();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function dropResponse() {
  let online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  const fetcher = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ taskId: 'original' }))
  );
  fetcher.mockImplementationOnce(async () => {
    online = false;
    throw new TypeError('Lost response');
  });
  vi.stubGlobal('fetch', fetcher);
  return {
    fetcher,
    reconnect() {
      online = true;
      window.dispatchEvent(new Event('online'));
    },
  };
}
it('loses an approval reply and only asks for its receipt on reconnect', async () => {
  const { fetcher, reconnect } = dropResponse();
  const promise = webCall('scope.run', { id: 'my approval', confirm: true });
  await vi.waitFor(() => expect(checkingResults()).toBe(1));
  expect(fetcher).toHaveBeenCalledOnce();
  reconnect();
  await expect(promise).resolves.toEqual({ taskId: 'original' });
  const calls = fetcher.mock.calls.map(([, init]) => JSON.parse(init.body as string));
  expect(calls.map((c) => c.op)).toEqual(['scope.run', 'action.result']);
  expect(calls[1].input).toEqual({ actionId: calls[0].id });
  expect(checkingResults()).toBe(0);
});
it.each(['cancel', 'access change'])('ends pending receipt checks after %s', async (mode) => {
  const { fetcher, reconnect } = dropResponse();
  const promise = webCall('task.start', { prompt: 'private' });
  await vi.waitFor(() => expect(checkingResults()).toBe(1));
  if (mode === 'cancel') stopChecking();
  else window.dispatchEvent(new Event('odm-access-changed'));
  await expect(promise).rejects.toThrow('may have received');
  reconnect();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(checkingResults()).toBe(0);
});
it.each([401, 403, 409])('does not resubmit if receipt lookup returns %i', async (status) => {
  const { fetcher, reconnect } = dropResponse();
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Unavailable' }), { status }));
  const promise = webCall('task.continue', { prompt: 'private' });
  await vi.waitFor(() => expect(checkingResults()).toBe(1));
  reconnect();
  await expect(promise).rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(checkingResults()).toBe(0);
});
it('does not retry clicks and does not queue new requests offline', async () => {
  const { fetcher } = dropResponse();
  await expect(webCall('tools.previewInput')).rejects.toThrow('Connection interrupted');
  await expect(webCall('task.start')).rejects.toThrow('Reconnect');
  expect(fetcher).toHaveBeenCalledOnce();
  expect(checkingResults()).toBe(0);
});
it('can retry a read once when still online', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('interrupted'))
    .mockResolvedValueOnce(new Response('{}'));
  vi.stubGlobal('fetch', fetcher);
  await expect(webCall('task.pending')).resolves.toEqual({});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
});
