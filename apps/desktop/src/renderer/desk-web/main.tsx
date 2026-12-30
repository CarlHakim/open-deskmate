import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ShieldCheck, ArrowRight, MonitorSmartphone } from 'lucide-react';
import { post, webCall, WebError, type WebSession } from './api';
import type { WebUpdate } from '@shared/types/desk-web';
import './browser-install';
import './pair.css';
import { WebBrand } from './WebBrand';

const Desk = lazy(() => import('./Desk').then((m) => ({ default: m.Desk })));
function App() {
  const [session, setSession] = useState<WebSession>();
  const [online, setOnline] = useState(false);
  const [revision, setRevision] = useState(0);
  const [agentRevision, setAgentRevision] = useState(0);
  const [check, setCheck] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const [inboxRequest, openInbox] = useState(0);
  const pendingInbox = useRef(window.location.hash === '#inbox');
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const result = await post<WebSession | { pending: true }>('session');
      if (sequence.current !== id) return;
      setRetry(false);
      if ('pending' in result) {
        setCheck((previous) => previous || 'Pending');
        return;
      }
      setSession(result);
      setCheck('');
      setError('');
      if (pendingInbox.current) {
        pendingInbox.current = false;
        if (window.location.hash === '#inbox') history.replaceState(null, '', location.pathname + location.search);
        openInbox((value) => value + 1);
      }
    } catch (e) {
      if (sequence.current !== id) return;
      if (e instanceof WebError && (e.status === 401 || e.status === 403)) {
        pendingInbox.current = false;
        openInbox(0);
        setRetry(false);
        setSession(undefined);
        setCheck('');
        if (e.status === 401) {
          setError('');
          return;
        }
      } else {
        setOnline(false);
        setRetry(true);
      }
      setError(e instanceof Error ? e.message : 'Could not reach the PC.');
    }
  }, []);
  useEffect(() => {
    const reset = () => {
      setSession(undefined);
      setOnline(false);
      pendingInbox.current = false;
      openInbox(0);
      void refresh();
    };
    const inbox = () => {
      pendingInbox.current = true;
      void refresh();
    };
    const receive = (event: MessageEvent) => {
      if (event.origin === location.origin && event.data?.type === 'odm-open-inbox') inbox();
    };
    window.addEventListener('odm-access-changed', reset);
    window.addEventListener('odm-open-inbox', inbox);
    navigator.serviceWorker?.addEventListener('message', receive);
    void refresh();
    return () => {
      window.removeEventListener('odm-access-changed', reset);
      window.removeEventListener('odm-open-inbox', inbox);
      navigator.serviceWorker?.removeEventListener('message', receive);
    };
  }, [refresh]);
  useEffect(() => {
    if (!check && !retry) return;
    // Let each response finish. Overlapping polls on a slow connection can
    // otherwise invalidate every response before pairing completes.
    let active = true;
    const poll = async () => {
      if (navigator.onLine && document.visibilityState === 'visible') await refresh();
      if (active) timer = setTimeout(poll, retry ? 6000 : 2000);
    };
    let timer = setTimeout(poll, retry ? 6000 : 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [check, retry, refresh]);
  useEffect(() => {
    if (!session) return;
    const stream = new EventSource('/web/events');
    const reset = () => window.dispatchEvent(new Event('odm-access-changed'));
    stream.onmessage = (event) => {
      setOnline(true);
      setRevision((n) => n + 1);
      try {
        const update: Partial<WebUpdate> = JSON.parse(event.data);
        if (typeof update.agentRevision === 'number' && Number.isSafeInteger(update.agentRevision)) {
          setAgentRevision(update.agentRevision);
        }
      } catch {
        // Older gateways can send a simple change notification.
      }
    };
    stream.addEventListener('revoked', reset);
    stream.onerror = () => {
      setOnline(false);
      if (stream.readyState === EventSource.CLOSED) void refresh();
    };
    const wake = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const lost = () => {
      sequence.current++;
      stream.close();
      setOnline(false);
      setRetry(true);
    };
    window.addEventListener('online', wake);
    window.addEventListener('offline', lost);
    document.addEventListener('visibilitychange', wake);
    let last = 0;
    const active = () => {
      if (Date.now() - last > 30000) {
        last = Date.now();
        void webCall('activity').catch(() => {});
      }
    };
    window.addEventListener('pointerdown', active);
    window.addEventListener('keydown', active);
    return () => {
      stream.close();
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', lost);
      window.removeEventListener('pointerdown', active);
      window.removeEventListener('keydown', active);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [session, refresh]);
  async function pair(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await post<{ check: string }>('pair', { code, name });
      setCheck(result.check);
      setCode('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to pair.');
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    try {
      await post('logout');
      sequence.current++;
      pendingInbox.current = false;
      openInbox(0);
      setRetry(false);
      setSession(undefined);
      setOnline(false);
    } catch {
      window.alert('The PC could not confirm sign-out. Revoke this device on the PC.');
    }
  }
  if (session)
    return (
      <Suspense fallback={<div className="odw-pair">Opening OpenDeskMate…</div>}>
        <Desk
          key={session.deviceId}
          call={webCall}
          session={session}
          revision={revision}
          agentRevision={agentRevision}
          inboxRequest={inboxRequest}
          online={online}
          logout={logout}
        />
      </Suspense>
    );
  return (
    <main className="odw-pair">
      <section>
        <header>
          <WebBrand />
          <small>Web</small>
        </header>
        {retry ? (
          <div aria-live="polite">
            <h1>Reconnecting to your PC</h1>
            <p>Check your connection and keep OpenDeskMate open on the PC. This page will retry automatically.</p>
            <button type="button" onClick={() => void refresh()}>
              Retry now
            </button>
          </div>
        ) : check ? (
          <div aria-live="polite">
            <ShieldCheck size={30} />
            <h1>Confirm on your PC</h1>
            <p>Check that the number matches, then choose the access you want to give this browser.</p>
            <strong>{check}</strong>
            <p>Waiting for approval from the desktop app…</p>
          </div>
        ) : (
          <form onSubmit={pair}>
            <MonitorSmartphone size={30} />
            <h1>Pair this device</h1>
            <p>
              On your PC, go to Settings → OpenDeskMate Web and choose{' '}
              <b>Pair a device</b>.
            </p>
            <label>
              Device name
              <input
                required
                autoComplete="off"
                placeholder="My phone"
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              One-time code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="8 digits"
                pattern="[0-9]{8}"
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
              />
            </label>
            <button type="submit" disabled={busy || code.length !== 8 || !name.trim()}>
              Continue <ArrowRight size={17} />
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>Keep your PC awake and OpenDeskMate running.</footer>
      </section>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
if ('serviceWorker' in navigator)
  void navigator.serviceWorker.register('/web/sw.js', { scope: '/web/' }).catch(() => {});
