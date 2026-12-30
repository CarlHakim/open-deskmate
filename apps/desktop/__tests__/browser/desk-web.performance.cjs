// From the repo root, after building dist/web (no installed app, real project
// or API key needed):
// Get-Content -Raw apps/desktop/__tests__/browser/desk-web.performance.cjs | pnpm test:scratch
// Uses system Chrome with a fresh headless profile per sample. For a quick
// development check only, set ODM_PERF_RUNS=1. The default is five per mode.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { setTimeout: sleep } = require('node:timers/promises');
const { ODM_TEST_CWD: checkout, ODM_TEST_DIR: scratch } = process.env;
assert.ok(checkout && scratch && path.resolve(scratch) === path.resolve(process.cwd()), 'Use pnpm test:scratch');
const app = path.join(checkout, 'apps', 'desktop');
const fromApp = createRequire(path.join(app, 'package.json'));
const ts = fromApp('typescript');
const { chromium } = fromApp('@playwright/test');
const baseline = '84495550662e2db1faf206b6596a25945da06a69';
const web = path.join(scratch, 'web');
const samples = Number(process.env.ODM_PERF_RUNS || 5);
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 20, 'Expected 1 to 20 runs');
const delay = 350;
const windowMs = 6200; // Includes the original client's first 5s polling cycle.

function source(file) {
  return execFileSync('git', ['show', baseline + ':apps/desktop/' + file], {
    cwd: checkout, shell: false, maxBuffer: 8 * 1024 * 1024,
  });
}

// Read only string literals, + concatenation and local template references.
// Never run gateway code or evaluate the TypeScript file as a module.
function legacyHtml() {
  const script = ts.createSourceFile('gateway.ts', source('src/main/services/webhook-server.ts').toString(), ts.ScriptTarget.Latest);
  const fn = script.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'renderWebchatPage');
  assert.ok(fn?.body, 'Cannot find baseline WebChat page');
  const strings = new Map();
  function literal(node) {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node) && strings.has(node.text)) return strings.get(node.text);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return literal(node.left) + literal(node.right);
    }
    if (ts.isTemplateExpression(node)) {
      return node.head.text + node.templateSpans.map(span => literal(span.expression) + span.literal.text).join('');
    }
    throw Error('Unsupported baseline markup expression');
  }
  for (const statement of fn.body.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const item of statement.declarationList.declarations) strings.set(item.name.text, literal(item.initializer));
    } else if (ts.isReturnStatement(statement)) return literal(statement.expression);
    else throw Error('Unexpected baseline page statement');
  }
  throw Error('Missing HTML template');
}

const legacy = legacyHtml();
const icon = source('resources/icon-mini.png');
const branding = new Map([
  ['/favicon.ico', icon], ['/favicon.png', icon], ['/apple-touch-icon.png', source('resources/icon.png')],
  ['/open-deskmate-logo.png', source('public/assets/open-deskmate-logo.png')],
  ['/open-deskmate-logo-dark.png', source('public/assets/open-deskmate-logo-dark.png')],
]);
const media = source('public/assets/agent-characters/ai-wizard.png');
const attachments = [{ type: 'image', data: media.toString('base64'), label: 'Test illustration' }];
const agentId = 'ada';
const agents = [{ id: agentId, name: 'Ada Watson', model: 'offline-fixture' }];
const usage = { totalTokens: 0, cost: 0 };
const folders = { folders: [], assignments: {} };
const estimate = { usedPct: 0.02, safeRemainingForReply: 16000, model: 'offline-fixture' };
const session = { deviceId: 'perf', name: 'Benchmark', profile: 'Chat', grants: ['chat', 'history'] };
const catalog = {
  agents, models: [], projects: [], schedules: [], boards: [], prompts: [], connectors: [], diskFree: 30e9,
  uptime: 100, usage,
};
const prompt = 'How many tickets did the team resolve? Include the illustration.';
const reply = 'The team resolved 46 tickets.';
const stamp = '2026-03-26T14:00:00Z';
const prior = Array.from({ length: 32 }, (_, i) => {
  const createdAt = new Date(Date.parse(stamp) - (i + 1) * 86400000).toISOString();
  const question = 'Support report ' + (i + 1);
  return {
    id: 'report-' + i, agentId, status: 'completed', prompt: question, createdAt, completedAt: createdAt,
    messages: Array.from({ length: 24 }, (_, n) => ({
      id: 'turn-' + i + '-' + n, type: n % 2 ? 'assistant' : 'user', timestamp: createdAt,
      content: n % 2
        ? 'Week ' + (i + 1) + ', day ' + (n + 1) + '. ' +
          'The team reviewed the ticket backlog, recorded the outcomes and checked pending requests. '.repeat(5)
        : question + '. Please detail the totals and next steps for day ' + (n + 1) + '.',
    })),
  };
});

