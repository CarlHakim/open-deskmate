import { app, BrowserWindow, nativeImage } from 'electron';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import type { ServerResponse } from 'node:http';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { captureProjectCheck, closePreview, previewTools } from '@main/services/desk-web/tools-preview';
import { streamPreview } from '@main/services/desk-web/preview-stream';
import { invalidateDevice } from '@main/services/desk-web/events';
import type { WebContext } from '@main/services/desk-web/context';

// No real profiles, provider credentials, desktop renderer or non-loopback services.
app.setPath('userData', process.cwd());
app.commandLine.appendSwitch('disable-background-networking');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

// Inspect the actual JPEG delivered by the preview RPC. Comparing all bytes
// would pass even with a stationary page when the text caret blinks.
function marker(data: string, x: number, y: number) {
  const image = nativeImage.createFromDataURL(data);
  const { width, height } = image.getSize();
  assert.ok(width > 0 && height > 0, 'Expected a non-empty preview frame');
  const offset = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
  const bytes = image.toBitmap();
  const green = bytes[offset + 1],
    red = bytes[offset + 2]; // Windows BGRA
  if (red - green > 80) return 'red';
  if (green - red > 60) return 'green';
  return 'neutral';
}

type LiveFrame = { data?: string; unchanged?: boolean; revision: number };

// Only replace the transport. Every read still goes through the real project's
// listener, permission checks, Electron compositor and JPEG encoder.
class PreviewSink extends EventEmitter {
  headersSent = false;
  writableEnded = false;
  destroyed = false;
  frames: (LiveFrame & { time: number })[] = [];
  blocked = false;
  writeHead(status: number, headers: Record<string, string>) {
    assert.equal(status, 200);
    assert.equal(headers['Content-Type'], 'application/x-ndjson');
    assert.match(headers['Cache-Control'], /no-store/);
    this.headersSent = true;
  }
  write(line: string) {
    assert.ok(this.headersSent && !this.destroyed && !this.writableEnded);
    assert.ok(line.endsWith('\n'));
    this.frames.push({ ...JSON.parse(line), time: performance.now() });
    this.emit('frame');
    return !this.blocked;
  }
  end() {
    this.writableEnded = true;
  }
  disconnect() {
    this.destroyed = true;
    this.emit('close');
  }
}

