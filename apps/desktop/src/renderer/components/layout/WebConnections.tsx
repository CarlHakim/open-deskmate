import { useId, useState } from 'react';
import { ArrowUpRight, Copy, ExternalLink, Globe2, Monitor, QrCode, RefreshCw, Smartphone } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { GatewayRuntimeStatus } from '@shared/types/gateway';
import { Button } from '../ui/button';

export interface WebConnectionProps {
  localUrl: string;
  remoteUrl?: string | null;
  gatewayStatus?: GatewayRuntimeStatus | null;
  onOpen: (url: string) => unknown;
  onOpenGateway?: () => void;
  onRefreshGateway?: () => Promise<void>;
}

// Use only the origin supplied by the gateway. Never forward a token, a pairing
// code, an arbitrary endpoint or a fragment to the clipboard, browser or QR.
function webAddress(base: string | null | undefined, remote: boolean) {
  if (!base || base.length > 512) return;
  try {
    const url = new URL(base);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return;
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (remote ? loopback || url.protocol !== 'https:' : !loopback || !['http:', 'https:'].includes(url.protocol))
      return;
    return url.origin + '/web/';
  } catch {
    return;
  }
}

function Address({
  label,
  url,
  remote,
  onOpen,
}: Pick<WebConnectionProps, 'onOpen'> & {
  label: string;
  url: string;
  remote?: boolean;
}) {
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('Address copied.');
    } catch {
      setFeedback('Select and copy the address manually.');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {remote ? <Smartphone size={17} aria-hidden /> : <Monitor size={17} aria-hidden />}
      <div className="min-w-0 flex-[1_1_12rem]">
        <div className="text-sm font-medium">{label}</div>
        <code className="select-all break-all text-xs text-muted-foreground">{url}</code>
        {feedback && (
          <span className="block text-xs text-primary" aria-live="polite">
            {feedback}
          </span>
        )}
      </div>
      <div className="ml-auto flex gap-1">
        <Button size="sm" variant="ghost" aria-label={'Copy ' + label + ' address'} onClick={copy}>
          <Copy /> Copy
        </Button>
        <Button size="sm" variant="outline" aria-label={'Open ' + label + ' address'} onClick={() => onOpen(url)}>
          <ExternalLink /> Open
        </Button>
      </div>
    </div>
  );
}

