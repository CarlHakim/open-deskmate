import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { registry } from './registry';
import { stringField } from './context';
import { watchWeb, currentRevision, currentAgentRevision, onDeviceClosed, invalidateDevice } from './events';
import { webProfiles, type WebRequest, type WebUpdate } from '@shared/types/desk-web';

const mime: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml',
  png: 'image/png',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};
const cookie = 'odm_web';
function sessionToken(req: IncomingMessage) {
  return (
    req.headers.cookie
      ?.split(/;\s*/)
      .find((c) => c.startsWith(cookie + '='))
      ?.slice(cookie.length + 1) || ''
  );
}

// The original client can select arbitrary PC workspaces. It cannot safely
// represent a partial grant. Keep its browser session on the PC and under /web/.
export function allowClassic(req: IncomingMessage, local: boolean) {
  if (!local || req.headers['x-odm-web'] !== '1' || req.headers['sec-fetch-site'] !== 'same-origin') return false;
  const origin = allowedOrigin(req, true, null);
  if (!origin || ((req.method !== 'GET' || req.headers.origin) && req.headers.origin !== origin)) return false;
  const device = registry().lookup(sessionToken(req));
  return (
    !!device && device.projects.includes('*') && webProfiles.Trusted.every((grant) => device.grants.includes(grant))
  );
}
function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data ?? null));
}
const counters = new Map<string, { count: number; until: number }>();
function limited(key: string, limit: number) {
  const now = Date.now();
  const existing = counters.get(key);
  if (existing && existing.until > now) return ++existing.count > limit;
  if (counters.size >= 512) for (const [k, c] of counters) if (c.until <= now) counters.delete(k);
  if (counters.size >= 512) return true;
  counters.set(key, { count: 1, until: now + 60000 });
  return false;
}
async function body(req: IncomingMessage, max: number): Promise<WebRequest> {
  if (req.headers['content-type'] !== 'application/json' || req.headers['x-odm-web'] !== '1')
    throw new Error('Invalid browser request.');
  if (Number(req.headers['content-length']) > max) throw new Error('Upload too large.');
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const part of req) {
    total += part.length;
    if (total > max) throw new Error('Upload too large.');
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function asset(res: ServerResponse, route: string) {
  if (route === '/web') {
    res.writeHead(308, { Location: '/web/' });
    res.end();
    return;
  }
  const file = route === '/web/' ? 'index.html' : route.slice(5);
  const type = mime[path.extname(file).slice(1)];
  if (!type || !/^(?:index\.html|sw\.js|manifest\.webmanifest|assets\/[\w.-]+)$/.test(file))
    return send(res, 404, { error: 'Page unavailable.' });
  const base = path.join(process.env.APP_ROOT || app.getAppPath(), 'dist', 'web');
  const stream = fs.createReadStream(path.join(base, file));
  stream.once('error', () => {
    if (!res.headersSent)
      send(res, 404, { error: 'Web files unavailable. Rebuild the browser interface on the PC.' });
    else res.end();
  });
  stream.once('open', () => {
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': file.startsWith('assets/') ? 'public,max-age=31536000,immutable' : 'no-cache',
    });
    stream.pipe(res);
  });
}

const streams = new Map<string, Set<ServerResponse>>();
function stream(req: IncomingMessage, res: ServerResponse, token: string, deviceId: string) {
  const live = streams.get(deviceId) ?? new Set();
  if (live.size >= 8) return send(res, 429, { error: 'Close an unused tab and try again.' });
  live.add(res);
  streams.set(deviceId, live);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
  });
  const write = (revision: number) => {
    const update: WebUpdate = { revision, agentRevision: currentAgentRevision() };
    res.write('id: ' + revision + '\ndata: ' + JSON.stringify(update) + '\n\n');
  };
  write(currentRevision());
  const unwatch = watchWeb(write);
  const stop = onDeviceClosed((id) => {
    if (id === deviceId) {
      res.write('event: revoked\ndata: {}\n\n');
      res.end();
    }
  });
  const heartbeat = setInterval(() => {
    try {
      if (!registry().lookup(token)) {
        invalidateDevice(deviceId);
        return;
      }
      res.write(': heartbeat\n\n');
    } catch {
      res.end();
    }
  }, 15000);
  res.once('close', () => {
    clearInterval(heartbeat);
    unwatch();
    stop();
    live.delete(res);
    if (!live.size) streams.delete(deviceId);
  });
}

