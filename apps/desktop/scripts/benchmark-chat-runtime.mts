// Isolated trial for retaining the installed CLI server between turns. No credentials or external providers.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const manifest = require.resolve('opencode-ai/package.json');
const cli = path.resolve(path.dirname(manifest), require(manifest).bin.opencode);
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deskmate-runtime-trial-'));
const config = path.join(root, 'opencode.json');
const password = randomBytes(24).toString('base64url');
const captured: string[] = [];
const provider = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  captured.push(JSON.stringify(JSON.parse(raw).messages));
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [content, finish_reason] of [['Recorded.', null], [undefined, 'stop']]) {
    res.write('data: ' + JSON.stringify({ id: 'test', object: 'chat.completion.chunk', created: 1, model: 'chat',
      choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason }] }) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
});
let runtime: ChildProcess | undefined;
try {
  await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve));
  const address = provider.address();
  assert(address && typeof address === 'object');
  const prepare = async (prompt: string) => fs.writeFile(config, JSON.stringify({
    enabled_providers: ['fixture'], model: 'fixture/chat', small_model: 'fixture/chat',
    default_agent: 'bench', agent: { bench: { prompt, mode: 'primary' } },
    provider: { fixture: { npm: '@ai-sdk/openai-compatible', options: {
      baseURL: 'http://127.0.0.1:' + address.port + '/v1', apiKey: 'fixture' }, models: { chat: { name: 'Chat' } } } },
  }));
  await prepare('Original-turn-policy marker CITRON-902');
  const localConfig = path.join(root, 'config', 'opencode');
  await fs.mkdir(path.join(localConfig, 'node_modules'), { recursive: true });
  await fs.writeFile(path.join(localConfig, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3,
    packages: { '': { dependencies: { '@opencode-ai/plugin': require(manifest).version } } } }));
  const start = Date.now();
  runtime = spawn(cli, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: root, windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root,
      USERPROFILE: root, HOME: root, OPENCODE_TEST_HOME: root, OPENCODE_CONFIG: config, XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_DATA_HOME: path.join(root, 'data'), XDG_STATE_HOME: path.join(root, 'state'), XDG_CACHE_HOME: path.join(root, 'cache'),
      OPENCODE_DB: path.join(root, 'bench.db'), OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true', OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false' },
  });
  let addressText = '';
  runtime.on('error', console.error);
  runtime.stdout?.on('data', chunk => { addressText += chunk.toString(); });
  runtime.stderr?.on('data', chunk => { addressText += chunk.toString(); });
  for (let i = 0; i < 250 && !addressText.match(/http:\/\/127\.0\.0\.1:\d+/); i++) await delay(50);
  const url = addressText.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert(url, addressText);
  const post = async (endpoint: string, value: unknown) => {
    const res = await fetch(url + endpoint, { method: 'POST', signal: AbortSignal.timeout(45_000),
      headers: { authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64'), 'content-type': 'application/json' },
      body: JSON.stringify(value) });
    const text = await res.text();
    assert(res.ok, res.status + ' ' + text.slice(0, 1000));
    return text ? JSON.parse(text) : undefined;
  };
  const { data: session } = await post('/api/session', { title: 'Fixture', agent: 'bench', model: { providerID: 'fixture', id: 'chat' } });
  const ask = async () => {
    await post('/api/session/' + session.id + '/prompt', { text: 'Record this turn.' });
    await post('/api/experimental/session/' + session.id + '/wait', {});
  };
  await ask();
  const firstMs = Date.now() - start;
  assert(captured.at(-1)?.includes('CITRON-902'));
  await prepare('Updated-turn-policy marker AZURE-673');
  const followup = Date.now();
  await post('/api/location/reload', {});
  await ask();
  console.log(JSON.stringify({ processStartToFirstAnswerMs: firstMs, warmFollowupMs: Date.now() - followup,
    changedAgentConfigurationApplied: captured.at(-1)?.includes('AZURE-673'), requests: captured.length }));
} finally {
  if (runtime && runtime.exitCode === null) {
    const exited = once(runtime, 'exit');
    runtime.kill();
    await exited;
  }
  provider.closeAllConnections();
  await new Promise<void>(resolve => provider.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