export function WebConnections({
  localUrl,
  remoteUrl,
  gatewayStatus,
  onOpen,
  onOpenGateway,
  enabled,
  busy,
  pairing,
  onToggle,
  onRefresh,
}: WebConnectionProps & {
  enabled?: boolean;
  busy: boolean;
  pairing: boolean;
  onToggle: () => void;
  onRefresh: () => Promise<void>;
}) {
  const qrId = useId();
  const [showQr, setShowQr] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const stopped = gatewayStatus?.listening === false;
  const mode = gatewayStatus?.tailscaleMode;
  const local = webAddress(gatewayStatus?.localUrl ?? localUrl, false);
  const remote =
    !stopped && mode !== 'off' && !gatewayStatus?.tailscaleError
      ? webAddress(gatewayStatus ? gatewayStatus.tailscaleUrl : remoteUrl, true)
      : undefined;
  const shared = mode === 'funnel';
  const endpoint = stopped
    ? 'The gateway is offline. Check Gateway & Security, then refresh Web status.'
    : remote
      ? shared
        ? 'Tailscale Funnel configured'
        : mode === 'serve'
          ? 'Tailscale Serve configured'
          : 'Remote address available'
      : gatewayStatus?.tailscaleError || (mode && mode !== 'off')
        ? 'Remote address unavailable. Check Tailscale on this PC, then refresh Web status.'
        : 'No remote address. Set up Tailscale Serve for private access from another device.';
  return (
    <section aria-label="Web access" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Globe2 size={18} className="text-primary" aria-hidden />
        <h3 className="font-semibold">Browser access</h3>
        <span
          className={
            'rounded-full px-2 py-0.5 text-xs font-medium ' +
            (enabled ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')
          }
        >
          {enabled === undefined ? 'Checking…' : enabled ? 'Enabled' : 'Off'}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh Web status"
            disabled={busy || refreshing}
            onClick={async () => {
              setRefreshing(true);
              try {
                await onRefresh();
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw className={refreshing ? 'animate-spin' : ''} />
          </Button>
          <Button
            variant={enabled ? 'outline' : 'default'}
            size="sm"
            disabled={enabled === undefined || busy}
            onClick={onToggle}
          >
            {enabled ? 'Disable and revoke all' : 'Enable preview'}
          </Button>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {enabled
          ? 'Keep OpenDeskMate running on this PC while you use the Web preview. Each new browser needs your approval.'
          : 'Use your PC’s agents from a paired computer, tablet or phone. Enabling the preview does not turn on internet sharing.'}
      </p>
      {enabled && !stopped && (
        <div className="space-y-3 border-y border-border py-3">
          {local ? (
            <Address key={local} label="This PC" url={local} onOpen={onOpen} />
          ) : (
            <p className="text-xs text-muted-foreground">
              Local address unavailable. Refresh Web status to try again.
            </p>
          )}
          {remote && (
            <Address
              key={remote}
              label={
                shared ? 'Public sign-in page' : mode === 'serve' ? 'Private Tailscale network' : 'Remote device'
              }
              url={remote}
              remote
              onOpen={onOpen}
            />
          )}
          {remote && shared && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Tailscale Funnel makes the sign-in page public. Only approved browsers can use the app.
            </p>
          )}
          {remote && (
            <div className="space-y-2">
              {!pairing && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-expanded={showQr}
                  aria-controls={qrId}
                  onClick={() => setShowQr(!showQr)}
                >
                  <QrCode /> {showQr ? 'Hide QR code' : 'Show QR code'}
                </Button>
              )}
              {(showQr || pairing) && (
                <div id={qrId} className="flex flex-wrap items-center gap-4 rounded-lg bg-muted/40 p-3">
                  <QRCodeSVG
                    value={remote}
                    size={160}
                    marginSize={4}
                    level="M"
                    role="img"
                    aria-label="QR code for the OpenDeskMate Web address"
                    className="max-w-full rounded-lg"
                  />
                  <div className="min-w-0 flex-[1_1_12rem] space-y-1 text-xs leading-relaxed">
                    <strong className="text-sm">Open on a phone or tablet</strong>
                    <p>
                      {mode === 'serve' && 'Connect the device to the same Tailscale network. '}Scan the QR code
                      with its camera. The code only opens the Web address.
                    </p>
                    <p className="text-muted-foreground">
                      {pairing
                        ? 'Enter the one-time code below in your browser.'
                        : 'For a new browser, choose Pair a device below and enter the one-time code in the browser.'}{' '}
                      Check that the numbers match before approving access on this PC.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="min-w-0 flex-[1_1_12rem] text-muted-foreground">
          {gatewayStatus?.listening && <strong className="text-foreground">Gateway listening · </strong>}
          {endpoint}
        </div>
        {onOpenGateway && (
          <Button size="sm" variant="link" className="h-auto px-0 text-xs" onClick={onOpenGateway}>
            Gateway &amp; Security <ArrowUpRight />
          </Button>
        )}
      </div>
      <details className="text-xs text-muted-foreground" open={enabled === false}>
        <summary className="cursor-pointer">How this affects classic WebChat and webhooks</summary>
        <p className="mt-1 leading-relaxed">
          While the preview is enabled, classic WebChat requires full Trusted access on this PC and automation
          clients need a gateway token or password. Enabling it ends existing remote WebChat sign-ins. Disabling it
          restores local WebChat and revokes paired browsers. Previous remote WebChat sign-ins stay disabled.
        </p>
      </details>
    </section>
  );
}
