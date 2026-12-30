import { BrowserWindow, screen } from 'electron';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildDevProcessManager } from '../build-mode/dev-process-manager';
import type { WebContext } from './context';
import { watchPreviewOwner } from './preview-owner';

const exec = promisify(execFile);
type Target = NonNullable<ReturnType<typeof buildDevProcessManager.getPreviewTarget>>;
interface View {
  window: BrowserWindow;
  id: string;
  project: string;
  port: number;
  status: () => number;
  alive: () => boolean;
  verify: () => Promise<boolean>;
  close: () => void;
  touch: () => void;
  revision: number;
  jpeg?: Buffer;
  detailAfter?: number;
  detailCapture?: Promise<string | undefined>;
  activeUntil: number;
  wake?: () => void;
}
const views = new Map<string, View>();
const opening = new Set<string>();
const pageCaptures = new WeakSet<View>();

export function permittedURL(raw: string, port: number): boolean {
  try {
    const url = new URL(raw);
    return (
      !url.password &&
      !url.username &&
      url.hostname === '127.0.0.1' &&
      (url.protocol === 'http:' || url.protocol === 'ws:') &&
      url.port === String(port)
    );
  } catch {
    return false;
  }
}

const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const options = { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 };

export function listenerPid(rows: string, port: number): number | undefined {
  const owners = new Set<number>();
  for (const row of rows.split(/\r?\n/)) {
    const [proto, local, peer, , id] = row.trim().split(/\s+/);
    if (proto === 'TCP' && (local === '127.0.0.1:' + port || local === '0.0.0.0:' + port) && peer === '0.0.0.0:0')
      owners.add(Number(id));
  }
  const pid = [...owners][0];
  return owners.size === 1 && Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}

async function currentOwner(port: number) {
  const { stdout } = await exec(path.join(system, 'netstat.exe'), ['-ano', '-p', 'tcp'], options);
  return listenerPid(stdout, port);
}

async function verifyOwner(target: Target) {
  if (process.platform !== 'win32') throw Error('This preview requires a Windows host.');
  const owner = await currentOwner(target.port);
  if (!owner || !Number.isSafeInteger(target.pid))
    throw Error('No unique Windows listener found. Wait for the preview to start.');
  // Both parameters are validated numeric PIDs, never paths, logs or request text.
  const script = [
    '$ErrorActionPreference="Stop"',
    '$id=' + owner,
    '$latest=[DateTime]::MaxValue',
    'for ($i=0; $i -lt 32; $i++) {',
    ' $p=Get-CimInstance Win32_Process -Filter "ProcessId=$id"',
    ' if (!$p -or $p.CreationDate -gt $latest) { exit 1 }',
    ' if ($id -eq ' + target.pid + ') { Write-Output verified; exit 0 }',
    ' $latest=$p.CreationDate',
    ' $id=$p.ParentProcessId',
    '}',
    'exit 1',
  ].join('\n');
  const result = await exec(
    path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    options
  ).catch(() => undefined);
  if (result?.stdout.trim() !== 'verified')
    throw Error('The active project does not own this port. Preview blocked.');
  return owner;
}

export function closePreview(device: string) {
  views.get(device)?.close();
}

// A check must never navigate, close or type into a user's active form.
export async function captureProjectCheck(ctx: WebContext, project: string, root: string, agent: string) {
  ctx.require('trusted', 'execute', 'preview');
  const check = { ...ctx, deviceId: ctx.deviceId + ':check' };
  const { id } = await openPreview(check, project, root, agent, 1280, 800);
  try {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const view = views.get(check.deviceId);
    if (!view || view.id !== id || !(await view.verify())) throw Error('The project changed during verification.');
    const wc = view.window.webContents;
    const image = await wc.capturePage();
    if (image.isEmpty() || !(await view.verify()) || !permittedURL(wc.getURL(), view.port))
      throw Error('Could not verify the project screenshot.');
    return { status: view.status(), png: image.toPNG() };
  } finally {
    closePreview(check.deviceId);
  }
}