function fixture(variant) {
  const low = variant === 'web-low';
  const state = {
    staticBytes: 0, requestBytes: 0, responseBytes: 0, mediaBytes: 0, calls: 0, starts: 0, downloads: 0,
    errors: [],
  };
  let task;
  let timer;
  let stream;
  let revision = 1;
  function emit() {
    if (!stream || stream.destroyed) return;
    const body = 'id: ' + revision + '\ndata: ' + JSON.stringify({ revision }) + '\n\n';
    state.responseBytes += Buffer.byteLength(body);
    stream.write(body);
  }
  function start(input) {
    assert.equal(++state.starts, 1, 'Duplicate task start');
    assert.equal(input.prompt, prompt);
    assert.equal(input.agentId, agentId);
    task = {
      id: 'benchmark', prompt, agentId, createdAt: stamp, status: 'running',
      messages: [{ id: 'ask', type: 'user', timestamp: stamp, content: prompt }],
    };
    timer = setTimeout(() => {
      task.status = 'completed';
      task.completedAt = stamp;
      task.messages.push({ id: 'answer', type: 'assistant', timestamp: stamp, content: reply, attachments });
      revision++;
      emit();
    }, delay);
    return { taskId: task.id };
  }
  const history = () => task ? [task, ...prior] : prior;
  function rpc(op, input) {
    switch (op) {
      case 'catalog': return catalog;
      case 'history': return history().map(item => ({ ...item, messages: [] }));
      case 'folders': return folders;
      case 'context': return estimate;
      case 'scope.list': return [];
      case 'activity': return true;
      case 'task.start': return start(input);
      case 'draft': return { text: '', version: 0 };
      case 'task.pending': return { revision: String(revision), running: task.status === 'running', requests: [], budget: null, subagents: [] };
      case 'read': {
        assert.equal(input.taskId, task.id);
        assert.equal(input.lowData === true, low);
        const messages = task.messages.map(message => low && message.attachments
          ? { ...message, attachments: message.attachments.map(item => ({ ...item, data: '' })) } : message);
        return { task: { ...task, messages }, offset: 0 };
      }
      case 'media':
        state.downloads++;
        assert.ok(low);
        assert.deepEqual(input, { taskId: task.id, messageId: 'answer' });
        return attachments;
      default: throw Error('Unknown web operation ' + op);
    }
  }
  const server = http.createServer(async (req, res) => {
    try {
      const route = new URL(req.url, 'http://localhost').pathname;
      function answer(type, data, asset = false) {
        const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
        const bytes = Buffer.byteLength(body);
        if (asset) state.staticBytes += bytes;
        else {
          state.responseBytes += bytes;
          if (body.includes(attachments[0].data)) state.mediaBytes += attachments[0].data.length;
        }
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        res.end(body);
      }
      const json = data => answer('application/json', data);
      if (branding.has(route)) return answer('image/png', branding.get(route), true);
      if (route === '/') return answer('text/html;charset=utf-8', legacy, true);
      if (route === '/web/manifest.webmanifest') {
        return answer('application/manifest+json', { name: 'OpenDeskMate', start_url: '/web/' }, true);
      }
      if (/^\/web\/(?:assets\/[\w.-]+)?$/.test(route)) {
        const file = route === '/web/' ? 'index.html' : route.slice(5);
        const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html;charset=utf-8', '.woff2': 'font/woff2' };
        const target = path.join(web, file);
        return answer(mime[path.extname(target)] || 'application/octet-stream', fs.readFileSync(target), true);
      }
      state.calls++;
      if (route === '/web/events') {
        stream = res;
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
        emit();
        return;
      }
      let raw = '';
      for await (const chunk of req) raw += chunk;
      state.requestBytes += Buffer.byteLength(raw);
      const input = raw ? JSON.parse(raw) : {};
      switch (route) {
        case '/auth/info': return json({ mode: 'none' });
        case '/folders': return json(folders);
        case '/agents': return json({ agents, activeAgentId: agentId, defaultAgentId: agentId });
        case '/saved-prompts': return json({ prompts: [] });
        case '/usage/summary': return json(usage);
        case '/permissions': return json([]);
        case '/context/estimate': return json({ stats: estimate });
        case '/tasks': return json(req.method === 'POST' ? start(input) : history());
        case '/web/session': return json(session);
        case '/web/request': return json(rpc(input.op, input.input || {}));
        default: throw Error('Unexpected request ' + route);
      }
    } catch (error) {
      state.errors.push(error.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  return { server, state, close() { clearTimeout(timer); server.closeAllConnections(); server.close(); } };
}

// Wait for one painted frame after the tested elements become visible. Both
// renderers use their real update paths (legacy polling or web event stream).
function probe({ old, replyText }) {
  const selector = old
    ? { history: '#taskList .task-item', input: '#prompt', send: '#submitBtn', response: '#messagesList .message.assistant .message-content' }
    : { history: '.od-recent', input: '[aria-label="Chat prompt"]', send: 'button[aria-label="Send"]', response: '.od-thread .od-msg.answer .od-markdown' };
  const measure = window.__odmBench = {};
  const visible = el => el && el.getClientRects().length > 0;
  document.addEventListener('click', event => {
    if (event.target.closest?.(selector.send)) measure.click = performance.now();
  }, true);
  function frame() {
    if (!measure.ready) {
      const input = document.querySelector(selector.input);
      if (visible(input) && !input.readOnly && visible(document.querySelector(selector.history))) {
        requestAnimationFrame(() => { measure.ready = performance.now(); });
      }
    } else if (measure.click) {
      const message = document.querySelector(selector.response);
      if (visible(message) && message.innerText.includes(replyText)) {
        requestAnimationFrame(() => { measure.reply = performance.now() - measure.click; });
        return;
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

async function trial(variant) {
  const old = variant === 'legacy';
  const low = variant === 'web-low';
  const { server, state, close } = fixture(variant);
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
    const context = await browser.newContext({
      viewport: { width: 1366, height: 850 }, colorScheme: 'dark', reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(11000);
    page.on('pageerror', error => state.errors.push(error.message));
    await context.route('**/*', route => {
      if (route.request().url().startsWith(origin + '/')) return route.continue();
      state.errors.push('Non-local request blocked');
      return route.abort();
    });
    const cdp = await context.newCDPSession(page);
    if (low) await page.addInitScript(() => localStorage.setItem('odm.web.perf.low', 'true'));
    await page.addInitScript(probe, { old, replyText: reply });
    await page.goto(origin + (old ? '/' : '/web/'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__odmBench.ready);
    const input = page.locator(old ? '#prompt' : '[aria-label="Chat prompt"]');
    await input.fill(prompt);
    const sentAt = performance.now();
    const transferred = () => state.requestBytes + state.responseBytes + state.staticBytes;
    const startupBytes = transferred();
    await page.locator(old ? '#submitBtn' : 'button[aria-label="Send"]').click();
    await page.waitForFunction(() => window.__odmBench.reply);
    const { ready, reply: latency } = await page.evaluate(() => window.__odmBench);
    assert.ok(latency >= delay && latency < windowMs, 'Reply outside observation window: ' + latency);
    await sleep(Math.max(0, sentAt + windowMs - performance.now()));
    assert.equal(state.starts, 1);
    assert.equal(state.downloads, 0, 'No user initiated download yet');
    assert.equal(state.mediaBytes, low ? 0 : attachments[0].data.length, 'Unexpected number of inline attachments');
    const before = transferred();
    const apiBytes = state.requestBytes + state.responseBytes;
    const assetBytes = state.staticBytes;
    const calls = state.calls;
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    const { nodes } = await cdp.send('Memory.getDOMCounters');
    if (!old) {
      if (low) await page.getByRole('button', { name: /Show attachments/ }).click();
      const image = page.getByAltText('Test illustration').first();
      await image.waitFor();
      await image.evaluate(img => img.decode());
      assert.equal(state.downloads, low ? 1 : 0, 'Media should load only once');
      assert.equal(state.mediaBytes, attachments[0].data.length);
    }
    assert.deepEqual(state.errors, []);
    return {
      browser: browser.version(), readyMs: Math.round(ready), replyMs: Math.round(latency),
      heapBytes: usedSize, nodes, calls, startupBytes, assetBytes, apiBytes, totalBytes: before,
      openExtraBytes: transferred() - before,
    };
  } catch (error) {
    throw Error(variant + ': ' + error.message + ' ' + state.errors.join(' / '));
  } finally {
    try { await browser?.close(); } finally { close(); }
  }
}

async function run() {
  fs.cpSync(path.join(app, 'dist', 'web'), web, { recursive: true });
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  console.log('Benchmark', JSON.stringify({
    baseline, candidate: html.match(/assets\/web-[\w-]+\.js/)?.[0], samples, delay, windowMs,
    conversations: prior.length, messagesEach: prior[0].messages.length, mediaFileBytes: media.length,
    mediaBase64Bytes: attachments[0].data.length,
  }));
  const order = ['legacy', 'web', 'web-low'];
  const records = Object.fromEntries(order.map(name => [name, []]));
  for (let n = 0; n < samples; n++) {
    for (const variant of order) {
      const row = await trial(variant);
      records[variant].push(row);
      console.log('Sample', n + 1, variant, JSON.stringify(row));
    }
    order.push(order.shift());
  }
  for (const [variant, rows] of Object.entries(records)) {
    const metrics = {};
    for (const [key, value] of Object.entries(rows[0])) {
      if (typeof value !== 'number') continue;
      const sorted = rows.map(row => row[key]).sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      metrics[key] = [median, sorted[0], sorted.at(-1)];
    }
    console.log('Median/min/max', variant, JSON.stringify(metrics));
  }
  console.log('Cold UI readiness and click-to-visible answer in ms. Heap is live JS after GC, not total browser RAM.');
  console.log('Bytes include uncompressed HTTP bodies and event data, excluding headers, TCP/TLS and browser overhead.');
  console.log('openExtraBytes is separate from totals. Legacy downloads image bytes but lacks the inline attachment viewer.');
  console.log('Controlled loopback fixture only. No desktop process, provider, WAN latency, authentication or service worker timing.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
