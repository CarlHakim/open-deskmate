import { webRequestType, type WebCall, type WebRequest } from '@shared/types/desk-web';
export type { WebCall, WebSession } from '@shared/types/desk-web';
export class WebError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

export async function post<T>(
  path: string,
  input: Record<string, unknown> = {},
  request?: WebRequest,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch('/web/' + path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    priority:
      request?.op === 'tools.previewInput' || request?.op === 'tools.previewResize'
        ? 'high'
        : request && ['history', 'folders', 'scope.list', 'draft'].includes(request.op)
          ? 'low'
          : 'auto',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-ODM-Web': '1' },
    body: JSON.stringify(request ?? { input }),
  });
  const data = await response.json();
  if (!response.ok) throw new WebError(response.status, data?.error || 'Unable to contact the PC.');
  return data;
}

// Keep only live waiters. No prompts, private conversation IDs or responses
// go into browser storage, the URL, the service worker or a retry queue.
const recovering = new Set<AbortController>();
const changed = () => window.dispatchEvent(new Event('odm-recovery'));
export function stopChecking() {
  for (const controller of recovering) controller.abort();
}
export const checkingResults = () => recovering.size;
export function onRecoveryChange(cb: () => void) {
  window.addEventListener('odm-recovery', cb);
  return () => window.removeEventListener('odm-recovery', cb);
}
function pause(signal: AbortSignal, wait: number) {
  return new Promise<void>((done) => {
    const wake = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', wake);
      window.removeEventListener('online', wake);
      done();
    };
    const timer = setTimeout(wake, wait);
    signal.addEventListener('abort', wake);
    window.addEventListener('online', wake);
  });
}
function interrupted(error: unknown) {
  return error instanceof WebError
    ? error.status >= 500
    : error instanceof TypeError ||
        error instanceof SyntaxError ||
        (error instanceof DOMException && error.name === 'AbortError');
}
async function recover<T>(actionId: string): Promise<T> {
  const control = new AbortController();
  const { signal } = control;
  const deadline = Date.now() + 4 * 60_000;
  const timer = setTimeout(() => control.abort(), 4 * 60_000);
  const cancel = () => control.abort();
  recovering.add(control);
  window.addEventListener('odm-access-changed', cancel);
  changed();
  let backoff = 300;
  try {
    while (!signal.aborted && Date.now() < deadline) {
      if (navigator.onLine) {
        try {
          // Deliberately omit the original operation and its input. Even if
          // the first POST never arrived, looking it up cannot start it.
          return await post<T>(
            'request',
            {},
            {
              op: 'action.result',
              input: { actionId },
              id: crypto.randomUUID(),
            },
            signal
          );
        } catch (error) {
          if (!interrupted(error)) throw error;
        }
      }
      if (signal.aborted) break;
      await pause(signal, backoff);
      backoff = Math.min(backoff * 2, 5000);
    }
    throw new WebError(0, 'The PC may have received this action. Check its current state before trying again.');
  } finally {
    clearTimeout(timer);
    window.removeEventListener('odm-access-changed', cancel);
    recovering.delete(control);
    changed();
  }
}

export const webCall: WebCall = async <T>(op: string, input: Record<string, unknown> = {}) => {
  const request = { op, input, id: crypto.randomUUID() };
  const kind = webRequestType(op);
  const initial = new AbortController();
  const disconnected = () => initial.abort();
  const live =
    op === 'tools.previewInput' || op === 'tools.previewResize' || (op === 'tools.frame' && input.live === true);
  const timeout = live ? setTimeout(disconnected, 8000) : undefined;
  if (live) window.addEventListener('odm-access-changed', disconnected);
  window.addEventListener('offline', disconnected);
  try {
    try {
      if (!navigator.onLine) throw new WebError(0, 'Reconnect before sending a request.');
      return await post<T>('request', input, request, initial.signal);
    } catch (e) {
      if (!interrupted(e) || kind === 'ephemeral' || live) throw e;
      if (kind === 'change') return await recover<T>(request.id);
      if (!navigator.onLine) throw e;
      return await post<T>('request', input, request);
    }
  } catch (e) {
    if (e instanceof WebError && [401, 403].includes(e.status))
      window.dispatchEvent(new Event('odm-access-changed'));
    if (interrupted(e))
      throw new WebError(0, 'Connection interrupted. Check the current task before trying again.');
    throw e;
  } finally {
    clearTimeout(timeout);
    if (live) window.removeEventListener('odm-access-changed', disconnected);
    window.removeEventListener('offline', disconnected);
  }
};