export async function openPreview(
  ctx: WebContext,
  project: string,
  root: string,
  agent: string,
  width: number,
  height: number
) {
  if (opening.has(ctx.deviceId)) throw Error('A preview is already opening.');
  opening.add(ctx.deviceId);
  try {
    const target = buildDevProcessManager.getPreviewTarget(agent);
    if (!target || path.relative(root, target.root)) throw Error('Start this project’s preview first.');
    const { port, child } = target;
    const owner = await verifyOwner(target);
    const valid = () => {
      const current = buildDevProcessManager.getPreviewTarget(agent);
      return (
        ctx.active() && current?.child === child && current.port === port && !path.relative(root, current.root)
      );
    };
    if (!valid()) throw Error('This project stopped or your access changed.');
    closePreview(ctx.deviceId);
    const id = randomUUID();
    const window = new BrowserWindow({
      show: false,
      width,
      height,
      useContentSize: true,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        partition: 'web-project-' + id,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        backgroundThrottling: false,
        offscreen: true,
        disableDialogs: true,
        disableBlinkFeatures: 'WebRTC,FileSystemAccess,WebUSB,WebBluetooth',
      },
    });
    const wc = window.webContents;
    const session = wc.session;
    const listener = watchPreviewOwner(port, owner, async () => (await currentOwner(port)) === owner);
    let lastUse = Date.now();
    let pending: Promise<boolean> | undefined;
    const alive = () => !window.isDestroyed() && views.get(ctx.deviceId)?.id === id && valid();
    const close = () => {
      listener.stop();
      clearInterval(timer);
      child.off('exit', close);
      const current = views.get(ctx.deviceId);
      if (current?.id === id) {
        views.delete(ctx.deviceId);
        current.wake?.();
      }
      if (!window.isDestroyed()) window.destroy();
      void session.clearStorageData().catch(() => {});
    };
    const verify = () => {
      if (!alive()) return Promise.resolve(false);
      return (pending ??= listener
        .check()
        .then((matched) => matched && alive())
        .catch(() => false)
        .finally(() => {
          pending = undefined;
        }));
    };
    const timer = setInterval(() => {
      if (!alive() || Date.now() - lastUse > 90000) close();
    }, 1000);
    child.once('exit', close);
    let response = 0;
    views.set(ctx.deviceId, {
      id,
      project,
      port,
      revision: 0,
      activeUntil: 0,
      status: () => response,
      window,
      alive,
      verify,
      close,
      touch: () => {
        lastUse = Date.now();
      },
    });
    const deadline = setTimeout(close, 20000);
    try {
      // Windows can clamp the initial offscreen window to the monitor's work
      // area. Restore the selected viewport before the project's first layout.
      const [initialWidth, initialHeight] = window.getContentSize();
      if (initialWidth !== width || initialHeight !== height) window.setContentSize(width, height);
      session.setPermissionCheckHandler(() => false);
      session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
      session.on('will-download', (event) => event.preventDefault());
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-attach-webview', (event) => event.preventDefault());
      // Initialise the offscreen renderer before waiting for DevTools replies.
      // No project document is loaded until all restrictions are in place.
      await wc.loadURL('about:blank');
      wc.on('did-navigate', (_event, url, status) => {
        response = permittedURL(url, port) ? status : 0;
      });
      wc.on('will-navigate', (event, url) => {
        if (!permittedURL(url, port)) event.preventDefault();
      });
      wc.on('will-redirect', (event, url) => {
        if (!permittedURL(url, port)) event.preventDefault();
      });
      session.webRequest.onBeforeRequest((request, done) => {
        if (!permittedURL(request.url, port)) {
          done({ cancel: true });
          return;
        }
        void verify().then((ok) => {
          done({ cancel: !ok });
          if (!ok) close();
        });
      });
      // Keep native dialogs and focus on the PC untouched, dispatch input only
      // via the private offscreen page's DevTools session.
      wc.debugger.attach('1.3');
      await wc.debugger.sendCommand('Page.enable');
      await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true });
      await wc.loadURL('http://127.0.0.1:' + port + '/');
      if (!alive() || !permittedURL(wc.getURL(), port)) throw Error();
      return { id, stream: true };
    } catch (cause) {
      close();
      throw Error('Preview could not be opened safely. Check the runtime on the PC.', { cause });
    } finally {
      clearTimeout(deadline);
    }
  } finally {
    opening.delete(ctx.deviceId);
  }
}

// A single stream can be woken by an input arriving on a different HTTP
// connection. Keep a second, short burst for the renderer's next paints.
export function nextPreviewFrame(device: string, id: string, last: number, low: boolean, signal: AbortSignal) {
  const view = views.get(device);
  if (!view || view.id !== id || !view.alive() || signal.aborted) return Promise.resolve(false);
  const period = low ? 145 : 55;
  const now = Date.now();
  const active = view.activeUntil > now;
  const delay = Math.max(0, last + (active ? period : low ? 3000 : 500) - now);
  return new Promise<boolean>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      if (view.wake === wake) view.wake = undefined;
      signal.removeEventListener('abort', finish);
      resolve(!signal.aborted && view.alive());
    };
    const wake = () => {
      if (view.wake === wake) view.wake = undefined;
      clearTimeout(timer);
      timer = setTimeout(finish, Math.max(0, last + period - Date.now()));
    };
    let timer = setTimeout(finish, delay);
    if (!active) view.wake = wake;
    signal.addEventListener('abort', finish, { once: true });
  });
}

