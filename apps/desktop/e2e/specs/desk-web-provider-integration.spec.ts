import { _electron as electron, expect, request, test, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { webProfiles } from '../../../../packages/shared/src/types/desk-web';

type Turn = {
  prompt: string;
  answer: string;
  requests: string[];
  tools: string[][];
  hold?: Promise<void>;
  inspect?: boolean;
};
const turn = (name: string): Turn => ({
  prompt: name + ' ' + randomUUID(),
  answer: 'Reply ' + randomUUID(),
  requests: [],
  tools: [],
});

// Only the provider is simulated. The actual Windows gateway, runtime and
// OpenCode handle session selection, persisted context and tool permissions.
async function localProvider(turns: Turn[]) {
  const server = createServer(async (req, res) => {
    // Gateway tasks verify that the configured Ollama model is installed
    // before starting OpenCode, even with a compatible chat endpoint.
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'fixture' }] }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return void res.writeHead(403).end();
    try {
      const blocks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 4_000_000) return void res.writeHead(413).end();
        blocks.push(chunk);
      }
      const raw = Buffer.concat(blocks).toString('utf8');
      const body = JSON.parse(raw);
      const query = JSON.stringify(
        body.messages?.filter((m: { role: string }) => m.role === 'user').at(-1)?.content || ''
      );
      const selected = turns.find((t) => query.includes(t.prompt));
      if (body.model !== 'fixture') return void res.writeHead(400).end();
      const answer = selected?.answer || 'Test conversation';
      if (selected && body.stream) {
        selected.requests.push(raw);
        selected.tools.push((body.tools || []).map((tool: { function: { name: string } }) => tool.function?.name));
        if (selected.hold) {
          await selected.hold;
          if (res.destroyed) return;
        }
      }
      const usage = { prompt_tokens: 120, completion_tokens: 16, total_tokens: 136 };
      const meta = { id: 'chatcmpl-' + randomUUID(), model: 'fixture', created: Math.floor(Date.now() / 1000) };
      if (!body.stream) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            ...meta,
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }],
            usage,
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const step = selected?.inspect ? selected.requests.length : 0;
      const tool = ['project_list', 'project_search', 'project_check', 'project_git_status'][step - 1];
      const use = tool && selected?.tools.at(-1)?.includes(tool);
      for (const [delta, finish_reason] of [
        [
          use
            ? {
                role: 'assistant',
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_' + step,
                    type: 'function',
                    function: {
                      name: tool,
                      arguments: JSON.stringify(step === 2 ? { query: 'scoped needle' } : {}),
                    },
                  },
                ],
              }
            : { role: 'assistant', content: answer },
          null,
        ],
        [{}, use ? 'tool_calls' : 'stop'],
      ])
        res.write(
          'data: ' +
            JSON.stringify({
              ...meta,
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta, finish_reason }],
              usage,
            }) +
            '\n\n'
        );
      await delay(250);
      res.end('data: [DONE]\n\n');
    } catch {
      res.end();
    }
  });
  server.on('connect', (_req, socket) => socket.destroy());
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Missing local address');
  const url = 'http://127.0.0.1:' + addr.port;
  return {
    url,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function localEnv(dir: string, url: string) {
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k, v]) =>
        v !== undefined &&
        !/(token|secret|password|credential|api_?key)|^(AWS|AZURE|GOOGLE|GEMINI|ANTHROPIC|OPENAI|OPENCODE|XAI|MINIMAX|OPENROUTER|OPENDESKMATE)_/i.test(
          k
        )
    )
  ) as Record<string, string>;
  return {
    ...clean,
    NODE_ENV: 'test',
    E2E_SKIP_AUTH: '1',
    E2E_MOCK_TASK_EVENTS: '0',
    TEMP: dir,
    TMP: dir,
    TMPDIR: dir,
    CLEAN_START: '0',
    USERPROFILE: dir,
    HOME: dir,
    APPDATA: join(dir, 'roaming'),
    LOCALAPPDATA: join(dir, 'local'),
    XDG_CACHE_HOME: join(dir, 'cache'),
    XDG_STATE_HOME: join(dir, 'state'),
    XDG_DATA_HOME: join(dir, 'data'),
    XDG_CONFIG_HOME: join(dir, 'config'),
    OPENCODE_TEST_HOME: dir,
    OPENCODE_DB: join(dir, 'data', 'opencode', 'opencode.db'),
    OPENCODE_DISABLE_MODELS_FETCH: 'true',
    OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
    OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
    OPENCODE_DISABLE_CLAUDE_CODE: 'true',
    OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      enabled_providers: ['ollama'],
      small_model: 'ollama/fixture',
      provider: { ollama: { options: { baseURL: url + '/v1', apiKey: 'fixture' } } },
    }),
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    ALL_PROXY: url,
    NO_PROXY: '127.0.0.1,localhost,::1',
    NODE_USE_ENV_PROXY: '1',
    NPM_CONFIG_REGISTRY: url + '/npm/',
    NPM_CONFIG_FETCH_RETRIES: '0',
  };
}

