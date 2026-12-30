import { useState, type ReactNode } from 'react';
import { Activity, ArrowRight, Cable, Check, CircleAlert, Copy, ExternalLink, Globe, History, Network, RefreshCw, ShieldCheck, Terminal } from 'lucide-react';
import type { GatewayRuntimeStatus } from '@accomplish/shared';
import { Button } from '@/components/ui/button';

type Props = {
  status: GatewayRuntimeStatus | null;
  configReady?: boolean;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onOpenWeb: () => void;
  onSavePort: (port: number) => Promise<void>;
  network: ReactNode;
  access: ReactNode;
  routes: ReactNode;
  sessions: ReactNode;
  runs: ReactNode;
  consolePanel: ReactNode;
};

const pages = [
  ['Network & access', Network],
  ['Routing', Cable],
  ['Sessions', History],
  ['Diagnostics', Activity],
  ['Security log', ShieldCheck],
  ['RPC console', Terminal],
] as const;
const card = 'min-w-0 space-y-3 rounded-xl border border-border bg-card p-4';

function activePort(status: GatewayRuntimeStatus) {
  try {
    return Number(new URL(status.localUrl).port) || undefined;
  } catch {
    return undefined;
  }
}

function PortSettings({ status, onSavePort }: Pick<Props, 'status' | 'onSavePort'>) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!status) return null;
  const livePort = activePort(status);
  const saved = status.configuredPort ?? livePort;
  if (!saved) return <p>Gateway port unavailable. Refresh the gateway status to try again.</p>;
  const value = draft ?? String(saved);
  const valid = /^\d+$/.test(value) && Number(value) >= 1024 && Number(value) <= 65535;
  const sharing = status.tailscaleMode !== 'off';
  const save = async () => {
    if (!valid || busy || sharing) return;
    setBusy(true);
    setError('');
    try {
      await onSavePort(Number(value));
      setDraft(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save the port.');
    } finally {
      setBusy(false);
    }
  };
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-xs">
        Gateway port
        <input type="number" min={1024} max={65535} value={value}
          aria-invalid={!valid} disabled={busy || sharing}
          onChange={event => { setDraft(event.target.value); setError(''); }}
          className="w-24 rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
      </label>
      <Button size="sm" variant="outline" type="button" disabled={busy || !valid || sharing || Number(value) === saved}
        onClick={() => void save()}>{busy ? 'Saving…' : 'Save port'}</Button>
      {livePort && saved !== livePort && <span role="status" className="text-xs text-amber-700 dark:text-amber-300">
        Restart OpenDeskMate to use port {saved}. {status.listening !== false && 'The current port is ' + livePort + '.'}
      </span>}
    </div>
    <p className="text-xs text-muted-foreground">
      {sharing && 'Turn off Tailscale sharing below before changing the port. '}
      Changes apply after restarting. Update local bookmarks, webhook clients and registered OAuth callback URLs if you change the port.
    </p>
    {!valid && <p role="alert" className="text-xs text-destructive">Choose a whole number from 1024 to 65535.</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}

function Diagnostics({ status }: Pick<Props, 'status'>) {
  if (!status) return <p>Gateway status is unavailable. Try refreshing.</p>;
  const exposed = status.bindHost === '0.0.0.0' || status.tailscaleMode !== 'off';
  const credential = status.authMode === 'token' ? status.tokenSet : status.passwordSet;
  const checks = [
    ['Listener', status.listening, status.listenerError || (status.listening
      ? 'Listening on ' + (status.bindHost === '0.0.0.0' ? 'all interfaces' : 'this computer') + (activePort(status) ? ' at port ' + activePort(status) : '') + '.'
      : 'The gateway is not listening. Check its address and port.')],
    ['API authentication', status.authMode === 'none' ? !exposed : credential, status.authMode === 'none'
      ? (exposed ? 'Network access has no API credential. Configure authentication under Network & access.' : 'No API credential required for local clients.')
      : credential ? 'The configured ' + status.authMode + ' is stored.' : 'Set a ' + status.authMode + ' under Network & access.'],
    ['Tailscale', !status.tailscaleError && (status.tailscaleMode === 'off' || !!status.tailscaleUrl),
      status.tailscaleError || (status.tailscaleMode === 'off' ? 'Sharing is off.' : status.tailscaleUrl
        ? (status.tailscaleMode === 'serve' ? 'Private Serve address available.' : 'Public Funnel address available.')
        : 'No HTTPS address available. Check Tailscale on this computer.')],
  ] as const;
  return <div className={card}>
    <h3 className="font-medium">Connection diagnostics</h3>
    {checks.map(([name, ok, text]) => <div key={name} className="flex gap-2">
      {ok ? <Check className="size-4 shrink-0 text-primary" aria-label="OK" /> :
        <CircleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-300" aria-label="Check required" />}
      <div className="min-w-0"><span className="font-medium">{name}</span>
        <p className="break-words text-xs text-muted-foreground">{text}</p></div>
    </div>)}
  </div>;
}

export function GatewaySettingsPanel(p: Props) {
  const [tab, select] = useState<string>(pages[0][0]);
  const entries = p.status?.securityEvents;
  return <div className="min-w-0 space-y-4 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-auto flex items-center gap-2 text-xs font-medium" role="status">
        <span className={'size-2 rounded-full ' + (p.status?.listening ? 'bg-primary' : 'bg-muted-foreground')} />
        {!p.status ? 'Checking gateway…' : p.status.listening ? 'Gateway listening' : 'Gateway unavailable'}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={p.onOpenWeb}><Globe/>OpenDeskMate Web</Button>
      <Button type="button" size="sm" variant="outline" disabled={p.loading} onClick={() => void p.onRefresh()}>
        <RefreshCw className={p.loading ? 'animate-spin' : ''}/>Refresh status
      </Button>
    </div>
    {p.error && <p className="text-xs text-destructive" role="alert">{p.error}</p>}
    {p.status?.listenerError && <p className="text-xs text-destructive" role="alert">{p.status.listenerError}</p>}
    <nav aria-label="Gateway views" className="flex flex-wrap gap-x-4 border-b border-border">
      {pages.map(([name, Icon]) => <button key={name} type="button" aria-pressed={tab === name}
        onClick={() => select(name)}
        className={'flex items-center gap-1.5 border-b-2 px-1 py-2 text-xs font-medium hover:text-primary ' +
          (tab === name ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')}>
        <Icon size={15}/>{name}</button>)}
    </nav>
    <fieldset hidden={tab !== 'Network & access'} disabled={!p.status || p.configReady === false} className="min-w-0 space-y-4">
      <div className={card}>
        <h3 className="font-medium">Network settings</h3>
        {p.network}
        <PortSettings status={p.status} onSavePort={p.onSavePort} />
      </div>
      <div className={card}>{p.access}</div>
    </fieldset>
    <div hidden={tab !== 'Routing'}>{p.routes}</div>
    <div hidden={tab !== 'Sessions'}>{p.sessions}</div>
    <div hidden={tab !== 'Diagnostics'} className="space-y-4"><Diagnostics status={p.status}/>{p.runs}</div>
    <div hidden={tab !== 'RPC console'}>{p.consolePanel}</div>
    {tab === 'Security log' && <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Recent security events</h3>
        <Button type="button" variant="ghost" size="sm" onClick={p.onOpenWeb}>Device activity <ArrowRight/></Button>
      </div>
      <p className="text-xs text-muted-foreground">Up to 100 recent gateway events from the local audit log. Repeated denials of the same kind appear once per minute. Refresh status to check for new events.</p>
      {!entries ? <p>Security log unavailable.</p> : !entries.length ? <p>No gateway events recorded yet.</p> :
        <ol className="max-h-96 divide-y divide-border overflow-auto">
          {entries.map(event => <li key={event.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className={event.status === 'success' ? '' : 'text-amber-700 dark:text-amber-300'}>{event.title}</span>
            <time className="ml-auto text-xs text-muted-foreground" dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleString()}</time>
          </li>)}
        </ol>}
    </div>}
  </div>;
}

export function WebhookEndpoints({ local, lan, remote, status, onConfigure, onOpen }: {
  local: string;
  lan: string[];
  remote: string | null;
  status: GatewayRuntimeStatus | null;
  onConfigure: () => void;
  onOpen: (url: string) => unknown;
}) {
  const [feedback, setFeedback] = useState('');
  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(label + ' copied.');
    } catch { setFeedback('Unable to copy. Select the address to copy it manually.'); }
  };
  const origins = [
    { label: 'This computer', url: local },
    ...lan.map(url => ({ label: 'Local network', url })),
    { label: status?.tailscaleMode === 'funnel' ? 'Public Funnel' : 'Tailscale', url: remote },
  ];
  return <div className={card}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">Webhook endpoints</h3>
      <Button type="button" variant="outline" size="sm" onClick={onConfigure}>Gateway &amp; Security <ArrowRight/></Button>
    </div>
    <p>Start an agent task by sending a JSON request to one of these addresses. Check the result in Run history.</p>
    <pre className="overflow-auto rounded-lg bg-muted p-3 text-xs">{'POST /tasks\nContent-Type: application/json\n\n{"prompt":"Summarise the latest project changes"}'}</pre>
    <p className="text-xs text-muted-foreground">
      {status?.authMode === 'token' ? 'Include your API token as a Bearer value in the Authorization header.' :
        status?.authMode === 'password' ? 'Include the gateway password in the X-OpenDeskmate-Password header.' :
          'Review API authentication before sharing access.'} Browser pairing is separate.
    </p>
    {status?.listening === false ? <p role="alert">{status.listenerError || 'Gateway unavailable.'}</p> :
      origins.map(({label,url}) => <div key={url || label} className="space-y-2 border-t border-border pt-3">
        <h4 className="text-xs font-medium text-muted-foreground">{label}</h4>
        {url ? <>
          <code className="block select-all break-all text-xs">{url}/tasks</code>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void copy(url + '/tasks', 'Endpoint')}><Copy/>Copy endpoint</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void copy(url, 'Base URL')}>Copy base URL</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpen(url)}><ExternalLink/>Open base URL</Button>
          </div>
        </> : <p className="text-xs text-muted-foreground">{label === 'This computer' ? 'Waiting for the local address.' : 'No remote address available.'}</p>}
      </div>)}
    <p role="status" className="text-xs text-primary">{feedback}</p>
  </div>;
}
