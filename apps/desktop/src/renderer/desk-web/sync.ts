import { useCallback, useEffect, useRef, useState } from 'react';
import { WebError, type WebCall } from './api';
import { type Alert, type Chat, type Draft, type Pending, type Page, errorText, mergePage } from './web-state';

// Keep the newest pending refresh while a slow link is busy. Dropping every
// response superseded by a new stream event can starve a long-running task.
export function useSnapshot(key: string, revision: number, read: () => Promise<void>) {
  const action = useRef(read);
  action.current = read;
  const state = useRef<{ key: string; busy: boolean; again: boolean }>({ key, busy: false, again: false });
  useEffect(() => {
    if (key !== state.current.key) state.current = { key, busy: false, again: false };
    if (!key) return;
    const request = state.current;
    if (request.busy) {
      request.again = true;
      return;
    }
    request.busy = true;
    void (async () => {
      try {
        do {
          request.again = false;
          await action.current();
        } while (request.again && state.current === request);
      } finally {
        request.busy = false;
      }
    })();
  }, [key, revision]);
}

export function useRevision(revision: number, low: boolean) {
  const [stamp, update] = useState(revision);
  const latest = useRef(revision);
  latest.current = revision;
  const waiting = revision !== stamp;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => update(latest.current), low ? 1700 : 240);
    return () => clearTimeout(timer);
  }, [waiting, low, stamp]);
  return stamp;
}