async function pair(pc: Page, client: APIRequestContext, name: string, profile: 'Chat' | 'Monitor' | 'Build') {
  const { code } = await pc.evaluate(() => window.accomplish.webAdmin({ op: 'code' }));
  const result = await client.post('/web/pair', { data: { input: { code, name } } });
  expect(result.ok()).toBe(true);
  const { pending } = await pc.evaluate(() => window.accomplish.webAdmin({ op: 'status' }));
  expect((await result.json()).check).toBe(pending!.check);
  await pc.evaluate(
    ({ id, profile, grants }) =>
      window.accomplish.webAdmin({ op: 'approve', id, profile, grants, projects: ['*'] }),
    {
      id: pending!.id,
      profile,
      grants: profile === 'Build' ? [...webProfiles[profile], 'increase'] : webProfiles[profile],
    }
  );
}
const send = (client: APIRequestContext, op: string, input: Record<string, unknown>, id = randomUUID()) =>
  client.post('/web/request', { data: { op, input, id } });
async function read(client: APIRequestContext, op: string, input: Record<string, unknown>, id = randomUUID()) {
  const response = await send(client, op, input, id);
  const data = await response.json();
  if (!response.ok()) throw Error(op + ' ' + response.status() + ' ' + String(data.error).slice(0, 200));
  return data;
}
async function waitForReply(client: APIRequestContext, taskId: string, expected: Turn) {
  let task;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    task = (await read(client, 'read', { taskId })).task;
    if (
      task.status === 'completed' &&
      task.messages.some((m: { content: string }) => m.content.includes(expected.answer)) &&
      !(await read(client, 'task.pending', { taskId })).running
    )
      return;
    if (['failed', 'cancelled', 'interrupted'].includes(task.status)) break;
    await delay(500);
  }
  throw Error(
    'OpenCode returned ' +
      task?.status +
      ' for ' +
      expected.prompt.split(' ')[0] +
      ', provider calls ' +
      expected.requests.length +
      ', ' +
      String(task?.result?.error || task?.messages.at(-1)?.content).slice(0, 400)
  );
}

