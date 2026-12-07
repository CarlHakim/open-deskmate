import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { closeBuildTokenBudget, getBuildTokenBudget, getBuildTokenBudgetEnv, setBuildTokenBudget } from '../../../../src/main/services/build-mode/token-budget';
import { installedCli as cli } from './installed-cli';
import { issueToolScope, resolveToolScope } from '../../../../src/main/runtime/task-tool-scope';
import { pendingBuildCorrections, queueBuildCorrection, steeringDirectory } from '../../../../src/main/services/build-mode/steering';

const profile = vi.hoisted(() => ({ directory: '' }));
vi.mock('electron', () => ({ app: { getPath: () => profile.directory } }));

const exec = promisify(execFile);
const plugin = fileURLToPath(new URL('../../../../src/main/opencode/build-budget-transport.ts', import.meta.url));
const guards = fileURLToPath(new URL('../../../../src/main/opencode/request-guards.ts', import.meta.url));

type Recording = { payload: string; authorization?: string; ticket?: string | string[] };
type CliOutput = { stdout: string; log: string };

it('preserves actual spend when a later tool step pauses the same runner', async () => {
  const provider = await startRecordingProvider(4000, { prompt: 40, output: 3, cached: 30 }, async () => 'read');
  try {
    setBuildTokenBudget('one-turn', 5000);
    const result = await provider.run('one-turn', 'Read the current directory and summarize the result.');
    expect(provider.requests).toHaveLength(1);
    expect(result.stdout, result.log).toContain('"buildNoRequestsDispatched":false');
    expect(getBuildTokenBudget('one-turn')).toMatchObject({ used: 43, cachedInput: 30, reserved: 0 });
  } finally { await provider.close(); }
}, 90_000);

it('passes the task lease through the native CLI and retrieves a stored tool result in the same Build session', async () => {
  const task = 'build-wire';
  const scope = issueToolScope({ taskId: task, agentId: 'fixture', workspace: '.', build: true });
  const logs = Array.from({ length: 60 }, (_, seq) => ({ seq, at: '10:29', stream: 'stdout', line: 'fixture log ' + seq }));
  const raw = JSON.stringify({ ok: true, logs, nextCursor: 60, truncated: false });
  let queries = 0;
  const bridge = createServer((req, res) => {
    if (resolveToolScope(req.headers)?.taskId !== task || req.url !== '/build-runtime/get_runtime_logs') { res.writeHead(403); res.end(); return; }
    queries++;
    res.setHeader('content-type', 'application/json'); res.end(raw);
  });
  await new Promise<void>(resolve => bridge.listen(0, '127.0.0.1', resolve));
  const address = bridge.address();
  if (!address || typeof address === 'string') throw new Error('Fixture bridge did not start');
  let step = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 240, output: 10, cached: 10 }, async payload => {
    if (++step === 1) return { tool: 'build-runtime-tools_get_runtime_logs', args: {} };
    if (step === 2) {
      const content = JSON.stringify(JSON.parse(payload).messages.filter((message: {role:string}) => message.role === 'tool'));
      const reference = content.match(/msg_[a-zA-Z0-9_-]+\.prt_[a-zA-Z0-9_-]+\.[a-f0-9]{64}/)?.[0];
      if (reference) return { tool: 'build-runtime-tools_get_prior_result', args: { reference, offset: 122, limit: 30 } };
    }
  }, false, { port: address.port, token: scope.token });
  try {
    setBuildTokenBudget(task, 100_000);
    const result = await provider.run(task, 'Look up runtime logs, then inspect the exact stored original.');
    const calls = provider.requests.map(request => JSON.parse(request.payload));
    const context = JSON.stringify({ tools: calls[0]?.tools?.map((t: {function:{name:string}}) => t.function.name),
      responses: calls.map(call => JSON.stringify(call.messages.at(-1)).slice(0, 320)), cli: result.log.slice(-2800) });
    expect(queries, context).toBe(1);
    expect(calls, context).toHaveLength(3);
    const last = JSON.parse(provider.requests[2].payload).messages.at(-1);
    const page = JSON.parse(last.content);
    expect(page, JSON.stringify(page)).toMatchObject({ status: 'completed', nextOffset: 152, text: raw.slice(122,152) });
  } finally { scope.revoke(); bridge.closeAllConnections(); await new Promise<void>(resolve => bridge.close(() => resolve())); await provider.close(); }
}, 90_000);