function interactive(view: View) {
  view.activeUntil = Date.now() + 850;
  view.wake?.();
}

const keys = new Set([
  'Tab',
  'Backspace',
  'Delete',
  'Enter',
  'Escape',
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);
function layout(size: unknown): [number, number] {
  if (size === 'phone') return [390, 844];
  if (size === 'tablet') return [820, 1024];
  if (!size || size === 'desktop') return [1280, 800];
  throw Error('Choose a preview size.');
}

// Only the already isolated, verified project target is captured. Never take
// a device-supplied DevTools target, clipping rectangle or capture command.
function checkCaptureSize(width: number, height: number) {
  if (!(width > 0 && height > 0 && width <= 8192 && height <= 16384 && width * height <= 12000000))
    throw Error('Page too large for full capture. Use Screenshot to save the visible area instead.');
}

// Rerender a settled viewport at higher pixel density. The browser only
// selects a layout, never a clip rectangle, scale, URL or DevTools command.
// The live JPEG stays visible if Chromium cannot produce the extra detail.
async function captureDetail(view: View): Promise<string | undefined> {
  const wc = view.window.webContents;
  const [width, height] = view.window.getContentSize();
  const density = width <= 390 ? 2 : 1.5;
  const scale = density / screen.getDisplayMatching(view.window.getBounds()).scaleFactor;
  if (!(scale > 0 && scale <= 2 && width * height * density ** 2 <= 2_400_000)) return;
  const { cssVisualViewport: viewport } = await wc.debugger.sendCommand('Page.getLayoutMetrics');
  if (!Number.isFinite(viewport?.pageX) || !Number.isFinite(viewport?.pageY)) return;
  if (!view.alive() || !permittedURL(wc.getURL(), view.port) || Date.now() < view.activeUntil) return;
  const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', {
    format: 'jpeg',
    quality: 95,
    fromSurface: true,
    captureBeyondViewport: false,
    clip: { x: viewport.pageX, y: viewport.pageY, width, height, scale },
  });
  if (typeof data === 'string' && data.startsWith('/9j/') && data.length <= 2 * 1024 * 1024) return data;
}