async function bounded<T>(result: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      result,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function verify() {
  await app.whenReady();
  const server = spawn(
    process.env.ODM_TEST_NODE!,
    [
      '-e',
      String.raw`
    const http = require('node:http');
    let leaked = 0;
    const foreign = http.createServer((_,response) => { ++leaked; response.end('wrong'); });
    const project = http.createServer((request,response) => {
      if (request.url === '/redirect') {
        response.writeHead(302,{Location:'http://127.0.0.1:'+foreign.address().port+'/private'});
        return response.end();
      }
      if (request.url === '/leaked') return response.end(String(leaked));
      response.setHeader('content-type','text/html');
      response.end('<input style="position:fixed;inset:0 auto auto 0;width:180px;height:80px"/><input id="second" style="position:fixed;top:100px"/><div style="height:1800px"></div>' +
        '<button id="action" style="position:absolute;left:0;top:1020px;width:100%;height:128px;border:none;background:#d52c29">Select</button>' +
        '<script>const button = document.getElementById("action");window.clicks=0;button.onclick=()=>{window.clicks++;button.style.background="#139748"};</script>' +
        '<img src="/redirect"><img src="http://127.0.0.1:'+foreign.address().port+'/asset">');
    });
    foreign.listen(0,'127.0.0.1',()=>project.listen(0,'127.0.0.1',()=>console.log(project.address().port)));
    process.stdin.resume();
    process.stdin.once('data',()=>{
      project.close(()=>console.log('listener closed'));
      project.closeAllConnections();
    });
    process.stdin.on('end',()=>process.exit());
    setTimeout(()=>process.exit(1),50000);
  `,
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] }
  );
  const deviceId = 'test-device';
  try {
    const [chunk] = await once(server.stdout, 'data');
    const port = Number(chunk.toString().trim());
    assert.ok(port > 0);
    const target = { pid: 2147483647, port, child: server, root: process.cwd() };
    Object.assign(globalThis, { previewTarget: target });
    let active = true;
    const grants = ['preview'];
    const context = {
      deviceId,
      grants,
      active: () => active,
      require(...items: string[]) {
        if (!items.every((item) => grants.includes(item))) throw Error('Permission required.');
      },
    } as unknown as WebContext;
    const run = (op: string, data: Record<string, unknown>) =>
      previewTools(context, 'project', target.root, 'agent', op, data);
    await assert.rejects(run('previewOpen', { size: 'phone' }), /does not own/);
    target.pid = server.pid!;
    // Reproduce Windows limiting the initial window to a 720p display even
    // when the machine running this test has a larger desktop.
    app.once('browser-window-created', (_event, window) => window.setContentSize(390, 720));
    const { id } = (await run('previewOpen', { size: 'phone' })) as { id: string };
    const [view] = BrowserWindow.getAllWindows();
    assert.equal(view.isVisible(), false);
    assert.equal(view.isFocused(), false);
    assert.equal(view.webContents.isOffscreen(), true);
    assert.deepEqual(view.getContentSize(), [390, 844]);
    const full = { id, screenshot: true, fullPage: true };
    await assert.rejects(
      previewTools({ ...context, deviceId: 'different' }, 'project', target.root, 'agent', 'frame', full),
      /Reopen/
    );
    await assert.rejects(previewTools(context, 'other', target.root, 'agent', 'frame', full), /Reopen/);
    const png = Buffer.from(((await run('frame', full)) as { data: string }).data.split(',')[1], 'base64');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(png.readUInt32BE(20) >= 1800);
    assert.deepEqual(view.getContentSize(), [390, 844]);
    await view.webContents.executeJavaScript('document.querySelector("div").style.height="50000px"');
    await assert.rejects(run('frame', full), /too large/);
    await view.webContents.executeJavaScript('document.querySelector("div").style.height="1800px"');
    const touch = { id, kind: 'tap', x: 0.1, y: 0.04 };
    const scroll = { id, kind: 'scroll', x: 0.72, y: 0.5, delta: 220 };
    await assert.rejects(run('previewInput', touch), /Permission required/);
    await assert.rejects(run('previewInput', scroll), /Permission required/);
    grants.push('input');
    await run('previewInput', touch);
    await run('previewInput', { id, kind: 'text', value: 'Form test' });
    await run('previewInput', { id, kind: 'key', value: 'Tab' });
    await run('previewInput', { id, kind: 'text', value: 'Second' });
    await run('previewInput', { id, kind: 'key', value: 'Tab', reverse: true });
    assert.equal(
      await view.webContents.executeJavaScript('document.activeElement===document.querySelector("input")'),
      true
    );
    assert.equal(await view.webContents.executeJavaScript('document.getElementById("second").value'), 'Second');
    await assert.rejects(run('previewInput', { id, kind: 'key', value: 'F5' }), /point|Unsupported/);
    // A blinking caret would be a legitimate image change during the idle check.
    await view.webContents.executeJavaScript('document.activeElement.blur()');

    // Measure real Windows listener checks, offscreen dispatch and encoding.
    // Record timings for diagnosis only. A slower CI host must still pass.
    const getFrame = async () => ((await run('frame', { id })) as { data: string }).data;
    const x = 0.72;
    const before = await getFrame();
    assert.equal(await view.webContents.executeJavaScript('scrollY'), 0);
    const inputMs: number[] = [],
      frameMs: number[] = [];
    let frameData = before;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      await run('previewInput', scroll);
      const sent = performance.now();
      frameData = await getFrame();
      const received = performance.now();
      inputMs.push(Math.round(sent - start));
      frameMs.push(Math.round(received - sent));
    }
    // Wheel events can complete before the compositor presents the new pixels.
    const scrollDeadline = performance.now() + 5000;
    let targetY = 0,
      lastY = 0;
    while (performance.now() < scrollDeadline) {
      targetY = await view.webContents.executeJavaScript(
        '(document.getElementById("action").getBoundingClientRect().top+64)/innerHeight'
      );
      if (targetY > 0 && targetY < 1 && targetY === lastY && marker(frameData, x, targetY) === 'red') break;
      lastY = targetY;
      await wait(25);
      frameData = await getFrame();
    }
    assert.ok(targetY > 0 && targetY < 1, 'Scrolling should reveal the offscreen button');
    assert.equal(marker(before, x, targetY), 'neutral');
    assert.equal(marker(frameData, x, targetY), 'red', 'Scrolled frame should match the project');

    const liveFrame = async (since?: number) => (await run('frame', { id, live: true, since })) as LiveFrame;
    const liveStart = performance.now();
    const scrolled = await liveFrame();
    const delivered = performance.now();
    assert.ok(Number.isSafeInteger(scrolled.revision));
    assert.ok(scrolled.data);
    assert.match(scrolled.data, /^data:image\/jpeg;base64,\/9j/);
    assert.equal(marker(scrolled.data, x, targetY), 'red');
    const idleStart = performance.now();
    const idle = await liveFrame(scrolled.revision);
    const idleMs = Math.round(performance.now() - idleStart);
    assert.equal(idle.unchanged, true, 'A stable live preview should omit the duplicate JPEG');
    assert.equal(idle.revision, scrolled.revision);
    assert.equal(idle.data, undefined);

    // Let the input burst finish, then inspect the pixels delivered to Web.
    // This must capture the scrolled viewport, not the top of the document.
    await wait(900);
    const settled = await liveFrame(idle.revision);
    await wait(520);
    const refined = await liveFrame(settled.revision);
    const detail = refined.data ?? settled.data;
    assert.ok(detail, 'A stable viewport should receive one sharper frame');
    assert.deepEqual(nativeImage.createFromDataURL(detail).getSize(), { width: 780, height: 1688 });
    assert.equal(marker(detail, x, targetY), 'red');
    assert.deepEqual(view.getContentSize(), [390, 844]);
    const repeated = await liveFrame(refined.revision);
    assert.equal(repeated.unchanged, true, 'Never resend the same settled image');
    const low = (await run('frame', { id, lowData: true, live: true })) as LiveFrame;
    assert.ok(low.data);
    assert.ok(nativeImage.createFromDataURL(low.data).getSize().width <= 640);
    await wait(520);
    assert.equal(
      ((await run('frame', { id, lowData: true, live: true, since: low.revision })) as LiveFrame).unchanged,
      true
    );

    async function watch(blocked = false) {
      const sink = new PreviewSink();
      sink.blocked = blocked;
      const done = streamPreview(sink as unknown as ServerResponse, deviceId, id, true, context.active, (since) =>
        run('frame', { id, live: true, lowData: true, since })
      );
      const finish = async () => {
        await bounded(done, 1800, 'Preview stream failed to finish');
        assert.equal(sink.listenerCount('close'), 0);
        assert.equal(sink.listenerCount('drain'), 0);
      };
      const next = async (ms: number) => {
        await bounded(
          Promise.race([
            once(sink, 'frame'),
            done.then(() => {
              throw Error('Stream ended before a frame');
            }),
          ]),
          ms,
          'Expected new preview pixels before the idle poll'
        );
      };
      await next(5000);
      assert.ok(sink.frames[0].data);
      return { sink, finish, next };
    }

    // Let the post-scroll burst expire. On the low-data channel this input
    // should wake an idle stream without waiting three seconds for a poll.
    await wait(900);
    const stream = await watch();
    assert.equal(marker(stream.sink.frames[0].data!, x, targetY), 'red');
    assert.deepEqual(view.getContentSize(), [390, 844]);
    const clickStart = performance.now();
    await run('previewInput', { ...touch, x, y: targetY });
    const sent = performance.now();
    let attempts = 0;
    do {
      if (attempts++) await wait(25);
      frameData = await getFrame();
    } while (marker(frameData, x, targetY) !== 'green' && performance.now() - sent < 5000 && attempts < 20);
    const clickToFrameMs = Math.round(performance.now() - clickStart);
    assert.equal(marker(frameData, x, targetY), 'green', 'Click should change the delivered frame');
    const greenFrame = () => stream.sink.frames.find((f) => f.data && marker(f.data, x, targetY) === 'green');
    while (!greenFrame()) await stream.next(Math.max(1, clickStart + 2600 - performance.now()));
    const green = greenFrame()!;
    const streamClickMs = Math.round(green.time - clickStart);
    assert.ok(streamClickMs < 2600, 'The tap failed to wake the idle preview stream');
    assert.notEqual(green.revision, stream.sink.frames[0].revision);
    stream.sink.disconnect();
    await stream.finish();
    assert.deepEqual(view.getContentSize(), [390, 844]);
    assert.equal(await view.webContents.executeJavaScript('window.clicks'), 1);
    assert.equal(view.isFocused(), false);
    const changed = await liveFrame(scrolled.revision);
    assert.ok(changed.data, 'A new paint must invalidate the previous revision');
    assert.notEqual(changed.revision, scrolled.revision);
    assert.equal(marker(changed.data, x, targetY), 'green');
    // Never use a matching revision as a substitute for identity or permission checks.
    const known = { id, live: true, since: changed.revision };
    await assert.rejects(
      previewTools({ ...context, deviceId: 'different' }, 'project', target.root, 'agent', 'frame', known),
      /Reopen/
    );
    await assert.rejects(previewTools(context, 'other', target.root, 'agent', 'frame', known), /Reopen/);
    grants.splice(grants.indexOf('preview'), 1);
    await assert.rejects(run('frame', known), /Permission required/);
    grants.push('preview');
    console.log(
      'Preview timings ' +
        JSON.stringify({
          inputMs,
          frameMs,
          clickMs: Math.round(sent - clickStart),
          clickToFrameMs,
          attempts,
          liveMs: Math.round(delivered - liveStart),
          idleMs,
          streamClickMs,
        })
    );
    await run('previewResize', { id, size: 'tablet' });
    assert.deepEqual(view.getContentSize(), [820, 1024]);
    for (const [size, width, height] of [
      ['tablet', 820, 1024],
      ['desktop', 1280, 800],
    ] as const) {
      if (size === 'desktop') await run('previewResize', { id, size });
      await wait(950);
      const base = await liveFrame();
      await wait(520);
      const sharper = await liveFrame(base.revision);
      assert.ok(sharper.data, 'Missing detailed ' + size + ' preview');
      assert.deepEqual(nativeImage.createFromDataURL(sharper.data).getSize(), {
        width: width * 1.5,
        height: height * 1.5,
      });
      assert.deepEqual(view.getContentSize(), [width, height]);
      assert.equal((await liveFrame(sharper.revision)).unchanged, true);
    }
    await run('previewResize', { id, size: 'tablet' });
    grants.push('trusted', 'execute');
    const proof = await captureProjectCheck(context, 'project', target.root, 'agent');
    assert.equal(proof.status, 200);
    assert.equal(proof.png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert.equal(await view.webContents.executeJavaScript('document.querySelector("input").value'), 'Form test');
    assert.equal(await view.webContents.executeJavaScript('fetch("/leaked").then(r=>r.text())'), '0');
    await wait(100);
    const still = (await run('frame', { id, screenshot: true })) as { data: string };
    assert.match(still.data, /^data:image\/png;base64,iVBOR/);
    const frame = (await run('frame', { id, lowData: true })) as { data: string };
    assert.match(frame.data, /^data:image\/jpeg;base64,\/9j/);
    assert.equal(view.isFocused(), false);
    // Revocation must also interrupt backpressure when no drain is coming.
    const stalled = await watch(true);
    assert.equal(stalled.sink.listenerCount('drain'), 1);
    invalidateDevice('different');
    assert.equal(stalled.sink.writableEnded, false);
    invalidateDevice(deviceId);
    await stalled.finish();
    assert.equal(stalled.sink.writableEnded, true);
    assert.equal(stalled.sink.frames.length, 1);
    const closing = await watch();
    assert.deepEqual(view.getContentSize(), [820, 1024]);
    assert.equal(await view.webContents.executeJavaScript('window.clicks'), 1);
    active = false;
    await assert.rejects(run('frame', full), /changed/);
    await closing.finish();
    assert.equal(closing.sink.writableEnded, true);
    assert.equal(view.isDestroyed(), true);
    // The launcher can outlive its listener. A previously valid owner and
    // unchanged image must never grant access to the now-unowned port.
    active = true;
    const reopened = (await run('previewOpen', { size: 'phone' })) as { id: string };
    const last = (await run('frame', { id: reopened.id, live: true })) as LiveFrame;
    const stopped = once(server.stdout, 'data');
    server.stdin.write('close\n');
    await bounded(stopped, 3000, 'The project listener did not stop');
    assert.equal(server.exitCode, null);
    await assert.rejects(run('frame', { id: reopened.id, live: true, since: last.revision }), /changed/);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    console.log('Preview stream input, disconnect and revocation verified');
    console.log('Isolated preview verified');
  } finally {
    closePreview(deviceId);
    if (server.exitCode === null) {
      const stopped = once(server, 'close');
      server.kill();
      await stopped;
    }
  }
}

verify().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  }
);