type Estimate = { usedPct: number; safeRemainingForReply: number; model: string };
export function useContextEstimate(call: WebCall, agentId: string, taskId: string, text: string, enabled: boolean) {
  const [estimate, set] = useState<Estimate>();
  useEffect(() => {
    set(undefined);
    if (!enabled || !agentId || !text.trim() || text.length > 100000) return;
    let active = true;
    const timer = setTimeout(() => {
      void call<Estimate>('context', { agentId, taskId: taskId || undefined, prompt: text, privacyMode: 'normal' })
        .then((value) => {
          if (active && Number.isFinite(value?.usedPct)) set(value);
        })
        .catch(() => {
          /* Keep the local character count if the link is down. */
        });
    }, 1100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [agentId, call, taskId, text, enabled]);
  return estimate;
}

// Synchronise just the selected task. A stale read must never replace a newer
// task or supply a revision for an operation on a different conversation.
export function useConversation(
  call: WebCall,
  taskId: string,
  revision: number,
  online: boolean,
  fail: (message: string) => void,
  lowData: boolean
) {
  const [detail, set] = useState<{ page: Page; pending: Pending }>();
  const current = detail?.page.task.id === taskId ? detail : undefined;
  const [loading, wait] = useState(false);
  const key = (lowData ? 'low:' : 'full:') + taskId;
  const params = lowData ? { taskId, lowData: true } : { taskId };
  const selected = useRef(key);
  selected.current = key;
  useEffect(() => {
    set(undefined);
  }, [taskId]);
  useEffect(() => {
    wait(false);
  }, [key]);
  useSnapshot(online && taskId ? key : '', revision, async () => {
    try {
      const [page, pending] = await Promise.all([
        call<Page>('read', params),
        call<Pending>('task.pending', { taskId }),
      ]);
      if (selected.current !== key || page.task.id !== taskId) return;
      set((prev) => ({ page: mergePage(prev?.page, page), pending }));
    } catch (error) {
      if (selected.current !== key) return;
      // An interrupted refresh is common when a phone locks or switches
      // networks. Keep the existing screen and draft editable. Access
      // denials and other application errors still clear the task.
      if (!(error instanceof WebError && [0, 408, 429, 502, 503, 504].includes(error.status))) set(undefined);
      fail(errorText(error));
    }
  });
  async function earlier() {
    if (!current?.page.offset || loading) return;
    const before = current.page.offset;
    wait(true);
    try {
      const first = await call<Page>('read', { ...params, before });
      if (selected.current !== key) return;
      set((prev) => {
        if (!prev || prev.page.task.id !== taskId || prev.page.offset !== before || first.task.id !== taskId)
          return prev;
        return { ...prev, page: mergePage(first, prev.page) };
      });
    } catch (error) {
      if (selected.current === key) fail(errorText(error));
    } finally {
      if (selected.current === key) wait(false);
    }
  }
  return { ...current, loading, earlier };
}

type Edit = Draft & { base?: string; other?: Draft; local?: boolean; loaded?: boolean };
const empty: Edit = { text: '', version: 0 };
export function useDraft(
  call: WebCall,
  key: string,
  taskId: string,
  online: boolean,
  revision: number,
  fail: (message: string) => void
) {
  // Memory only. Shared drafts go to the PC, never to browser storage. The
  // caller passes no taskId for Incognito, new, or view-only conversations.
  const [items, update] = useState<Map<string, Edit>>(() => new Map());
  const item = items.get(key) || empty;
  const writing = useRef(new Map<string, Promise<Draft>>());
  const store = useCallback((id: string, edit: (prev: Edit) => Edit) => {
    update((prior) => {
      const next = new Map(prior);
      next.set(id, edit(next.get(id) || empty));
      return next;
    });
  }, []);
  const reconcile = useCallback(
    (remote: Draft) => {
      store(key, (prev) => {
        if (remote.version < prev.version || (prev.loaded && remote.version === prev.version)) return prev;
        if (prev.local && prev.text !== remote.text) {
          return {
            ...prev,
            loaded: true,
            version: remote.version,
            base: remote.text,
            other: remote.text !== (prev.base ?? '') ? remote : undefined,
          };
        }
        return { ...remote, loaded: true, base: remote.text };
      });
    },
    [key, store]
  );
  useEffect(() => {
    if (!taskId || !online || writing.current.has(key)) return;
    let ignore = false;
    void call<Draft>('draft', { taskId })
      .then((remote) => {
        if (!ignore && !writing.current.has(key)) reconcile(remote);
      })
      .catch((error) => {
        if (!ignore) fail(errorText(error));
      });
    return () => {
      ignore = true;
    };
  }, [key, taskId, online, call, revision, reconcile, fail]);
  useEffect(() => {
    if (!taskId || !online || !item.loaded || !item.local || item.other || item.text.length > 200000) return;
    const timer = setTimeout(() => {
      if (writing.current.has(key)) return;
      const request = call<Draft>('saveDraft', { taskId, version: item.version, text: item.text });
      writing.current.set(key, request);
      void request
        .then((saved) =>
          store(key, (prev) => ({
            ...prev,
            version: saved.version,
            base: saved.text,
            local: prev.text !== saved.text,
            other: undefined,
          }))
        )
        .catch(async (err) => {
          try {
            const latest = await call<Draft>('draft', { taskId });
            if (latest.version !== item.version) reconcile(latest);
            else fail(errorText(err));
          } catch {
            fail('Draft kept on this screen. Reconnect to sync.');
          }
        })
        .finally(() => writing.current.delete(key));
    }, 750);
    return () => clearTimeout(timer);
  }, [item, key, taskId, online, call, reconcile, fail, store]);
  const change = useCallback(
    (text: string) => store(key, (prev) => ({ ...prev, text, local: true })),
    [key, store]
  );
  function resolve(useRemote: boolean) {
    store(key, (prev) => ({
      ...prev,
      text: useRemote && prev.other ? prev.other.text : prev.text,
      other: undefined,
      local: !useRemote,
    }));
  }
  const forget = useCallback((id: string) => {
    update((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);
  async function sent() {
    forget(key);
    if (!taskId) return;
    const pending = writing.current.get(key);
    const saved = pending && (await pending);
    const result = await call<Draft>('saveDraft', { taskId, text: '', version: saved?.version ?? item.version });
    store(key, (prev) =>
      prev.local && prev.text !== item.text
        ? { ...prev, version: result.version, base: '' }
        : { ...result, base: '', loaded: true }
    );
  }
  return { text: item.text, conflict: item.other, change, resolve, forget, sent };
}

function notifyInbox() {
  const title = 'OpenDeskMate';
  const options = { body: 'There is a new update. Open your Inbox to review it.', tag: 'odm-status' };
  const fallback = () => {
    try {
      const notice = new Notification(title, options);
      notice.onclick = () => {
        notice.close();
        window.focus();
        window.dispatchEvent(new Event('odm-open-inbox'));
      };
    } catch {
      // Mobile browsers often support only service worker notifications.
    }
  };
  if (!navigator.serviceWorker?.getRegistration) return fallback();
  void navigator.serviceWorker
    .getRegistration('/web/')
    .then((worker) => (worker ? worker.showNotification(title, options) : fallback()))
    .catch(fallback);
}

// Only compare transitions in an existing authorised list. Signing in,
// changing agents or viewing an Incognito session cannot generate an alert.
export function useAlerts(
  items: Chat[],
  current: Chat | undefined,
  pending: Pending | undefined,
  enabled: Alert[]
) {
  const previous = useRef(new Map<string, string>());
  const requests = useRef(new Set<string>());
  useEffect(() => {
    const next = new Map<string, string>();
    const types = new Set<Alert>();
    for (const task of items) {
      if (task.privacyMode === 'incognito' || task.archived) continue;
      const before = previous.current.get(task.id);
      if (before && task.status !== before) {
        if (task.status === 'failed') types.add('failure');
        if (task.status === 'completed') types.add('completion');
      }
      // Questions and approvals share the same task status. Distinguish the
      // live requests, including a replacement while the task stays waiting.
      for (const alert of task.pendingAlerts ?? []) {
        const key = task.id + ':' + alert.key;
        if (before && !requests.current.has(key)) types.add(alert.kind);
        requests.current.add(key);
      }
      next.set(task.id, task.status);
    }
    previous.current = next;
    if (pending && current && !current.archived && current.privacyMode !== 'incognito') {
      for (const request of pending.requests) {
        const key = current.id + ':' + (request.alertKey ?? request.id);
        if (!requests.current.has(key)) types.add(request.type === 'question' ? 'question' : 'approval');
        requests.current.add(key);
      }
      if (pending.budget?.paused) {
        const id = 'allowance:' + current?.id + ':' + pending.budget.used;
        if (!requests.current.has(id)) types.add('allowance');
        requests.current.add(id);
      }
    }
    if (
      !enabled.some((type) => types.has(type)) ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    )
      return;
    notifyInbox();
  }, [items, current, pending, enabled]);
}