async function captureFullPage(view: View, ctx: WebContext) {
  if (view.detailCapture) await view.detailCapture;
  if (pageCaptures.has(view)) throw Error('A full-page capture is already in progress.');
  pageCaptures.add(view);
  try {
    const wc = view.window.webContents;
    const metrics = await wc.debugger.sendCommand('Page.getLayoutMetrics');
    const width = Math.ceil(metrics.cssContentSize?.width);
    const height = Math.ceil(metrics.cssContentSize?.height);
    checkCaptureSize(
      Math.max(width, Number(metrics.contentSize?.width ?? width)),
      Math.max(height, Number(metrics.contentSize?.height ?? height))
    );
    if (!ctx.active() || !view.alive() || !permittedURL(wc.getURL(), view.port))
      throw Error('The preview closed before capture.');
    const result = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    if (!(await view.verify()) || !ctx.active() || !permittedURL(wc.getURL(), view.port))
      throw Error('The preview changed during capture. Reopen this project.');
    ctx.require('preview');
    if (
      typeof result.data !== 'string' ||
      !result.data.startsWith('iVBORw0KGgo') ||
      result.data.length < 32 ||
      result.data.length > 16 * 1024 * 1024
    )
      throw Error('Could not capture this page within 12 MB. Try the visible area instead.');
    // Page zoom and display scaling may make physical dimensions larger than CSS dimensions.
    const header = Buffer.from(result.data.slice(0, 32), 'base64');
    checkCaptureSize(header.readUInt32BE(16), header.readUInt32BE(20));
    return { data: 'data:image/png;base64,' + result.data };
  } finally {
    pageCaptures.delete(view);
  }
}
export async function previewTools(
  ctx: WebContext,
  project: string,
  root: string,
  agent: string,
  op: string,
  data: Record<string, unknown>
) {
  ctx.require('preview');
  if (op === 'previewOpen') {
    return openPreview(ctx, project, root, agent, ...layout(data.size));
  }
  const view = views.get(ctx.deviceId);
  if (!view || view.id !== data.id || view.project !== project) throw Error('Reopen this project’s view.');
  if (op === 'previewClose') {
    view.close();
    return true;
  }
  if (!(await view.verify())) {
    view.close();
    throw Error('The project changed. Reopen its preview.');
  }
  view.touch();
  const wc = view.window.webContents;
  if (!permittedURL(wc.getURL(), view.port)) {
    view.close();
    throw Error('Preview left the approved project.');
  }
  if (op === 'previewResize') {
    view.window.setContentSize(...layout(data.size));
    view.jpeg = undefined;
    interactive(view);
    return true;
  }
  if (op === 'frame') {
    if (data.fullPage === true && data.screenshot === true) return captureFullPage(view, ctx);
    const full = data.screenshot === true;
    const image = await wc.capturePage();
    if (
      image.isEmpty() ||
      (full && !(await view.verify())) ||
      !ctx.active() ||
      !view.alive() ||
      !permittedURL(wc.getURL(), view.port)
    )
      throw Error('Preview unavailable.');
    ctx.require('preview');
    const live = !full && data.live === true;
    const moving = live && Date.now() < view.activeUntil;
    const cap = data.lowData ? 640 : moving ? 960 : 1280;
    const src = !full && image.getSize().width > cap ? image.resize({ width: cap }) : image;
    const bytes = full ? src.toPNG() : src.toJPEG(data.lowData ? 43 : moving ? 63 : 88);
    if (live) {
      // Only suppress a frame this same view has already delivered. No
      // permission or ownership decision is cached with the pixels.
      if (!view.jpeg?.equals(bytes)) {
        view.jpeg = bytes;
        ++view.revision;
      } else if (data.since === view.revision) {
        // One refinement per still image. Continuous input, animations and
        // low-data clients stay on the lightweight capture path.
        if (
          !moving &&
          !data.lowData &&
          view.detailAfter &&
          Date.now() >= view.detailAfter &&
          !pageCaptures.has(view) &&
          !view.detailCapture
        ) {
          view.detailAfter = undefined;
          const revision = view.revision;
          view.detailCapture = captureDetail(view).catch(() => undefined);
          const detail = await view.detailCapture;
          view.detailCapture = undefined;
          if (!(await view.verify()) || !ctx.active() || !permittedURL(wc.getURL(), view.port))
            throw Error('Preview unavailable.');
          ctx.require('preview');
          // A resize or another request may have advanced the stream while
          // Chromium was drawing. Only acknowledge the revision actually seen.
          if (view.revision !== revision || (view.jpeg !== undefined && !view.jpeg.equals(bytes))) {
            return { unchanged: true, revision };
          }
          if (detail && view.jpeg && Date.now() >= view.activeUntil) {
            return { data: 'data:image/jpeg;base64,' + detail, revision: ++view.revision };
          }
        }
        return { unchanged: true, revision: view.revision };
      }
      view.detailAfter = moving || data.lowData ? undefined : Date.now() + 400;
      return { data: 'data:image/jpeg;base64,' + bytes.toString('base64'), revision: view.revision };
    }
    return { data: 'data:image/' + (full ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64') };
  }
  ctx.require('input');
  if (op !== 'previewInput') throw Error('Unknown preview action.');
  const [width, height] = view.window.getContentSize();
  const point = (n: unknown, length: number) => {
    if (typeof n !== 'number' || !(n >= 0 && n <= 1)) throw Error('Choose a point in the preview.');
    return Math.min(length - 1, Math.floor(n * length));
  };
  const send = async (command: string, payload: Record<string, unknown>) => {
    if (!ctx.active() || !view.alive()) throw Error('Preview closed.');
    await wc.debugger.sendCommand('Input.' + command, payload);
  };
  if (data.kind === 'text' && typeof data.value === 'string' && data.value.length <= 2048) {
    await send('insertText', { text: data.value });
  } else if (data.kind === 'key') {
    if (typeof data.value !== 'string' || !keys.has(data.value)) throw Error('Unsupported key.');
    const key = data.value;
    const code = (
      {
        Tab: 9,
        Backspace: 8,
        Delete: 46,
        Enter: 13,
        Escape: 27,
        ArrowDown: 40,
        ArrowUp: 38,
        ArrowLeft: 37,
        ArrowRight: 39,
        Home: 36,
        End: 35,
      } as Record<string, number>
    )[key];
    for (const type of ['keyDown', 'keyUp'])
      await send('dispatchKeyEvent', {
        type,
        key,
        code: key,
        modifiers: key === 'Tab' && data.reverse === true ? 8 : 0,
        windowsVirtualKeyCode: code,
        text: key === 'Enter' && type === 'keyDown' ? '\r' : undefined,
      });
  } else {
    const pos = { x: point(data.x, width), y: point(data.y, height) };
    if (data.kind === 'tap') {
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('dispatchMouseEvent', { ...pos, type, button: 'left', clickCount: 1 });
    } else if (data.kind === 'scroll' && typeof data.delta === 'number' && Number.isFinite(data.delta)) {
      await send('dispatchMouseEvent', {
        ...pos,
        type: 'mouseWheel',
        deltaX: 0,
        deltaY: Math.max(-1000, Math.min(1000, data.delta)),
      });
    } else throw Error('Unsupported input.');
  }
  interactive(view);
  return true;
}
