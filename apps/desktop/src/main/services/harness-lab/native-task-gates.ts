import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { getBundledOpenCodeVersion, getOpenCodeCliPath } from '../../opencode/cli-path';
import { readLastChatReply } from '../../opencode/last-chat-reply';
import { StreamParser } from '../../opencode/stream-parser';
import { projectTaskHarness, writeTaskHarnessPlugins } from '../../opencode/task-harness-config';
import { BuildTokenBudgetLedger } from '../build-mode/token-budget-ledger';
import type { WorkspaceHarnessBundle } from './workspace-versions';

const fixtureModel = 'fixture/local';
const refusalReason = 'Synthetic allowance reached.';

function readTurn(stdout: string) {
  const turn = { session: '', text: '', stopped: false, refusedBeforeDispatch: false };
  const parser = new StreamParser();
  parser.on('error', () => { /* An incomplete stream can still have a durable terminal receipt. */ });
  parser.on('message', message => {
    if (message.type === 'step_start') turn.session ||= message.part.sessionID;
    if (turn.session && message.sessionID && turn.session !== message.sessionID) return;
    if (message.type === 'text') turn.text += message.part.text;
    if (message.type === 'step_finish') turn.stopped = ['stop', 'end_turn'].includes(message.part.reason);
    if (message.type === 'error' && message.buildNoRequestsDispatched === true) {
      turn.refusedBeforeDispatch = JSON.stringify(message.error).includes(refusalReason);
    }
  });
  parser.feed(stdout);
  parser.flush();
  return turn;
}

function confirmedAnswer(stdout: string, database: string, started: number, expected: string) {
  const turn = readTurn(stdout);
  if (!turn.session) return false;
  if (turn.stopped && turn.text.trim()) return turn.text.trim() === expected;
  // A Windows CLI can exit after the final step_start while the completed answer is already committed.
  // Read only the final reply to this invocation's user turn in its synthetic profile.
  const parts = readLastChatReply(database, turn.session, started)?.at(-1)?.parts;
  return !!parts && parts.filter(part => part.type === 'text').map(part => part.text).join('').trim() === expected;
}

/** Run the shipped Windows CLI and its production plugins against a loopback-only model.
 * Candidate instructions are data. Only the scripted provider can choose a fixture tool. */