async function checkLegacyClients(pc: Page, origin: string, browser: APIRequestContext, dir: string, turns: Turn[]) {
  const token = randomUUID();
  await pc.evaluate(async (token) => {
    const api = window.accomplish;
    const { config } = await api.getGatewayConfig();
    const settings = await api.getAppSettings();
    if (config.tailscaleMode !== 'off' || settings.webhookBindMode !== 'localhost')
      throw Error('Expected the isolated local gateway.');
    await api.setGatewayToken(token);
    await api.setGatewayConfig({ ...config, authMode: 'token' });
    await api.setMobileNodesEnabled(true);
  }, token);
  const automation = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { Authorization: 'Bearer ' + token },
  });
  const companion = await request.newContext({ baseURL: origin });
  try {
    const rpc = { data: { jsonrpc: '2.0', id: 1, method: 'health' } };
    expect((await browser.post('/gateway/rpc', rpc)).status()).toBe(401);
    expect(
      (
        await automation.post('/web/session', {
          data: { input: {} },
          headers: { Origin: origin, 'X-ODM-Web': '1' },
        })
      ).status()
    ).toBe(401);
    expect((await automation.post('/gateway/rpc', rpc).then((r) => r.json())).result.ok).toBe(true);
    // The local WebChat and incoming hooks share these URLs. Only normal
    // webhook dispatches belong in the automation history, one row per turn.
    const history = () => pc.evaluate(() => window.accomplish.listAutomationRuns());
    expect(await history()).toEqual([]);
    const trigger = async (label: string, existing?: string) => {
      const fixture = turn(label);
      turns.push(fixture);
      const reply = await automation.post(existing ? '/tasks/' + existing + '/turns' : '/tasks', {
        headers: label === 'Classic' ? { 'X-ODM-WebChat': '1' } : {},
        data: { agentId: 'main', prompt: fixture.prompt, privacyMode: label === 'PrivateHook' ? 'incognito' : 'normal' },
      });
      if (reply.status() !== 200) {
        const { error } = await reply.json();
        throw Error(label + ' dispatch failed (' + reply.status() + ') ' + String(error).slice(0, 250));
      }
      const { taskId } = await reply.json();
      // Follow up as soon as the first result is visible, including during
      // the task manager's short cleanup period. Send the follow-up only once.
      await expect.poll(
        () => pc.evaluate(async ({ id, answer }) => {
          const task = await window.accomplish.getTask(id, 'main');
          return task?.status === 'completed' && task.messages.some(m => m.content.includes(answer));
        }, { id: taskId, answer: fixture.answer }),
        { timeout: 60000, intervals: label === 'Webhook' ? [50] : [100, 250, 500] }
      ).toBe(true);
      return taskId;
    };
    const taskId = await trigger('Webhook');
    expect(await trigger('FollowUpHook', taskId)).toBe(taskId);
    await trigger('Classic');
    await trigger('PrivateHook');
    const rows = await history();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map(row => row.id)).size).toBe(2);
    for (const row of rows) {
      expect(row).toMatchObject({ status: 'success', trigger: 'webhook', agentId: 'main', taskId, totalTokens: 136 });
    }
    for (const secret of [token, ...turns.flatMap(t => [t.prompt, t.answer])])
      expect(JSON.stringify(rows)).not.toContain(secret);
    const text = 'disposable attachment';
    const file = await automation
      .post('/webchat/uploads', {
        data: { filename: 'proof.txt', dataBase64: Buffer.from(text).toString('base64') },
      })
      .then((r) => r.json());
    expect(file.ok).toBe(true);
    expect(resolve(file.file.path).startsWith(join(dir, 'opendeskmate-web-uploads') + '\\')).toBe(true);
    expect(await readFile(file.file.path, 'utf8')).toBe(text);
    expect((await companion.get('/nodes/companion')).status()).toBe(200);
    const nodeId = randomUUID();
    const pair = await companion
      .post('/nodes/pair', { data: { nodeId, displayName: 'Test companion' } })
      .then((r) => r.json());
    expect(pair.status).toBe('pending');
    await pc.evaluate((requestId) => window.accomplish.approveNodePairing(requestId), pair.request.requestId);
    const check = () => companion.get('/nodes/pair/status?nodeId=' + nodeId).then((r) => r.json());
    expect((await check()).status).toBe('approved');
    expect((await companion.post('/gateway/rpc', rpc)).status()).toBe(401);
    expect((await browser.post('/nodes/commands/result', { data: {} })).status()).toBe(401);
    // Missing authorization state must render an error, never start an external exchange.
    const callback = await companion.get('/api/opendeskmate/callback');
    expect(callback.status()).toBe(200);
    expect(await callback.text()).not.toContain('OAuth connection completed and token stored.');
    await pc.evaluate(() => window.accomplish.webAdmin({ op: 'disable' }));
    expect((await check()).status).toBe('approved');
    expect((await automation.post('/gateway/rpc', rpc).then((r) => r.json())).result.ok).toBe(true);
    expect((await browser.get('/tasks')).status()).toBe(401);
  } finally {
    await Promise.allSettled([automation.dispose(), companion.dispose()]);
  }
}

