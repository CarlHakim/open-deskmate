import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { installedCli, installedCliVersion } from './installed-cli';
import { listPendingAgentQuestions, respondToAgentQuestion } from '@main/agent-question-api';
import { startPermissionApiServer } from '@main/permission-api';
import { issueToolScope } from '@main/runtime/task-tool-scope';
import { writeTaskHarnessPlugins } from '@main/opencode/task-harness-config';
import { BuildTokenBudgetLedger } from '@main/services/build-mode/token-budget-ledger';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  app: { isPackaged: false, getPath: () => os.tmpdir() },
}));
vi.mock('@main/permissions/policy-engine', () => ({ evaluateInteractivePermissionPolicy: () => ({ action: 'prompt' }) }));
vi.mock('@main/store/taskHistory', () => ({ getTask: () => undefined, updateTaskStatus: vi.fn() }));

const question = {
  question: 'Which report format should I use?',
  options: [{ label: 'Summary', description: 'One page' }, { label: 'Detailed', description: 'Include supporting evidence' }],
};
const execute = promisify(execFile);

function origin(server: ReturnType<typeof createServer>) {
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

it('keeps questions task-scoped and releases pending requests when their runner stops', async () => {
  const taskId = 'question-lifecycle-fixture';
  const api = startPermissionApiServer(0);
  const scope = issueToolScope({ taskId, agentId: 'fixture', build: false, workspace: '.', allowUserQuestions: true });
  try {
    await once(api, 'listening');
    const ask = (authorization?: string) => fetch(origin(api) + '/question', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authorization && { Authorization: authorization }) },
      body: JSON.stringify({ ...question, taskId: 'unrelated-task' }),
    });
    expect((await ask()).status).toBe(403);
    const authorization = 'Bearer ' + scope.token;
    const wait = ask(authorization);
    await vi.waitFor(() => expect(listPendingAgentQuestions(taskId)).toHaveLength(1));
    expect(listPendingAgentQuestions('unrelated-task')).toHaveLength(0);
    expect((await ask(authorization)).status).toBe(409);
    const [request] = listPendingAgentQuestions(taskId);
    respondToAgentQuestion({ requestId: request.id, taskId, decision: 'allow', message: 'A short table.' });
    expect(await (await wait).json()).toEqual({ status: 'answered', customText: 'A short table.' });

    const cancelled = ask(authorization);
    await vi.waitFor(() => expect(listPendingAgentQuestions(taskId)).toHaveLength(1));
    scope.revoke();
    expect(await (await cancelled).json()).toEqual({ status: 'cancelled' });
    expect(listPendingAgentQuestions(taskId)).toHaveLength(0);
    expect((await ask(authorization)).status).toBe(403);
  } finally {
    scope.revoke();
    api.closeAllConnections();
    if (api.listening) await new Promise<void>(resolve => api.close(() => resolve()));
  }
});