it.each([401, 503])('bounds physical provider retries after HTTP %s, retaining unresolved reservations', async status => {
  const task = 'bounded-http-' + status;
  const provider = await startRecordingProvider(4000, { prompt: 40, output: 3, cached: 0 }, async () => ({ httpError: status }));
  try {
    setBuildTokenBudget(task, 50_000);
    const result = await provider.run(task, 'Briefly describe this fixture.');
    expect(provider.requests.length, result.log.slice(-1200)).toBeGreaterThan(0);
    expect(provider.requests.length).toBeLessThanOrEqual(status === 401 ? 1 : 3);
    const snapshot = getBuildTokenBudget(task);
    expect(snapshot.used + snapshot.reserved).toBe(provider.requests.length * 5000);
  } finally { await provider.close(); }
}, 90_000);

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

it('applies a correction to the same guarded session after a tool, without an extra provider request', async () => {
  const correction = 'Keep the existing color and only adjust the spacing.';
  const secondCorrection = 'Use the smaller spacing option.';
  const scope = 'steered-task';
  let step = 0;
  const provider = await startRecordingProvider(4000, { prompt: 40, output: 3, cached: 30 }, async () => {
    if (++step === 1) {
      queueBuildCorrection(steeringDirectory(scope, {}), correction);
      queueBuildCorrection(steeringDirectory(scope, {}), secondCorrection);
      return 'read';
    }
  }, true);
  try {
    setBuildTokenBudget(scope, 20_000);
    const result = await provider.run(scope, 'Read the current directory and summarize the result.');
    expect(provider.requests, result.log.slice(-6000)).toHaveLength(2);
    const messages = JSON.parse(provider.requests[1].payload).messages as { role: string; content: unknown }[];
    expect(messages.some(message => message.role === 'tool')).toBe(true);
    const userContent = messages.filter(message => message.role === 'user').map(message => JSON.stringify(message.content)).join('\n');
    expect(userContent.split(correction)).toHaveLength(2);
    expect(userContent.split(secondCorrection)).toHaveLength(2);
    expect(userContent.indexOf(secondCorrection)).toBeGreaterThan(userContent.indexOf(correction));
    expect(pendingBuildCorrections(steeringDirectory(scope, {}))).toEqual([]);
    expect(getBuildTokenBudget(scope).used).toBe(86);
  } finally { await provider.close(); }
}, 90_000);