test('Windows Web uses the actual OpenCode session for follow-ups and isolates Incognito context', async () => {
  test.setTimeout(300000);
  const first = turn('First'),
    again = turn('Again'),
    fresh = turn('Private'),
    more = turn('PrivateMore');
  const turns = [first, again, fresh, more];
  const dir = await mkdtemp(join(tmpdir(), 'odm-web-local-'));
  const root = join(dir, 'project');
  const profile = join(dir, 'profile');
  // Launch via package.json so app.getAppPath() resolves the installed CLI.
  const main = resolve(fileURLToPath(new URL('../../', import.meta.url)));
  const provider = await localProvider(turns);
  const clients: APIRequestContext[] = [];
  try {
    await mkdir(root);
    await mkdir(join(dir, 'data', 'opencode'), { recursive: true });
    const host = await electron.launch({
      args: [main, '--e2e-skip-auth', '--user-data-dir=' + profile],
      env: localEnv(dir, provider.url),
    });
    try {
      expect(await host.evaluate(({ app }) => app.getPath('userData'))).toBe(profile);
      const pc = await host.firstWindow();
      await pc.waitForFunction(() => !!window.accomplish && !!document.querySelector('#root')?.childElementCount);
      const workspace = await pc.evaluate(() =>
        window.accomplish.getBuildWorkspaceFingerprint({ agentId: 'main' })
      );
      expect(resolve(workspace.workspaceRoot)).toBe(join(profile, 'agent-workspaces', 'main'));
      const status = await pc.evaluate(
        async ({ baseUrl, root }) => {
          const api = window.accomplish;
          if (Object.values(await api.getAllApiKeys()).some((key) => key.exists))
            throw Error('Use an isolated test profile.');
          await api.setOllamaConfig({
            enabled: true,
            baseUrl,
            toolMode: 'off',
            models: [{ id: 'fixture', displayName: 'Fixture', size: 1 }],
          });
          const selectedModel = { provider: 'ollama', model: 'ollama/fixture', baseUrl };
          await api.setSelectedModel(selectedModel);
          await api.setModelContextLimitOverride({ fullId: 'ollama/fixture', contextWindowTokens: 128000 });
          await api.setWorkspaceRoot(root);
          await api.upsertAgent({
            id: 'main',
            name: 'Main',
            workspaceRoot: root,
            selectedModel,
            memoryWriteMode: 'off',
            skillAutomationMode: 'off',
          });
          await api.webAdmin({ op: 'enable' });
          return (await api.getGatewayConfig()).status;
        },
        { baseUrl: provider.url, root }
      );
      const origin = new URL(status.localUrl).origin;
      expect(new URL(origin).hostname).toBe('127.0.0.1');
      expect(new URL(origin).port).not.toBe('18888');
      for (const profile of ['Chat', 'Monitor', 'Build', 'Build'] as const) {
        const client = await request.newContext({
          baseURL: origin,
          extraHTTPHeaders: { Origin: origin, 'X-ODM-Web': '1' },
        });
        clients.push(client);
        await pair(pc, client, profile + ' test ' + clients.length, profile);
      }
      const [writer, watcher] = clients;
      const agentId = 'main';
      const original = { agentId, prompt: first.prompt };
      expect((await send(watcher, 'task.start', original)).status()).toBe(400);
      expect(first.requests).toHaveLength(0);
      const action = randomUUID();
      const { taskId } = await read(writer, 'task.start', original, action);
      await waitForReply(watcher, taskId, first);
      expect((await read(writer, 'task.start', original, action)).taskId).toBe(taskId);
      async function follow(taskId: string, turn: Turn) {
        const { revision } = await read(writer, 'task.pending', { taskId });
        const input = { taskId, revision, prompt: turn.prompt };
        const reply = await read(writer, 'task.continue', input);
        expect(reply.taskId).toBe(taskId);
        await waitForReply(writer, taskId, turn);
      }
      await follow(taskId, again);
      const secret = await read(writer, 'task.start', { agentId, privacyMode: 'incognito', prompt: fresh.prompt });
      await waitForReply(writer, secret.taskId, fresh);
      expect((await send(watcher, 'read', { taskId: secret.taskId })).status()).toBe(400);
      await follow(secret.taskId, more);
      for (const turn of turns) {
        expect(turn.requests.length, turn.prompt.split(' ')[0]).toBe(1);
        expect(turn.tools.flat().filter((name) => name !== 'ask-user-question_ask')).toEqual([]);
      }
      for (const marker of [first.prompt, first.answer]) expect(again.requests[0].includes(marker)).toBe(true);
      for (const marker of [first.prompt, first.answer, again.prompt, again.answer]) {
        expect(fresh.requests[0].includes(marker)).toBe(false);
        expect(more.requests[0].includes(marker)).toBe(false);
      }
      for (const marker of [fresh.prompt, fresh.answer]) expect(more.requests[0].includes(marker)).toBe(true);
      expect(JSON.stringify(await read(writer, 'history', { agentId })).includes(secret.taskId)).toBe(false);
      const builder = clients[2];
      const project = await read(builder, 'newProject', { agentId, name: 'Small build' });
      const build = turn('Explain the calculation of two plus two without editing any files.');
      turns.push(build);
      const run = await read(builder, 'task.start', {
        agentId,
        projectId: project.id,
        buildMode: true,
        prompt: build.prompt,
        limit: 1,
      });
      expect(run.taskId).toBeTruthy();
      const pending = () => read(builder, 'task.pending', { taskId: run.taskId });
      await expect.poll(async () => (await pending()).running, { timeout: 60000 }).toBe(false);
      const pause = await pending();
      if (!pause.budget?.paused) {
        const detail = await read(builder, 'read', { taskId: run.taskId });
        throw Error(
          'Expected pause, received ' +
            JSON.stringify([
              detail.task.status,
              detail.task.result?.error,
              pause.budget,
              build.requests.length,
            ]).slice(0, 600)
        );
      }
      expect(build.requests.length).toBe(0);
      const increase = {
        taskId: run.taskId,
        projectId: project.id,
        revision: pause.revision,
        limit: 500000,
        resume: true,
      };
      const key = randomUUID();
      expect((await send(watcher, 'task.budget', increase)).status()).toBe(400);
      expect((await read(builder, 'task.budget', increase, key)).taskId).toBe(run.taskId);
      expect((await read(builder, 'task.budget', increase, key)).taskId).toBe(run.taskId);
      await waitForReply(watcher, run.taskId, build);
      expect(build.requests.length).toBe(1);
      const final = await pending();
      expect(final.budget.used).toBe(136);
      expect(final.budget.reserved).toBe(0);
      expect((await read(watcher, 'task.pending', { taskId: run.taskId })).budget).toEqual(final.budget);
      const tablet = clients[3];
      const next = turn('Explain the calculation of three plus three without making changes.');
      turns.push(next);
      const target = { taskId: run.taskId, projectId: project.id };
      await read(builder, 'task.budget', { ...target, revision: final.revision, limit: 137 });
      const revised = await pending();
      expect(revised.budget.limit).toBe(137);
      const another = await read(tablet, 'task.continue', {
        ...target,
        prompt: next.prompt,
        revision: revised.revision,
      });
      expect(another.taskId).toBe(run.taskId);
      await expect.poll(async () => (await pending()).running, { timeout: 60000 }).toBe(false);
      const blocked = await pending();
      expect(blocked.budget.paused).toBe(true);
      expect(blocked.budget.used).toBe(136);
      expect(next.requests.length).toBe(0);
      const approval = { ...increase, revision: blocked.revision };
      const approvalId = randomUUID();
      const results = await Promise.all([
        send(tablet, 'task.budget', approval, approvalId),
        send(builder, 'task.budget', approval),
      ]);
      expect(results.map((x) => x.status()).sort()).toEqual([200, 400]);
      if (results[0].ok())
        expect((await read(tablet, 'task.budget', approval, approvalId)).taskId).toBe(run.taskId);
      await waitForReply(watcher, run.taskId, next);
      expect(build.requests.length).toBe(1);
      expect(next.requests.length).toBe(1);
      const updated = await pending();
      expect(updated.budget.used).toBe(272);
      expect(updated.budget.reserved).toBe(0);
      expect((await read(tablet, 'task.pending', target)).budget).toEqual(updated.budget);
      const last = turn('Explain the calculation of four plus four without editing any files.');
      turns.push(last);
      let release!: () => void;
      last.hold = new Promise<void>((done) => {
        release = done;
      });
      try {
        await read(tablet, 'task.continue', { ...target, prompt: last.prompt, revision: updated.revision });
        await expect.poll(() => last.requests.length, { timeout: 60000 }).toBe(1);
        const working = await pending();
        expect(working.running).toBe(true);
        const stop = { ...target, revision: working.revision };
        const stopId = randomUUID();
        expect((await send(watcher, 'task.stop', stop)).status()).toBe(400);
        expect((await read(builder, 'task.stop', stop, stopId)).taskId).toBe(run.taskId);
        expect((await read(builder, 'action.result', { actionId: stopId })).taskId).toBe(run.taskId);
        expect((await read(builder, 'task.stop', stop, stopId)).taskId).toBe(run.taskId);
        await expect.poll(async () => (await pending()).running, { timeout: 20000 }).toBe(false);
      } finally {
        release();
      }
      await delay(1200);
      const stopped = await read(watcher, 'read', { taskId: run.taskId });
      expect(['cancelled', 'interrupted']).toContain(stopped.task.status);
      expect(JSON.stringify(stopped.task.messages)).not.toContain(last.answer);
      expect(last.requests.length).toBe(1);
      expect((await pending()).running).toBe(false);
      // Exercise the real child process and its per-run project tools. The
      // provider cannot find the unpredictable value from the prompt.
      await pc.evaluate(
        (baseUrl) =>
          window.accomplish.setOllamaConfig({
            enabled: true,
            baseUrl,
            toolMode: 'workspace-edit',
            models: [{ id: 'fixture', displayName: 'Fixture', size: 1 }],
          }),
        provider.url
      );
      const scoped = await read(builder, 'newProject', { agentId, name: 'Restricted project' });
      const file = { project: scoped.id, path: 'source.txt' };
      await read(builder, 'tools.create', file);
      const start = await read(builder, 'tools.read', file);
      const marker = randomUUID();
      await read(builder, 'tools.save', { ...file, version: start.version, text: 'scoped needle ' + marker });
      expect((await read(builder, 'tools.projectChecks', { project: scoped.id })).checked).toBe(1);
      expect((await read(builder, 'tools.projectGit', { project: scoped.id })).repository).toBe(false);
      for (const op of ['tools.terminals', 'tools.git', 'tools.runChecks', 'tools.start']) {
        expect((await send(builder, op, { project: scoped.id })).status()).toBe(400);
      }
      const inspection: Turn = {
        ...turn(
          'List files, search for scoped needle, check syntax and review Git status in this folder. Make no changes.'
        ),
        inspect: true,
      };
      turns.push(inspection);
      const inspectRun = await read(builder, 'task.start', {
        agentId,
        projectId: scoped.id,
        buildMode: true,
        prompt: inspection.prompt,
        limit: 500000,
      });
      await waitForReply(watcher, inspectRun.taskId, inspection);
      const projectTools = ['read', 'project_list', 'project_search', 'project_check', 'project_git_status'];
      expect(inspection.tools[0]).toEqual(expect.arrayContaining(projectTools));
      expect(
        inspection.tools
          .flat()
          .filter((name) => ![...projectTools, 'edit', 'write', 'ask-user-question_ask'].includes(name))
      ).toEqual([]);
      expect(inspection.requests.length).toBe(5);
      const toolResults = inspection.requests.map((raw) =>
        JSON.parse(raw).messages.filter((row: { role: string }) => row.role === 'tool')
      );
      expect(JSON.stringify(toolResults[1])).toContain('source.txt');
      expect(JSON.stringify(toolResults[2])).toContain(marker);
      expect(toolResults[3].at(-1)?.content).toContain('"checked":1');
      expect(toolResults[4].at(-1)?.content).toContain('"repository":false');
      expect(resolve(await host.evaluate(({ app }) => app.getPath('temp')))).toBe(resolve(dir));
      await checkLegacyClients(pc, origin, writer, dir, turns);
    } finally {
      await host.close();
    }
  } finally {
    await Promise.allSettled(clients.map((client) => client.dispose()));
    await provider.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
});