it.runIf(process.platform === 'win32').each([false, true])('returns a choice to the waiting native task (Build=%s)', async build => {
  const taskId = build ? 'build-question-fixture' : 'chat-question-fixture';
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'odm-agent-question-'));
  const api = startPermissionApiServer(0);
  const scope = issueToolScope({ taskId, agentId: 'fixture', build, workspace: '.', allowUserQuestions: true });
  const ledger = build ? new BuildTokenBudgetLedger(path.join(root, 'budget.sqlite')) : undefined;
  ledger?.initialize(taskId, 40_000);
  let dispatches = 0;
  let sawAnswer = false;
  let providerError: unknown;
  const model = 'fixture/local';
  const provider = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const payload = JSON.parse(raw);
      if (ledger && (req.url === '/reserve' || req.url === '/settle')) {
        expect(req.headers.authorization).toBe('Bearer synthetic-budget');
        if (req.url === '/reserve') ledger.reserve(taskId, payload.requestId, payload.tokens);
        else ledger.settle(taskId, payload.requestId, payload.tokens, payload.cachedInput);
        res.end('{}');
        return;
      }
      if (req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
      dispatches++;
      const first = dispatches === 1;
      const tools: Array<{ function: { name: string } }> = payload.tools ?? [];
      const name = tools.find(tool =>
        /ask[-_]user[-_]question_{1,2}ask/.test(tool.function.name))?.function.name;
      if (first && !name) throw new Error('The question tool was not offered. Available tools: ' + tools.map(tool => tool.function.name).join(', '));
      if (!first) sawAnswer = payload.messages.some((message: { role: string; content: unknown }) =>
        message.role === 'tool' && JSON.stringify(message.content).includes('Detailed'));
      const delta = first
        ? { role: 'assistant', tool_calls: [{ index: 0, id: 'choose_report', type: 'function',
          function: { name, arguments: JSON.stringify(question) } }] }
        : { role: 'assistant', content: 'I can continue with the detailed report.' };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ id: 'choice', choices: [{ index: 0, delta, finish_reason: first ? 'tool_calls' : 'stop' }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ id: 'choice', choices: [], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } }) + '\n\n');
      res.end('data: [DONE]\n\n');
    } catch (error) {
      providerError = error;
      res.writeHead(500).end();
    }
  });
  let runner: ReturnType<typeof execute> | undefined;
  try {
    await once(api, 'listening');
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const config = path.join(root, 'fixture.json');
    const configHome = path.join(root, 'config');
    const pluginDir = path.join(configHome, 'opencode');
    await fs.mkdir(path.join(pluginDir, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(pluginDir, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3, packages: { '': { dependencies: { '@opencode-ai/plugin': installedCliVersion } } },
    }));
    const skill = path.resolve('skills', 'ask-user-question');
    await fs.writeFile(config, JSON.stringify({
      model, small_model: model, enabled_providers: ['fixture'],
      default_agent: 'fixture',
      agent: { fixture: { mode: 'primary', prompt: 'Ask the user which report format to use through the desktop question tool.' } },
      permission: { '*': 'allow' },
      plugin: writeTaskHarnessPlugins(pluginDir, build),
      mcp: { 'ask-user-question': { codemode: false,
        type: 'local', enabled: true,
        command: [process.execPath, path.join(skill, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(skill, 'src', 'index.ts')],
        environment: { PERMISSION_API_PORT: String((api.address() as AddressInfo).port), OPENDESKMATE_TOOL_SCOPE: '{env:OPENDESKMATE_TOOL_SCOPE}' },
        timeout: 360_000,
      } },
      provider: { fixture: { npm: '@ai-sdk/openai-compatible', options: { baseURL: origin(provider) + '/v1', apiKey: 'fixture' },
        models: { local: { name: 'Local fixture', limit: { context: 16_000, input: 15_000, output: 1000 } } } } },
    }));
    runner = execute(installedCli, ['run', '--standalone', '--agent', 'odm-guarded', '--model', model, '--format', 'json', '--title', 'Report format fixture', 'Ask which report format to use.'], {
      cwd: root, windowsHide: true, timeout: 45_000,
      env: {
        PATH: process.env.PATH, PATHEXT: process.env.PATHEXT, SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec,
        TEMP: root, TMP: root, LOCALAPPDATA: root, APPDATA: root, HOME: root, USERPROFILE: root,
        OPENCODE_TEST_HOME: root, XDG_CONFIG_HOME: configHome, XDG_CACHE_HOME: root, XDG_STATE_HOME: root, XDG_DATA_HOME: root,
        OPENCODE_CONFIG: config, OPENCODE_DB: path.join(root, 'fixture.sqlite'),
        OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true', OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
        OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true', OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false',
        OPENDESKMATE_TOOL_SCOPE: scope.token,
        OPENDESKMATE_BUILD_REQUEST: build ? '1' : '0',
        ...(build && {
          OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: [model.split('/')[0]] }),
          OPENDESKMATE_BUILD_STEERING_DIR: path.join(root, 'steering'),
          OPENDESKMATE_REQUIRE_ACTION_RECOVERY: '1',
          OPENDESKMATE_BUILD_BUDGET_PROVIDER: 'fixture',
          OPENDESKMATE_BUILD_BUDGET_URL: origin(provider),
          OPENDESKMATE_BUILD_BUDGET_KEY: 'synthetic-budget',
        }),
      },
    });
    runner.child.stdin?.end();
    const result = runner.catch(error => ({ error }));
    await vi.waitFor(() => {
      if (providerError) throw providerError;
      expect(listPendingAgentQuestions(taskId)).toHaveLength(1);
    }, { timeout: 25_000 });
    expect(dispatches).toBe(1);
    const [request] = listPendingAgentQuestions(taskId);
    expect(request.options).toEqual(question.options);
    expect(() => respondToAgentQuestion({ requestId: request.id, taskId: 'another-task', decision: 'allow', selectedOptions: ['Detailed'] })).toThrow();
    expect(() => respondToAgentQuestion({ requestId: request.id, taskId, decision: 'allow', selectedOptions: ['Unknown'] })).toThrow();
    respondToAgentQuestion({ requestId: request.id, taskId, decision: 'allow', selectedOptions: ['Detailed'] });
    const finished = await result;
    if ('error' in finished) throw finished.error;
    expect(providerError).toBeUndefined();
    expect(dispatches).toBe(2);
    expect(sawAnswer).toBe(true);
    expect(listPendingAgentQuestions(taskId)).toHaveLength(0);
    if (ledger) expect(ledger.snapshot(taskId)).toMatchObject({ used: 100, reserved: 0 });
  } finally {
    scope.revoke();
    if (runner?.child && runner.child.exitCode === null) runner.child.kill();
    await runner?.catch(() => undefined);
    api.closeAllConnections();
    provider.closeAllConnections();
    if (api.listening) await new Promise<void>(resolve => api.close(() => resolve()));
    if (provider.listening) await new Promise<void>(resolve => provider.close(() => resolve()));
    ledger?.close();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 90_000);
