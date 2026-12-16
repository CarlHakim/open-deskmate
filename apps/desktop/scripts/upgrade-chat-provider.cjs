const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdir, stat } = require('node:fs/promises');
const { createServer } = require('node:http');
const { dirname, isAbsolute, join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');

const exec = promisify(execFile);

function rejectProxyTunnel(_request, socket) {
  // Node hands CONNECT sockets to the listener. A proxy client may reset while we send the rejection.
  socket.on('error', () => socket.destroy());
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
}

async function createUpgradeSeedProvider(sandbox) {
  assert(isAbsolute(sandbox), 'The upgrade fixture needs an absolute sandbox path');
  const runtime = join(sandbox, 'seed-runtime-' + randomUUID());
  await mkdir(runtime, { recursive: true });
  let prompt;
  const answer = 'Recorded upgrade conversation ' + randomUUID() + '.';
  let answered = false;
  const server = createServer(async (req, res) => {
    // This address also acts as a rejecting forward proxy and npm registry.
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(403).end();
      return;
    }
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 1_000_000) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!prompt || body.model !== 'fixture' || !Array.isArray(body.messages) ||
          !body.messages.some(msg => msg.role === 'user' && JSON.stringify(msg.content).includes(prompt))) {
        res.writeHead(400).end();
        return;
      }
      answered = true;
      const base = { id: 'release-fixture', created: 1, model: 'fixture' };
      const usage = { prompt_tokens: 120, completion_tokens: 16, total_tokens: 136 };
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }], usage,
        }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const [delta, finish_reason] of [[{ role: 'assistant', content: answer }, null], [{}, 'stop']]) {
        res.write('data: ' + JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }], usage }) + '\n\n');
      }
      // Give the archived Windows PTY time to forward the completed text before its CLI exits.
      await delay(400);
      res.end('data: [DONE]\n\n');
    } catch { res.writeHead(400).end(); }
  });
  server.on('connect', rejectProxyTunnel);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = 'http://127.0.0.1:' + server.address().port;
  // The host keeps its environment. Blank inherited credentials and runtime overrides in the child.
  const env = Object.fromEntries(Object.keys(process.env)
    .filter(key => /(?:token|secret|password|credential|api_?key)|^(?:AWS|AZURE|GOOGLE|GEMINI|ANTHROPIC|OPENAI|OPENCODE|XAI|MINIMAX|OPENROUTER)_/i.test(key))
    .map(key => [key, '']));
  Object.assign(env, {
    E2E_MOCK_TASK_EVENTS: '0',
    OPENDESKMATE_WINDOWS_FORCE_PTY: '1', OPENDESKMATE_WINDOWS_FORCE_NO_PTY: '0',
    OPENCODE_TEST_HOME: runtime, XDG_CACHE_HOME: join(runtime, 'cache'), XDG_STATE_HOME: join(runtime, 'state'),
    // Keep both generations of the installed CLI inside the disposable test profile.
    XDG_CONFIG_HOME: join(runtime, 'config'), XDG_DATA_HOME: join(runtime, 'data'), OPENCODE_DB: join(runtime, 'data', 'opencode', 'opencode.db'),
    OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_PROJECT_CONFIG: 'true', OPENCODE_DISABLE_CLAUDE_CODE: 'true', OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: ['ollama'], small_model: 'ollama/fixture',
      provider: { ollama: { options: { baseURL: address + '/v1', apiKey: 'fixture' } } } }),
    HTTP_PROXY: address, HTTPS_PROXY: address, ALL_PROXY: address, NO_PROXY: '127.0.0.1,localhost,::1',
    NODE_USE_ENV_PROXY: '1', NPM_CONFIG_REGISTRY: address + '/npm/', NPM_CONFIG_FETCH_RETRIES: '0',
  });
  return {
    env,
    async prepareRuntime(executable, childEnv) {
      assert(isAbsolute(executable), 'The installed Windows executable must have an absolute path');
      assert.equal(childEnv.OPENCODE_DB, env.OPENCODE_DB);
      assert.equal(childEnv.XDG_DATA_HOME, env.XDG_DATA_HOME);
      const cli = join(dirname(executable), 'resources', 'app.asar.unpacked', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
      // Let the installed CLI run its own migrations outside the chat PTY, with all providers disabled.
      const options = { cwd: runtime, env: { ...childEnv, OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: [] }) },
        windowsHide: true, timeout: 60000 };
      const { stdout: version } = await exec(cli, ['--version'], options);
      if (/\bv?2\./.test(version)) {
        const { stdout } = await exec(cli, ['session', 'list', '--standalone', '--format', 'json'], options);
        assert.deepEqual(JSON.parse(stdout), [], 'The seed database must start without saved conversations');
      } else {
        const { stdout } = await exec(cli, ['db', 'SELECT count(*) AS saved_sessions FROM session', '--format', 'json'], options);
        assert.deepEqual(JSON.parse(stdout), [{ saved_sessions: 0 }]);
      }
      assert((await stat(env.OPENCODE_DB)).isFile(), 'The packaged CLI must initialize the database used by the app');
    },
    async seedReleaseConversation({ page, workspace, prompt: userPrompt, waitForCompletedTask }) {
      assert(!prompt, 'Each seed provider is scoped to one upgrade conversation');
      prompt = userPrompt;
      const id = await page.evaluate(async ({ baseUrl, prompt, workspace }) => {
        const api = window.accomplish;
        // v0.6.1 tries other configured providers to generate a title. Check existence only.
        const keys = await api.getAllApiKeys();
        if (Object.values(keys).some(key => key.exists)) throw new Error('The seed requires a disposable Windows account with no stored provider keys.');
        await api.setOllamaConfig({ enabled: true, baseUrl, toolMode: 'off', models: [{ id: 'fixture', displayName: 'Upgrade test', size: 1 }] });
        const selectedModel = { provider: 'ollama', model: 'ollama/fixture', baseUrl };
        await api.setSelectedModel(selectedModel);
        await api.setModelContextLimitOverride({ fullId: selectedModel.model, contextWindowTokens: 128000 });
        await api.upsertAgent({ id: 'main', name: 'Main', workspaceRoot: workspace, selectedModel, memoryWriteMode: 'off', skillAutomationMode: 'off' });
        return (await api.startTask({ agentId: 'main', prompt, workingDirectory: workspace })).id;
      }, { baseUrl: address, prompt, workspace });
      const task = await waitForCompletedTask(() => page.evaluate(id => window.accomplish.getTask(id), id), 120000, 150);
      assert(answered, 'The released app completed without calling the loopback provider');
      assert.deepEqual(task.messages.filter(message => ['user', 'assistant'].includes(message.type)).map(({ type, content }) => ({ type, content })),
        [{ type: 'user', content: prompt }, { type: 'assistant', content: answer }], 'The old release must persist both sides of the actual provider conversation');
      return { id, task, answer };
    },
    async close() {
      await new Promise((resolve, reject) => {
        server.close(err => err ? reject(err) : resolve());
        server.closeAllConnections();
      });
    },
  };
}

module.exports = { createUpgradeSeedProvider, rejectProxyTunnel };