// Trust only a direct loopback request or the configured HTTPS host on the local Tailscale proxy.
export function allowedOrigin(req: IncomingMessage, local: boolean, tailnet: string | null) {
  const host = req.headers.host?.toLowerCase();
  const port = req.socket.localPort || 18888;
  if (local && ['localhost', '127.0.0.1', '[::1]'].some((name) => host === name + ':' + port))
    return 'http://' + host;
  const remote = req.socket.remoteAddress;
  if (!tailnet || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote || '')) return null;
  const name = tailnet.toLowerCase();
  if ((req.headers['x-forwarded-host'] ?? host) !== name || req.headers['x-forwarded-proto'] !== 'https')
    return null;
  return 'https://' + name;
}

export async function handleWeb(
  req: IncomingMessage,
  res: ServerResponse,
  route: string,
  local: boolean,
  tailnet: string | null
) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
  );
  try {
    const origin = allowedOrigin(req, local, tailnet);
    if (
      !origin ||
      (req.headers.origin && req.headers.origin !== origin) ||
      (req.method === 'POST' && req.headers.origin !== origin)
    )
      return send(res, 403, { error: 'Open the local or secure address shown on your PC.' });
    const devices = registry();
    if (!devices.enabled)
      return send(res, 403, { error: 'Enable OpenDeskMate Web in Gateway settings on the PC.' });
    const token = sessionToken(req);
    const setToken = (value: string) =>
      res.setHeader(
        'Set-Cookie',
        cookie +
          '=' +
          value +
          '; Path=/web/; HttpOnly; SameSite=Strict; Max-Age=' +
          (value ? 90 * 86400 : 0) +
          (local ? '' : '; Secure')
      );
    if (req.method === 'GET' && route !== '/web/events') return asset(res, route);
    if (route === '/web/pair' && req.method === 'POST') {
      if (limited('pair', 20)) return send(res, 429, { error: 'Please wait a minute and try again.' });
      const { input } = await body(req, 2048);
      const pending = devices.pair(stringField(input.code, 8), stringField(input.name, 60));
      setToken(pending.token);
      return send(res, 200, { check: pending.check });
    }
    const device = devices.lookup(token);
    if (!device) {
      if (route === '/web/session' && devices.pending(token)) return send(res, 202, { pending: true });
      return send(res, 401, { error: 'Pair this browser with your PC to continue.' });
    }
    if (limited(device.deviceId, 2400))
      return send(res, 429, { error: 'Too many requests. Please wait a moment.' });
    if (route === '/web/events' && req.method === 'GET') return stream(req, res, token, device.deviceId);
    if (req.method !== 'POST') return send(res, 405, { error: 'Method unavailable.' });
    if (route === '/web/session')
      return send(res, 200, {
        deviceId: device.deviceId,
        name: device.name,
        profile: device.profile,
        grants: device.grants,
      });
    if (route === '/web/logout') {
      devices.admin({ op: 'revoke', id: device.deviceId }, []);
      setToken('');
      return send(res, 200, { ok: true });
    }
    if (route !== '/web/request') return send(res, 404, { error: 'Unknown route.' });
    const data = await body(req, 34 * 1024 * 1024);
    const { dispatch, ActionConflict } = await import('./dispatch');
    try {
      if (data.op === 'tools.frame' && req.headers.accept === 'application/x-ndjson') {
        const { streamPreview } = await import('./preview-stream');
        const id = stringField(data.input?.id, 64);
        const project = stringField(data.input?.project);
        const lowData = data.input.lowData === true;
        await streamPreview(
          res,
          device.deviceId,
          id,
          lowData,
          () => devices.active(device),
          (since) =>
            dispatch(device, {
              op: 'tools.frame',
              id: data.id,
              input: { project, id, lowData, live: true, since },
            })
        );
        return;
      }
      const result = await dispatch(device, data);
      if (!devices.active(device)) return send(res, 401, { error: 'Access changed.' });
      send(res, 200, result);
    } catch (err) {
      if (err instanceof ActionConflict) return send(res, 409, { error: err.message });
      throw err;
    }
  } catch (err) {
    const message =
      err instanceof Error && !(err instanceof SyntaxError) ? err.message : 'Check the request and try again.';
    const safe = message
      .replace(/(?:[A-Z]:[\\/]|\\\\)[^\r\n]+/gi, '[PC path]')
      .replace(/(token|password|authorization|api[_-]?key)\s*[:=]\s*\S+/gi, '[private]');
    if (!res.headersSent) send(res, 400, { error: safe.slice(0, 500) });
    else res.end();
  }
}