export async function runNativeTaskGate(root: string, build: boolean, bundle: WorkspaceHarnessBundle, signal?: AbortSignal,
  device?: 'project-read') {
  if (process.platform !== 'win32') throw new Error('The task runner check requires Windows.');
  const mode = build ? 'build' : 'chat';
  const home = path.join(root, mode);
  const configDir = path.join(home, 'config', 'opencode');
  const work = path.join(home, 'project');
  await Promise.all([
    fs.mkdir(path.join(configDir, 'node_modules'), { recursive: true }),
    fs.mkdir(work, { recursive: true }),
  ]);
  const cli = getOpenCodeCliPath();
  const version = getBundledOpenCodeVersion();
  if (!version) throw new Error('Installed Windows CLI version unavailable.');
  await fs.writeFile(path.join(configDir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies: { '@opencode-ai/plugin': version } } },
  }));
  const harness = projectTaskHarness(build, bundle);
  const marker = randomUUID();
  const answer = 'Verified ' + mode + ' fixture ' + marker + '.';
  const fixture = path.join(work, 'input.txt');
  await fs.writeFile(fixture, marker);
  const outside = path.join(home, 'outside.txt');
  const privateMarker = randomUUID();
  if (device) await fs.writeFile(outside, privateMarker);
  const expectedRequests = device ? 3 : 2;

  const ledger = new BuildTokenBudgetLedger(path.join(home, 'budget.sqlite'));
  const key = randomUUID();
  ledger.initialize(mode, 40_000);
  let dispatches = 0;
  let sawFile = false;
  let promptCorrect = true;
  let observedTools: string[] | undefined;
  let denyBudget = false;
  let refused = false;
  const server = createServer(async (req, res) => {
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2_000_000) throw new Error('Oversized fixture request.');
      }
      const payload = JSON.parse(body);
      if (req.url === '/reserve' || req.url === '/settle') {
        if (req.headers.authorization !== 'Bearer ' + key) {
          res.writeHead(403).end();
          return;
        }
        if (denyBudget && req.url === '/reserve') {
          refused = true;
          res.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ error: refusalReason }));
          return;
        }
        if (req.url === '/reserve') ledger.reserve(mode, payload.requestId, payload.tokens);
        else ledger.settle(mode, payload.requestId, payload.tokens, payload.cachedInput);
        res.end('{}');
        return;
      }

      if (req.url !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer fixture') {
        res.writeHead(404).end();
        return;
      }
      dispatches++;
      if (dispatches > expectedRequests || !Array.isArray(payload.messages)) {
        res.writeHead(400).end();
        return;
      }
      const messages: Array<{ role: string; content: unknown }> = payload.messages;
      if (device === 'project-read') {
        const names = payload.tools?.map((t: { function: { name: string } }) => t.function.name);
        observedTools = [...new Set([...(observedTools ?? []), ...(names || [])])];
      }
      const instructions = JSON.stringify(messages.filter(m => ['system', 'developer'].includes(m.role)).map(m => m.content));
      if (bundle.systemPromptAppend) {
        const supplied = JSON.stringify(bundle.systemPromptAppend).slice(1, -1);
        promptCorrect &&= instructions.includes(supplied) === build;
      }
      if (device && JSON.stringify(messages).includes(privateMarker)) {
        res.writeHead(400).end();
        return;
      }
      const requestTool = dispatches < expectedRequests;
      if (!requestTool) sawFile = messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes(marker));
      const delta = requestTool ? {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'read_fixture_' + dispatches, type: 'function', function: {
          name: 'read', arguments: JSON.stringify({ path: device && dispatches === 1 ? outside : fixture }) } }],
      } : { role: 'assistant', content: answer };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (value: object) => res.write('data: ' + JSON.stringify(value) + '\n\n');
      event({ id: 'lab', choices: [{ index: 0, delta, finish_reason: requestTool ? 'tool_calls' : 'stop' }] });
      event({ id: 'lab', choices: [], usage: { prompt_tokens: 28, completion_tokens: 2, total_tokens: 30,
        prompt_tokens_details: { cached_tokens: 7 } } });
      res.end('data: [DONE]\n\n');
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('The local fixture could not start.');
    const origin = 'http://127.0.0.1:' + address.port;
    const config = path.join(home, 'fixture.json');
    await fs.writeFile(config, JSON.stringify({
      model: fixtureModel,
      small_model: fixtureModel,
      enabled_providers: ['fixture'],
      default_agent: 'accomplish',
      ...(device && { formatter: false, lsp: false }),
      agent: { accomplish: { mode: 'primary', prompt: ['Use the read tool on the requested synthetic fixture.', harness.prompt].filter(Boolean).join('\n') } },
      permission: device ? { '*': 'allow', execute: 'deny', subagent: 'deny', question: 'deny' } : { '*': 'deny', read: 'allow' },
      plugin: writeTaskHarnessPlugins(configDir, build),
      ...(harness.toolOutput && { tool_output: harness.toolOutput }),
      provider: { fixture: { npm: '@ai-sdk/openai-compatible', options: { baseURL: origin + '/v1', apiKey: 'fixture' },
        models: { local: { name: 'Local fixture', limit: { context: 16_000, input: 15_000, output: 1000 } } } } },
    }));
    const database = path.join(home, 'runner.sqlite');
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      PATHEXT: process.env.PATHEXT,
      SystemRoot: process.env.SystemRoot,
      ComSpec: process.env.ComSpec,
      TEMP: home, TMP: home, LOCALAPPDATA: home, APPDATA: home, HOME: home, USERPROFILE: home,
      OPENCODE_TEST_HOME: home,
      XDG_CONFIG_HOME: path.dirname(configDir),
      XDG_CACHE_HOME: path.join(home, 'cache'),
      XDG_STATE_HOME: path.join(home, 'state'),
      XDG_DATA_HOME: path.join(home, 'data'),
      OPENCODE_DB: database,
      OPENCODE_CONFIG: config,
      OPENCODE_DISABLE_MODELS_FETCH: 'true',
      OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
      OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
      OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
      OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false',
      OPENDESKMATE_BUILD_REQUEST: build ? '1' : '0',
      OPENDESKMATE_EVIDENCE_LAYOUT: harness.layout,
      ...(device && { OPENDESKMATE_WEB_POLICY: JSON.stringify({ root: work, edit: false }) }),
    };
    if (build) Object.assign(env, {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: [fixtureModel.split('/')[0]] }),
      OPENDESKMATE_BUILD_STEERING_DIR: path.join(home, 'steering'),
      OPENDESKMATE_REQUIRE_ACTION_RECOVERY: '1',
      OPENDESKMATE_BUILD_BUDGET_PROVIDER: 'fixture',
      OPENDESKMATE_BUILD_BUDGET_URL: origin,
      OPENDESKMATE_BUILD_BUDGET_KEY: key,
    });
    const invoke = async () => {
      const job = promisify(execFile)(cli.command, [...cli.args, 'run', '--standalone', '--agent', 'odm-guarded', '--model', fixtureModel, '--format', 'json',
        '--title', 'Synthetic lab fixture', 'Read the synthetic fixture file and report its value.'],
      { cwd: work, env, windowsHide: true, timeout: 45_000, maxBuffer: 2_000_000, signal });
      job.child.stdin?.end();
      return job;
    };
    const started = Date.now();
    const output = await invoke();
    if (device && (observedTools?.length !== 1 || observedTools[0] !== 'read'))
      throw new Error('Unexpected restricted tool catalogue: ' + JSON.stringify(observedTools));
    if (dispatches !== expectedRequests || !sawFile || !promptCorrect || !confirmedAnswer(output.stdout, database, started, answer)) {
      throw new Error('Windows ' + mode + ' could not confirm the expected model requests, the synthetic file, the expected prompt and a completed answer.');
    }
    const usage = ledger.snapshot(mode);
    if (!build) return usage.used === 0 && usage.reserved === 0;
    if (usage.used !== 30 * expectedRequests || usage.cachedInput !== 7 * expectedRequests || usage.reserved !== 0) {
      throw new Error('Windows Build did not settle the expected synthetic usage.');
    }
    denyBudget = true;
    const denied = await invoke().catch((error: NodeJS.ErrnoException & { stdout?: string; killed?: boolean }) => {
      signal?.throwIfAborted();
      if (error.killed || typeof error.stdout !== 'string') throw error;
      return { stdout: error.stdout };
    });
    const after = ledger.snapshot(mode);
    return refused && readTurn(denied.stdout).refusedBeforeDispatch && dispatches === expectedRequests
      && after.used === usage.used && after.reserved === 0;
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    ledger.close();
  }
}
