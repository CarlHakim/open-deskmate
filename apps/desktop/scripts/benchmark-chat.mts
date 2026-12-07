// Windows, after "vite build": node --experimental-strip-types scripts/benchmark-chat.mts
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { watch } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';

declare global {
  interface Window { __chatBenchStart: number }
}
const desktop = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deskmate-chat-benchmark-'));
const profile = path.join(root, 'profile');
const fact = 'Ochre-417';
const threadFact = 'Indigo-92';
const unrelated = 'Zebra-290';
const samples = Number(process.env.CHAT_BENCH_SAMPLES || 3);
assert(Number.isSafeInteger(samples) && samples > 0, 'CHAT_BENCH_SAMPLES must be a positive integer');
type Wire = { received: number; reply: number; estimate: number; hasFact: boolean; hasThread: boolean; hasNoise: boolean };
let wire: Wire | undefined;
let expectedAnswer = '';
let answerPrefix = '';
let lastSpawn = 0;
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!req.url?.includes('chat/completions')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [], data: [] }));
    return;
  }
  const body = JSON.parse(raw);
  const text = JSON.stringify(body.messages);
  const received = Date.now();
  const hasFact = text.includes(fact);
  const hasThread = text.includes(threadFact);
  const answer = `${answerPrefix} Fixture reply ${hasFact ? fact : 'unknown'} ${hasThread ? threadFact : 'unknown'}.`;
  const estimate = Math.ceil(JSON.stringify({ messages: body.messages, tools: body.tools }).length / 4);
  await delay(50);
  if (!wire) {
    wire = { received, reply: Date.now(), estimate, hasFact, hasThread, hasNoise: text.includes(unrelated) };
    expectedAnswer = answer;
  }
  const event = (choices: unknown[], usage?: object) => 'data: ' + JSON.stringify({
    id: 'chatcmpl-fixture', object: 'chat.completion.chunk', model: 'bench', created: 1, choices, usage,
  }) + '\n\n';
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(event([{ index: 0, delta: { role: 'assistant', content: answer }, finish_reason: null }]));
  res.end(event([{ index: 0, delta: {}, finish_reason: 'stop' }],
    { prompt_tokens: estimate, completion_tokens: 8, total_tokens: estimate + 8 }) + 'data: [DONE]\n\n');
});
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
let privateWatcher: ReturnType<typeof watch> | undefined;
try {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = 'http://127.0.0.1:' + address.port;
  // The fixture uses self-contained plugins. Exclude first-install npm traffic from the timing.
  const seedCliConfig = async (configDir: string) => {
    await fs.mkdir(path.join(configDir, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(configDir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3,
      packages: { '': { dependencies: { '@opencode-ai/plugin': require('opencode-ai/package.json').version } } } }));
  };
  await seedCliConfig(path.join(profile, 'opencode-xdg', 'opencode'));
  const privateRoot = path.join(profile, 'incognito-runtime');
  await fs.mkdir(privateRoot, { recursive: true });
  privateWatcher = watch(privateRoot, (_, name) => {
    if (name && /^session-[A-Za-z0-9]{6}$/.test(name)) {
      void fs.stat(path.join(privateRoot, name)).then(() => seedCliConfig(path.join(privateRoot, name, 'config', 'opencode'))).catch(() => {});
    }
  });
  const workspace = path.join(root, 'workspace');
  const memory = path.join(workspace, 'memory');
  await fs.mkdir(memory, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < 15; i++) {
    await fs.writeFile(path.join(memory, date + '-unrelated-' + i + '.md'), (unrelated + ' Shipping checklist for botanical specimens. ').repeat(29));
  }
  await fs.writeFile(path.join(memory, date + '-lantern-colour.md'), 'Our prior Lantern conversation settled on ' + fact + '.');
  app = await electron.launch({
    cwd: desktop, args: ['.', '--e2e-skip-auth', '--disable-gpu', '--user-data-dir=' + profile],
    env: { ...process.env, E2E_SKIP_AUTH: '1', E2E_MOCK_TASK_EVENTS: '0',
      HOME: root, USERPROFILE: root, OPENCODE_TEST_HOME: root, XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_DATA_HOME: path.join(root, 'data'), XDG_STATE_HOME: path.join(root, 'state'), XDG_CACHE_HOME: path.join(root, 'cache'),
      OPENCODE_DB: path.join(root, 'benchmark.db'), OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
      OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false',
      OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: ['ollama'], small_model: 'ollama/bench' }) },
  });
  let logs = '';
  app.process().stderr?.on('data', chunk => { logs = (logs + chunk.toString()).slice(-8000); });
  app.process().stdout?.on('data', chunk => {
    const text = chunk.toString();
    logs = (logs + text).slice(-6000);
    if (text.includes('Spawning (')) lastSpawn = Date.now();
  });
  const page = await app.firstWindow();
  page.on('pageerror', error => console.error(error.message));
  await page.getByTestId('task-input-textarea').waitFor();
  await page.evaluate(async ({ baseUrl, workspace }) => {
    await window.accomplish.setOnboardingComplete(true);
    await window.accomplish.setWorkspaceRoot(workspace);
    await window.accomplish.setOllamaConfig({ enabled: true, baseUrl, toolMode: 'off', models: [{ id: 'bench', displayName: 'Benchmark', size: 1 }] });
    await window.accomplish.setSelectedModel({ provider: 'ollama', model: 'ollama/bench', baseUrl });
    await window.accomplish.setModelContextLimitOverride({ fullId: 'ollama/bench', contextWindowTokens: 128000 });
  }, { baseUrl, workspace });
  await page.reload();
  await page.getByTestId('task-input-textarea').waitFor();
  const results: object[] = [];
  for (let i = 0; i < samples; i++) {
    for (const mode of (i % 2 ? ['focused', 'full', 'incognito'] : ['full', 'focused', 'incognito'])) {
      const agentId = 'bench-' + mode + '-' + i;
      const agentWorkspace = path.join(root, agentId);
      await fs.cp(workspace, agentWorkspace, { recursive: true });
      await page.evaluate(async ({ mode, workspace, baseUrl, agentId }) => {
        await window.accomplish.upsertAgent({ id: agentId, name: agentId, workspaceRoot: workspace,
          selectedModel: { provider: 'ollama', model: 'ollama/bench', baseUrl }, memoryWriteMode: 'off', skillAutomationMode: 'off',
          chatRecallMode: mode === 'full' ? 'full' : 'focused' });
        await window.accomplish.setActiveAgent(agentId);
        window.location.hash = mode === 'incognito' ? '#/incognito' : '#/';
      }, { mode, workspace: agentWorkspace, baseUrl, agentId });
      await page.reload();
      for (const followUp of [false, true]) {
        const prompt = followUp ? 'What was the thread code and the Lantern colour?' : 'What was the Lantern colour? My thread code is ' + threadFact;
        const input = page.getByTestId(followUp ? 'execution-follow-up-input' : 'task-input-textarea');
        await input.fill(prompt);
        const button = followUp ? page.getByRole('button', { name: /^(send|start)$/i }).last() : page.getByTestId('task-input-submit');
        await button.waitFor();
        wire = undefined;
        lastSpawn = 0;
        // The first glyph uniquely identifies this answer, including while its typing effect is running.
        answerPrefix = String.fromCodePoint(0x2460 + results.length);
        await button.evaluate(el => el.addEventListener('click', () => { window.__chatBenchStart = Date.now(); }, { once: true, capture: true }));
        await button.click();
        let visible: number;
        try {
          visible = await (await page.waitForFunction(prefix => [...document.querySelectorAll('p')].some(el =>
            el.textContent?.startsWith(prefix) && el.getBoundingClientRect().height > 0) && Date.now(), answerPrefix,
          { timeout: 75_000, polling: 'raf' })).jsonValue() as number;
        } catch (error) {
          throw new Error('No visible reply. ' + (await page.locator('body').innerText()).slice(-1800) + '\n' + logs.slice(-2000), { cause: error });
        }
        const sent = await page.evaluate(() => window.__chatBenchStart as number);
        const call = wire as Wire | undefined;
        assert(call && lastSpawn >= sent && call.received >= lastSpawn, 'missing benchmark milestone');
        assert.equal(call.hasFact, mode !== 'incognito');
        assert.equal(call.hasNoise, mode === 'full');
        assert(call.hasThread);
        await page.getByText(expectedAnswer, { exact: true }).last().waitFor();
        const row = { sample: i + 1, mode, turn: followUp ? 'follow-up' : 'new', prepareMs: lastSpawn - sent,
          startupMs: call.received - lastSpawn, providerMs: call.reply - call.received, displayMs: visible - call.reply,
          totalMs: visible - sent, inputTokensEst: call.estimate };
        results.push(row);
        console.log(JSON.stringify(row));
        await page.waitForFunction(() => document.querySelector('[data-testid="execution-status-badge"]')?.textContent?.toLowerCase().includes('completed'), undefined, { timeout: 30000 });
      }
    }
  }
  console.table(results);
} finally {
  privateWatcher?.close();
  await app?.close();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await fs.rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 });
}
