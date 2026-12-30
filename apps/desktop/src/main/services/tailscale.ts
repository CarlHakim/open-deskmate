import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const TAILSCALE_CANDIDATES = [
  'tailscale',
  'tailscale.exe',
  'C:\\\\Program Files\\\\Tailscale\\\\tailscale.exe',
  'C:\\\\Program Files (x86)\\\\Tailscale\\\\tailscale.exe',
];

function parsePossiblyNoisyJsonObject(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
  }
  return JSON.parse(trimmed) as Record<string, unknown>;
}

async function runTailscale(args: string[], options?: { timeoutMs?: number; maxBuffer?: number }) {
  let lastError: unknown = null;
  for (const candidate of TAILSCALE_CANDIDATES) {
    try {
      return await execFileAsync(candidate, args, {
        windowsHide: true,
        timeout: options?.timeoutMs ?? 15_000,
        maxBuffer: options?.maxBuffer ?? 200_000,
      });
    } catch (err) {
      const error = err as NodeJS.ErrnoException;
      if (error.code === 'ENOENT') {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError ?? new Error('Tailscale binary not found');
}

export async function getTailnetHostname(): Promise<string | null> {
  try {
    const { stdout } = await runTailscale(['status', '--json'], { timeoutMs: 5000, maxBuffer: 400_000 });
    const parsed = stdout ? parsePossiblyNoisyJsonObject(stdout) : {};
    if (parsed.BackendState !== 'Running') return null;
    const self =
      typeof parsed.Self === 'object' && parsed.Self !== null
        ? (parsed.Self as Record<string, unknown>)
        : undefined;
    const dns = typeof self?.DNSName === 'string' ? (self.DNSName as string) : undefined;
    if (dns && self?.Online !== false && /^[a-z0-9][a-z0-9.-]*$/i.test(dns)) return dns.replace(/\.$/, '');
    return null;
  } catch {
    return null;
  }
}

// A global reset would also remove unrelated services. Only change the root
// HTTPS handler when the current target belongs to OpenDeskMate.
export function inspectExposure(snapshot: Record<string, unknown>, port: number): 'ours' | 'other' | 'free' {
  const tcp = (snapshot.TCP as Record<string, unknown> | undefined)?.['443'];
  const web = snapshot.Web as Record<string, { Handlers?: Record<string, { Proxy?: string }> }> | undefined;
  const servers = Object.entries(web || {}).filter(([host]) => host.endsWith(':443'));
  if (!servers.length) return tcp ? 'other' : 'free';
  if (servers.length !== 1) return 'other';
  const handlers = servers[0][1].Handlers || {};
  const proxy = handlers['/']?.Proxy?.replace(/\/$/, '');
  if (Object.keys(handlers).length !== 1) return 'other';
  return proxy === 'http://127.0.0.1:' + port || proxy === 'http://localhost:' + port ? 'ours' : 'other';
}

async function snapshot() {
  const { stdout } = await runTailscale(['serve', 'status', '--json']);
  return parsePossiblyNoisyJsonObject(stdout);
}

function isPublic(snapshot: Record<string, unknown>) {
  const permissions = snapshot.AllowFunnel as Record<string, boolean> | undefined;
  return Object.entries(permissions || {}).some(([host, enabled]) => host.endsWith(':443') && enabled === true);
}

async function setExposure(mode: 'serve' | 'funnel', port: number, enable: boolean) {
  const before = await snapshot();
  const state = inspectExposure(before, port);
  if (state === 'other')
    throw new Error('Tailscale HTTPS is already in use by another service. Its settings were left unchanged.');
  if (!enable && state !== 'ours') return;
  if (enable && mode === 'serve' && isPublic(before))
    throw Error('Tailscale still allows public access on HTTPS. Turn off Funnel before enabling private Serve.');
  await runTailscale([mode, '--bg', '--yes', '--https=443', String(port), ...(enable ? [] : ['off'])]);
  const after = await snapshot();
  const actual = inspectExposure(after, port);
  if (!enable && actual === 'ours')
    throw Error('Tailscale still forwards to OpenDeskMate. Check the connection on this PC.');
  if (enable && (actual !== 'ours' || isPublic(after) !== (mode === 'funnel')))
    throw Error(
      'Tailscale did not confirm the requested access mode. Check HTTPS sharing on this PC before using the address.'
    );
}

export async function enableTailscaleServe(port: number): Promise<void> {
  await setExposure('serve', port, true);
}

export async function disableTailscaleServe(port = 18888): Promise<void> {
  await setExposure('serve', port, false);
}

export async function enableTailscaleFunnel(port: number): Promise<void> {
  await setExposure('funnel', port, true);
}

export async function disableTailscaleFunnel(port = 18888): Promise<void> {
  await setExposure('funnel', port, false);
}