type FixtureReply = 'read' | { tool: string; args: Record<string, unknown> } | { httpError: number };
async function startRecordingProvider(inputLimit: number, usage: { prompt: number; cached: number; output: number },
  beforeReply?: (payload: string) => Promise<void | FixtureReply>, fragmentUsage = false,
  runtimeMcp?: { port: number; token: string }) {
  const directory = await mkdtemp(path.join(tmpdir(), 'opendeskmate-budget-'));
  profile.directory = directory;
  const requests: Recording[] = [];
  const server = createServer(async (req, res) => {
    let payload = '';
    for await (const chunk of req) payload += chunk;
    requests.push({ payload, authorization: req.headers.authorization, ticket: req.headers['x-opendeskmate-budget-ticket'] });
    const tool = await beforeReply?.(payload);
    if (tool && typeof tool === 'object' && 'httpError' in tool) {
      res.writeHead(tool.httpError, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Fixture HTTP ' + tool.httpError } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = (value: object) => res.write('data: ' + JSON.stringify(value) + '\n\n');
    if (tool) {
      const call = tool === 'read' ? { tool: 'read', args: { filePath: directory } } : tool;
      event({ id: 'one', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{
        index: 0, id: 'fixture_call_' + requests.length, type: 'function', function: { name: call.tool, arguments: JSON.stringify(call.args) },
      }] }, finish_reason: 'tool_calls' }] });
    } else {
      event({ id: 'one', choices: [{ index: 0, delta: { role: 'assistant', content: 'Finished.' }, finish_reason: 'stop' }] });
    }
    const totals = { id: 'one', choices: [], usage: { prompt_tokens: usage.prompt, completion_tokens: usage.output,
      total_tokens: usage.prompt + usage.output, prompt_tokens_details: { cached_tokens: usage.cached } } };
    if (fragmentUsage) {
      const record = 'data: ' + JSON.stringify(totals) + '\r\n\r\n';
      for (let i = 0; i < record.length; i += 17) {
        res.write(record.slice(i, i + 17));
        await new Promise(resolve => setTimeout(resolve, 2));
      }
    } else {
      event(totals);
    }
    event(totals); // Some streams repeat cumulative usage before [DONE].
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Local test server did not start');
  const base = 'http://127.0.0.1:' + address.port;
  // A resolved fixture lock avoids installing plugin types from npm.
  const configHome = path.join(directory, 'config', 'opencode');
  await mkdir(path.join(configHome, 'node_modules'), { recursive: true });
  await writeFile(path.join(configHome, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies: { '@opencode-ai/plugin': '1.15.11' } } },
  }));
  const config = {
    enabled_providers: ['fixture'], model: 'fixture/budget-model', small_model: 'fixture/budget-model',
    provider: { fixture: {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: base + '/v1', apiKey: 'fixture-key' },
      models: { 'budget-model': { name: 'Budget fixture', limit: { input: inputLimit, context: inputLimit + 1000, output: 1000 } } },
    } },
  };
  const skill = path.resolve('skills', 'build-runtime-tools');
  const mcp = runtimeMcp ? { 'build-runtime-tools': { type: 'local', enabled: true,
    command: [process.execPath, path.join(skill, 'node_modules', 'tsx', 'dist', 'cli.cjs'), path.join(skill, 'src', 'index.ts')],
    environment: { ACCOMPLISH_BUILD_MODE: '1', ACCOMPLISH_AGENT_ID: 'fixture', BUILD_RUNTIME_TOOLS_API_PORT: String(runtimeMcp.port),
      OPENDESKMATE_TOOL_SCOPE: '{env:OPENDESKMATE_TOOL_SCOPE}' } } } : {};
  const enabled = path.join(directory, 'fixture.json');
  const missing = path.join(directory, 'missing-plugin.json');
  await writeFile(enabled, JSON.stringify({ ...config, mcp, permission: { 'build-runtime-tools_*': 'allow' },
    plugin: [pathToFileURL(guards).href, pathToFileURL(plugin).href] }));
  await writeFile(missing, JSON.stringify(config));
  return {
    requests,
    async run(scope: string, prompt: string, enablePlugin = true) {
      const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMP: tmpdir(),
        HOME: directory, USERPROFILE: directory, OPENCODE_TEST_HOME: directory, OPENCODE_CONFIG: enablePlugin ? enabled : missing,
        XDG_CONFIG_HOME: path.join(directory, 'config'), XDG_CACHE_HOME: path.join(directory, 'cache'),
        XDG_DATA_HOME: path.join(directory, 'data'), XDG_STATE_HOME: path.join(directory, 'state'),
        // Separate runner DBs make concurrency independent of OpenCode's session locking.
        OPENCODE_DB: path.join(directory, randomUUID() + '.sqlite'),
        OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: ['opendeskmate-budget-guard-pending'] }),
        OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false', OPENDESKMATE_BUILD_REQUEST: '1',
        OPENDESKMATE_BUILD_STEERING_DIR: steeringDirectory(scope, {}),
        OPENDESKMATE_BUILD_BUDGET_PROVIDER: 'fixture', ...await getBuildTokenBudgetEnv(scope),
        ...(runtimeMcp ? { OPENDESKMATE_TOOL_SCOPE: runtimeMcp.token } : {}),
      };
      const result = exec(cli, ['run', '--print-logs', '--model', 'fixture/budget-model', '--format', 'json', '--title', 'Fixture', prompt], {
        cwd: directory, env, timeout: 60_000, windowsHide: true,
      });
      result.child.stdin?.end();
      return result.then(r => ({ stdout: r.stdout, log: r.stdout + r.stderr }),
        e => ({ stdout: String(e.stdout), log: String(e.stdout) + String(e.stderr) + String(e.message) }));
    },
    async close() {
      closeBuildTokenBudget();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

it('gates the bundled CLI before HTTP dispatch and settles completed streamed usage including cache reads', async () => {
  const provider = await startRecordingProvider(4000, { prompt: 40, output: 3, cached: 30 });
  const scope = 'recording-provider';
  try {
    setBuildTokenBudget(scope, 10);
    const denied = await provider.run(scope, 'Say Finished.');
    expect(provider.requests, denied.log).toHaveLength(0);
    const errors = denied.stdout.split(/\r?\n/).filter(line => line.startsWith('{'))
      .map(line => JSON.parse(line)).filter(message => message.type === 'error');
    expect(errors.some(message => message.buildNoRequestsDispatched === true && JSON.stringify(message.error).includes('10 available')), denied.log).toBe(true);
    expect(getBuildTokenBudget(scope)).toMatchObject({ used: 0, reserved: 0, remaining: 10 });
    setBuildTokenBudget(scope, 5000);
    const accepted = await provider.run(scope, 'Say Finished.');
    expect(provider.requests, accepted.log).toHaveLength(1);
    expect(provider.requests[0].payload).toContain('Say Finished.');
    expect(provider.requests[0].ticket).toBeUndefined();
    expect(provider.requests[0].authorization).toBe('Bearer fixture-key');
    expect(getBuildTokenBudget(scope)).toEqual({ limit: 5000, used: 43, cachedInput: 30, reserved: 0, remaining: 4957 });
    const missing = await provider.run(scope, 'Say Finished.', false);
    expect(missing.log).toMatch(/not found|ModelNotFound|ProviderModelNotFound|no providers/i);
    expect(provider.requests, missing.log).toHaveLength(1);
  } finally {
    await provider.close();
  }
}, 150_000);

it('shares 20,000 tokens across overlapping 12,000-token CLI requests, retries, and ledger restart', async () => {
  const firstReceived = gate();
  const finishFirst = gate();
  const retryReceived = gate();
  const finishRetry = gate();
  const provider = await startRecordingProvider(11_000, { prompt: 5_990, cached: 5_500, output: 10 }, async payload => {
    if (payload.includes('hold-first')) {
      firstReceived.open();
      await finishFirst.wait;
    } else if (payload.includes('hold-retry')) {
      retryReceived.open();
      await finishRetry.wait;
    }
  });
  const scope = 'one-task';
  const runners: Promise<CliOutput>[] = [];
  const start = (prompt: string) => {
    const run = provider.run(scope, prompt);
    runners.push(run);
    return run;
  };
  const waitForProvider = async (received: ReturnType<typeof gate>, run: Promise<CliOutput>) => {
    await Promise.race([received.wait, run.then(result => { throw new Error('CLI exited before reaching HTTP provider: ' + result.log); })]);
  };
  try {
    setBuildTokenBudget(scope, 20_000);
    const first = start('hold-first');
    await waitForProvider(firstReceived, first);
    expect(getBuildTokenBudget(scope)).toEqual({ limit: 20_000, used: 0, reserved: 12_000, remaining: 8_000 });
    const blocked = await start('parallel-blocked');
    expect(blocked.stdout).toContain('8,000 available');
    expect(provider.requests).toHaveLength(1);

    finishFirst.open();
    await first;
    expect(getBuildTokenBudget(scope)).toEqual({ limit: 20_000, used: 6_000, cachedInput: 5_500, reserved: 0, remaining: 14_000 });
    const retry = start('hold-retry');
    await waitForProvider(retryReceived, retry);
    expect(provider.requests).toHaveLength(2);

    // Reopen the real SQLite database while the provider still holds the second
    // request. The old CLI cannot settle against the restarted broker's new key.
    closeBuildTokenBudget();
    const restarted = await start('restart-blocked');
    expect(restarted.stdout).toContain('2,000 available');
    expect(provider.requests).toHaveLength(2);
    finishRetry.open();
    await retry;
    expect(getBuildTokenBudget(scope)).toEqual({ limit: 20_000, used: 6_000, cachedInput: 5_500, reserved: 12_000, remaining: 2_000 });

    setBuildTokenBudget(scope, 30_000);
    const resumed = await start('raised-limit-resume');
    expect(provider.requests, resumed.log).toHaveLength(3);
    expect(provider.requests.map(request => request.payload).join('\n')).not.toMatch(/parallel-blocked|restart-blocked/);
    expect(getBuildTokenBudget(scope)).toEqual({ limit: 30_000, used: 12_000, cachedInput: 11_000, reserved: 12_000, remaining: 6_000 });
  } finally {
    finishFirst.open();
    finishRetry.open();
    await Promise.allSettled(runners);
    await provider.close();
  }
}, 240_000);
