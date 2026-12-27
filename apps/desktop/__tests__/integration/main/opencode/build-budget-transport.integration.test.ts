import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeTaskHarnessPlugins } from '../../../../src/main/opencode/task-harness-config';
import { requireTsxCli } from '../../../../src/main/utils/tsx-cli';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { closeBuildTokenBudget, getBuildTokenBudget, getBuildTokenBudgetEnv, setBuildTokenBudget } from '../../../../src/main/services/build-mode/token-budget';
import { installedCli as cli, installedCliVersion } from './installed-cli';
import type { OpenCodeMessage, TaskConfig, TaskResult } from '@accomplish/shared';
import { StreamParser } from '@main/opencode/stream-parser';
import { pendingBuildActionReview } from '../../../../src/main/opencode/build-action-recovery';
import { issueToolScope, resolveToolScope } from '../../../../src/main/runtime/task-tool-scope';
import { pendingBuildCorrections, queueBuildCorrection, steeringDirectory } from '../../../../src/main/services/build-mode/steering';

const profile = vi.hoisted(() => ({ directory: '' }));
vi.mock('electron', () => ({ app: { getPath: () => profile.directory } }));
// Let the desktop adapter launch the real installed CLI. Replace only app settings, credential
// access and provider/config selection so every inference goes through the temporary loopback.
vi.mock('@main/opencode/cli-path', () => ({ isOpenCodeBundled: () => true,
  getOpenCodeCliPath: () => ({ command: cli, args: [] }), getBundledOpenCodeVersion: () => installedCliVersion }));
vi.mock('@main/opencode/config-generator', () => ({ ACCOMPLISH_AGENT_NAME: 'build',
  generateOpenCodeConfig: async () => {
    const config = path.join(profile.directory, randomUUID() + '.json');
    await copyFile(path.join(profile.directory, 'fixture.json'), config);
    return config; // Each adapter owns its generated file and removes it on disposal.
  } }));
vi.mock('@main/store/secureStorage', () => ({ getAllApiKeys: async () => ({}), getApiKey: async () => null }));
vi.mock('@main/store/appSettings', () => ({ getDebugMode: () => false, getAgentSpeedMode: () => 'balanced' }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForTask: () => ({ provider: 'fixture', model: 'fixture/budget-model' }) }));
vi.mock('@main/services/harness-lab/task-version', () => ({ resolveBuildHarnessForTask: async () => undefined, watchBuildCanary: () => undefined }));

const exec = promisify(execFile);

type Recording = { payload: string; authorization?: string; ticket?: string | string[] };
type CliOutput = { stdout: string; log: string };

function storedToolReceipts(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT data FROM session_part WHERE type='tool' ORDER BY rowid").all()
      .map(row => {
        const part = JSON.parse(String(row.data));
        return { tool: part.name === 'shell' ? 'bash' : part.name, state: { ...part.state,
          output: part.state.content?.map((p: {text?: string}) => p.text).join('\n'), error: part.state.error?.message } };
      });
  } finally { db.close(); }
}

it('preserves actual spend when a later tool step pauses the same runner', async () => {
  const provider = await startRecordingProvider(4000, { prompt: 40, output: 3, cached: 30 }, async () => 'read');
  try {
    setBuildTokenBudget('one-turn', 5000);
    const result = await provider.run('one-turn', 'Read the current directory and summarize the result.');
    expect(provider.requests).toHaveLength(1);
    expect(result.stdout.replaceAll('\\\\', '').replaceAll('\\"', '"'), result.log).toContain('"buildNoRequestsDispatched":false');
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

async function startPreviewBridge(task: string, respond: (tool: string, body: string) => object | undefined) {
  const bridge = createServer(async (req, res) => {
    if (resolveToolScope(req.headers)?.taskId !== task) { res.writeHead(403); res.end(); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    const result = respond(req.url ?? '', body);
    if (!result) { res.writeHead(404); res.end(); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
  });
  await new Promise<void>(resolve => bridge.listen(0, '127.0.0.1', resolve));
  const address = bridge.address();
  if (!address || typeof address === 'string') throw new Error('Fixture preview bridge did not start');
  return {
    port: address.port,
    close() {
      bridge.closeAllConnections();
      return new Promise<void>(resolve => bridge.close(() => resolve()));
    },
  };
}

function dropStreamedFinalReply() {
  const original = StreamParser.prototype.emit;
  return vi.spyOn(StreamParser.prototype, 'emit').mockImplementation(function(this: StreamParser, event: string | symbol, ...args: unknown[]) {
    const message = args[0] as OpenCodeMessage;
    if (event === 'message' && (message.type === 'text' || message.type === 'step_finish' && ['stop','end_turn'].includes(message.part.reason))) return true;
    return Reflect.apply(original, this, [event, ...args]);
  });
}

it.each(['corrected', 'unverified', 'unrelated', 'exploratory'])('preserves UI check evidence and respects the Build goal (%s)', async followUp => {
  const task = 'build-ui-check-' + followUp;
  const uiTest = 'build-runtime-tools_run_ui_interaction_test';
  const inspect = 'build-runtime-tools_get_page_snapshot';
  const previewUrl = 'http://localhost:3000/';
  const button = { tagName: 'button', text: 'Show total', selector: '#show-total', visible: true, disabled: false };
  const cancel = { ...button, text: 'Cancel', selector: '#cancel' };
  const checks: string[] = [];
  let clicks = 0;
  const bridge = await startPreviewBridge(task, (tool, payload) => {
    if (tool === '/build-runtime/get_page_snapshot') {
      return { ok: true, previewUrl, url: previewUrl, title: 'Preview', elements: [button, cancel], consoleErrors: [] };
    }
    if (tool !== '/build-runtime/run_ui_interaction_test') return;
    const selector = JSON.parse(payload).actions[0].selector;
    checks.push(selector);
    const found = [button, cancel].find(element => element.selector === selector);
    if (found) clicks++;
    const effect = found ? 'dispatched' : 'none';
    const step = found
      ? { action: 'click', ok: true, effect, detail: 'Clicked ' + found.text + '.', matchedElement: found }
      : { action: 'click', ok: false, effect, detail: 'Target selector not found.' };
    return { ok: true, previewUrl, steps: [step], interactionEffects: effect, consoleErrors: [] };
  });
  let turn = 0;
  const click = (selector: string, label: string) => ({ tool: uiTest, args: { actions: [{ type: 'click', selector, role: 'button', label }] } });
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async payload => {
    const messages = JSON.parse(payload).messages as { role: string; content: string }[];
    const lastResult = messages.filter(message => message.role === 'tool').at(-1)?.content;
    turn++;
    if (turn === 1) return click('#old-show-total', button.text);
    if (followUp !== 'unverified' && followUp !== 'exploratory' && turn === 2 && lastResult?.includes('Target selector not found.')) return { tool: inspect, args: {} };
    if (turn === 3 && lastResult?.includes(button.selector)) {
      const target = followUp === 'corrected' ? button : cancel;
      return click(target.selector, target.text);
    }
  }, false, bridge);
  try {
    setBuildTokenBudget(task, 150_000);
    if (followUp === 'exploratory') {
      const stream = dropStreamedFinalReply();
      try {
        const { outcome } = await provider.runDesktop(task, 'Build Mode goal:\nMake the chart interactive.\n\nWorkspace: fixture\nTest the result.', undefined, 'task-manager');
        expect(outcome).toMatchObject({ status: 'success', replyReceipt: { source: 'session-database' },
          buildPreviewWarning: expect.stringContaining('unverified') });
        expect(provider.requests).toHaveLength(2);
        expect(checks).toEqual(['#old-show-total']);
      } finally { stream.mockRestore(); }
      return;
    }
    const result = await provider.runDesktop(task, 'Verify that the Show total button can be clicked in the project preview.');
    expect(provider.requests[1]?.payload ?? '', result.outcome.error).toContain('Target selector not found.');
    if (followUp === 'corrected') {
      expect(result.outcome.status, result.outcome.error).toBe('success');
      const receipts = storedToolReceipts(result.database);
      expect(receipts.map(r => r.tool)).toEqual([uiTest, inspect, uiTest]);
      expect(receipts[2].state.output).toContain('Clicked Show total.');
      expect(checks).toEqual(['#old-show-total', button.selector]);
      expect(clicks).toBe(1);
    } else {
      expect(result.outcome.status).toBe('interrupted');
      expect(result.outcome.buildCheckRepair).not.toBe(true);
      expect(result.outcome.buildPreviewWarning).toContain('unverified');
      expect(checks).toEqual(followUp === 'unverified' ? ['#old-show-total'] : ['#old-show-total', cancel.selector]);
      expect(clicks).toBe(followUp === 'unverified' ? 0 : 1);
    }
  } finally {
    await bridge.close();
    await provider.close();
  }
}, 90_000);

it('allows inspection of a partially applied UI check and holds the blind replay before dispatch', async () => {
  const task = 'build-ui-check-partial';
  const previewUrl = 'http://localhost:3000/';
  const uiTest = 'build-runtime-tools_run_ui_interaction_test';
  const snapshot = 'build-runtime-tools_get_page_snapshot';
  const actions = [
    { type: 'click', role: 'button', label: 'History' },
    { type: 'type', selector: '#history-search', value: 'July' },
    { type: 'expect_text', text: '1 filter active' },
  ];
  const target = { tagName: 'input', selector: '#history-search', visible: true, disabled: false };
  const calls: string[] = [];
  const bridge = await startPreviewBridge(task, tool => {
    calls.push(tool);
    if (tool === '/build-runtime/get_page_snapshot') {
      return { ok: true, previewUrl, url: previewUrl, title: 'History', elements: [target], consoleErrors: [] };
    }
    if (tool === '/build-runtime/run_ui_interaction_test') {
      return { ok: true, previewUrl, interactionEffects: 'dispatched', consoleErrors: [], steps: [
        { action: 'click', ok: true, effect: 'dispatched', detail: 'Clicked History.' },
        { action: 'type', ok: true, effect: 'dispatched', detail: 'Typed into history-search.' },
        { action: 'expect_text', ok: false, effect: 'none', detail: 'Text "1 filter active" was not found.' },
      ] };
    }
  });
  let turn = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    turn++;
    if (turn === 1 || turn === 2) return { tool: uiTest, args: { actions } };
    if (turn === 3) return { tool: snapshot, args: {} };
  }, false, bridge);
  try {
    setBuildTokenBudget(task, 150_000);
    const result = await provider.runDesktop(task, 'Verify the History search displays an active filter.');
    expect(provider.requests[1]?.payload ?? '', result.outcome.error).toContain('Typed into history-search.');
    expect(calls).toEqual(['/build-runtime/run_ui_interaction_test', '/build-runtime/get_page_snapshot']);
    expect(result.outcome.status).toBe('interrupted');
    const receipts = storedToolReceipts(result.database);
    expect(receipts.map(r => r.tool)).toEqual([uiTest, uiTest, snapshot]);
    expect(receipts[1].state).toMatchObject({status:'error', error:expect.stringMatching(/expect_text.*1 filter active/)});
    expect(receipts[2].state.output).toContain('#history-search');
    const sameChat = { database: result.database, sessionId: result.outcome.sessionId! };
    const continued = await provider.runDesktop(task, 'Continue verifying the history filter.', sameChat);
    expect(continued.outcome.status, continued.outcome.error).toBe('interrupted');
    expect(continued.outcome.error).toContain('step 3 (expect_text)');
    const followUp = await provider.runDesktop(task, 'Suggest other improvements based on this conversation.',
      { ...sameChat, buildRequestId: randomUUID() });
    expect(followUp.outcome).toMatchObject({ status: 'success', sessionId: sameChat.sessionId });
    const lastRequest = provider.requests.at(-1)!.payload;
    expect(lastRequest).toContain('1 filter active');
    expect(lastRequest).not.toContain('Inspect the preview and verify the outstanding interaction');
    expect(lastRequest).not.toContain('[Build verification]');
  } finally { await bridge.close(); await provider.close(); }
}, 90_000);

it('lets the agent correct a failed native edit whose target did not change', async () => {
  const task = 'build-unchanged-edit';
  let step = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    step++;
    if (step === 1 || step === 3) return { tool: 'read', args: { filePath: file } };
    if (step === 2 || step === 4) return { tool: 'edit', args: { filePath: file, oldString: step === 2 ? 'absent' : 'pending', newString: 'ready' } };
  });
  const file = path.join(provider.directory, 'value.txt');
  try {
    await writeFile(file, 'pending\n');
    setBuildTokenBudget(task, 150_000);
    const result = await provider.runDesktop(task, 'Read the file and replace pending with ready.');
    expect(result.outcome.status, result.outcome.error).toBe('success');
    const receipts = storedToolReceipts(result.database);
    expect(receipts.map(r => [r.tool, r.state.status])).toEqual([['read', 'completed'], ['edit', 'error'], ['read', 'completed'], ['edit', 'completed']]);
    expect(await readFile(file, 'utf8')).toBe('ready\n');
  } finally { await provider.close(); }
}, 90_000);

it('holds a blind restart and lets the model verify the running preview without owner review', async () => {
  const task = 'build-uncertain-restart';
  let restarts = 0, inspections = 0;
  const bridge = await startPreviewBridge(task, tool => {
    if (tool === '/build-runtime/restart_runtime') {
      restarts++;
      return { ok: false, error: 'The service stopped responding during restart.' };
    }
    if (tool === '/build-runtime/get_runtime_status') {
      inspections++;
      return { ok: true, snapshot: { runtime: { status: 'running', healthy: true } } };
    }
  });
  const restart = 'build-runtime-tools_restart_runtime', status = 'build-runtime-tools_get_runtime_status';
  let turn = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    turn++;
    if (turn < 3) return { tool: restart, args: {} };
    if (turn === 3) return { tool: status, args: {} };
  }, false, bridge);
  try {
    setBuildTokenBudget(task, 150_000);
    const result = await provider.runDesktop(task, 'Restart the preview service and verify the outcome.');
    expect(provider.requests[1]?.payload ?? '', result.outcome.error).toContain('stopped responding during restart');
    expect(restarts).toBe(1);
    expect(inspections).toBe(1);
    expect(result.outcome.status, result.outcome.error).toBe('success');
  } finally { await bridge.close(); await provider.close(); }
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

const windowsTestCommand = (lines: number) => '$env:PATH="$env:NODE_BIN_PATH;$env:PATH"; npm test 2>&1 | Select-Object -Last ' + lines;

it.each([
  { form: 'package script', initial: 'npm test', repaired: 'npm test' },
  ...(process.platform === 'win32' ? [{ form: 'Windows filtered output', initial: windowsTestCommand(35), repaired: windowsTestCommand(30) }] : []),
])('repairs a failing workspace check and verifies it through the real CLI in the same Build turn ($form)', async ({ initial, repaired }) => {
  const task = 'build-repair-wire';
  const check = (command: string) => ({ tool: 'bash', args: { command, description: 'Check the fixture value' } });
  let step = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    switch (++step) {
      case 1: return check(initial);
      case 2: case 5: return check(repaired);
      case 3: return { tool: 'read', args: { filePath: input } };
      case 4: return { tool: 'edit', args: { filePath: input, oldString: 'pending', newString: 'ready' } };
    }
  });
  const input = path.join(provider.directory, 'value.txt');
  try {
    await writeFile(input, 'pending\n');
    await writeFile(path.join(provider.directory, 'package.json'), JSON.stringify({ scripts: { test: 'node check.cjs' } }));
    await writeFile(path.join(provider.directory, 'check.cjs'), [
      "const value = require('node:fs').readFileSync('value.txt', 'utf8').trim();",
      "console.log(value === 'ready' ? 'CHECK_PASSED' : 'CHECK_FAILED: check value.txt');",
      "process.exitCode = Number(value !== 'ready');",
    ].join('\n'));
    setBuildTokenBudget(task, 150_000);
    const result = await provider.runDesktop(task, 'Check this project, diagnose the failed check, repair the value and verify.');
    const receipts = storedToolReceipts(result.database);
    expect(result.outcome.status, result.outcome.error).toBe('success');
    expect(receipts.map(r => r.tool)).toEqual(['bash', 'bash', 'read', 'edit', 'bash']);
    expect(receipts[0].state).toMatchObject({ status: 'completed', metadata: { exit: 1 }, output: expect.stringContaining('CHECK_FAILED') });
    expect(receipts[1].state).toMatchObject({ status: 'error', error: expect.stringContaining('held this tool before execution') });
    expect(receipts[2].state.output).toContain('pending');
    expect(receipts[3].state.status).toBe('completed');
    expect(receipts[4].state).toMatchObject({ status: 'completed', metadata: { exit: 0 }, output: expect.stringContaining('CHECK_PASSED') });
    expect(await readFile(input, 'utf8')).toBe('ready\n');
    expect(provider.requests).toHaveLength(6);
    expect(provider.requests.at(-1)?.payload).toContain('CHECK_PASSED');
  } finally { await provider.close(); }
}, 90_000);

it('delivers the saved Build answer when the Windows runner exits after streaming only the tool step', async () => {
  const task = 'build-final-answer-recovery';
  let requests = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    if (++requests === 1) return 'read';
  });
  const stream = dropStreamedFinalReply();
  try {
    setBuildTokenBudget(task, 150_000);
    const { outcome } = await provider.runDesktop(task, 'Read this directory and summarize the result.', undefined, 'task-manager');
    expect(outcome).toMatchObject({status:'success',replyReceipt:{source:'session-database'}});
    expect(requests).toBe(2);
  } finally { stream.mockRestore(); await provider.close(); }
}, 90_000);

it('lets the model inspect a partial shell action, avoid its duplicate and finish the remaining work', async () => {
  const task = 'build-unsafe-replay-wire';
  const action = { tool: 'bash', args: { command: 'node append-once.cjs', description: 'Run the synthetic append operation' } };
  let step = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    switch (++step) {
      case 1: case 4: return action;
      case 2: return; // The model prematurely reports completion with the partial effect unresolved.
      case 3: return { tool: 'read', args: { filePath: log } };
      case 5: return { tool: 'write', args: { filePath: summary, content: 'Verified one entry.' } };
      case 6: return { tool: 'read', args: { filePath: summary } };
    }
  });
  const log = path.join(provider.directory, 'entries.txt');
  const summary = path.join(provider.directory, 'summary.txt');
  try {
    await writeFile(path.join(provider.directory, 'append-once.cjs'), [
      "require('node:fs').appendFileSync('entries.txt', 'one fixture entry\\n');",
      "console.log('Verification could not confirm the append'); process.exitCode = 7;",
    ].join('\n'));
    setBuildTokenBudget(task, 150_000);
    const result = await provider.runDesktop(task, 'Perform the fixture operation once, inspect the result, then write and verify a summary.', undefined, 'task-manager');
    expect(result.outcome.status, result.outcome.error).toBe('success');
    expect(result.outcome.buildRecoveryReview).toBeUndefined();
    expect(provider.requests[2]?.payload).toContain('Continue the approved Build task yourself.');
    expect(getBuildTokenBudget(task)).toMatchObject({limit:150_000, used:69 * provider.requests.length, reserved:0});
    expect(pendingBuildActionReview(steeringDirectory(task, { agentId: 'fixture' }), result.outcome.sessionId!))
      .toBeUndefined();
    const receipts = storedToolReceipts(result.database);
    expect(receipts.map(r => r.tool)).toEqual(['bash', 'read', 'bash', 'write', 'read']);
    // PowerShell can normalize a failing child process's exit 7 to shell exit 1.
    expect(receipts[0].state.metadata?.exit, receipts[0].state.output).toBeGreaterThan(0);
    expect(receipts[1].state.output).toContain('one fixture entry');
    expect(receipts[2].state).toMatchObject({ status: 'error', error: expect.stringContaining('held this tool before execution') });
    expect(receipts[2].state.error).toContain('Verification could not confirm the append');
    expect(await readFile(log, 'utf8')).toBe('one fixture entry\n');
    expect(receipts[4].state.output).toContain('Verified one entry.');
    expect(await readFile(summary, 'utf8')).toBe('Verified one entry.');
  } finally { await provider.close(); }
}, 90_000);

it('holds the first request before token reservation when desktop requires a missing shell recovery hook', async () => {
  const task = 'build-required-hook-wire';
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 });
  try {
    // The v2 entry point must not register the agent if its recovery module is missing.
    const configPath = path.join(provider.directory, 'fixture.json');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    await rm(new URL(config.plugin[0] + '/request-guards.ts'));
    await writeFile(configPath, JSON.stringify(config));
    setBuildTokenBudget(task, 150_000);
    const { outcome } = await provider.runDesktop(task, 'Read the fixture.');
    expect(outcome).toMatchObject({ status: 'interrupted', error: expect.stringMatching(/shell recovery guard did not load/i) });
    expect(provider.requests).toHaveLength(0);
    expect(getBuildTokenBudget(task)).toMatchObject({ used: 0, reserved: 0, remaining: 150_000 });
  } finally { await provider.close(); }
}, 90_000);

it('explains a repeated failed read to the model and accepts a different file without ending the Build', async () => {
  const task = 'build-repeat-alternative';
  let step = 0;
  const provider = await startRecordingProvider(15_000, { prompt: 65, cached: 10, output: 4 }, async () => {
    step++;
    if (step <= 4) return { tool: 'read', args: { filePath: path.join(provider.directory, 'missing-file.txt') } };
    if (step === 5) return { tool: 'read', args: { filePath: path.join(provider.directory, 'available.txt') } };
  });
  try {
    await writeFile(path.join(provider.directory, 'available.txt'), 'Recovered using another file.');
    setBuildTokenBudget(task, 150_000);
    const result = await provider.runDesktop(task, 'Find the available fixture and finish.');
    expect(result.outcome.status, result.outcome.error).toBe('success');
    const receipts = storedToolReceipts(result.database);
    expect(receipts[3].state).toMatchObject({ status: 'error', error: expect.stringMatching(/Build skipped this repeated call.*not found.*missing-file/i) });
    expect(provider.requests[4]?.payload).toContain('Change the input or use a different method');
    expect(receipts[4].state.output).toContain('Recovered using another file.');
  } finally { await provider.close(); }
}, 90_000);

type FixtureReply = 'read' | { tool: string; args: Record<string, unknown> } | { httpError: number };
async function startRecordingProvider(inputLimit: number, usage: { prompt: number; cached: number; output: number },
  beforeReply?: (payload: string) => Promise<void | FixtureReply>, fragmentUsage = false,
  runtimeMcp?: { port: number; token?: string }) {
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
      const wireArgs: Record<string, unknown> = { ...call.args };
      if (wireArgs.filePath) { wireArgs.path = wireArgs.filePath; delete wireArgs.filePath; }
      if (call.tool === 'bash') delete wireArgs.description;
      event({ id: 'one', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{
        index: 0, id: 'fixture_call_' + requests.length, type: 'function', function: { name: call.tool === 'bash' ? 'shell' : call.tool, arguments: JSON.stringify(wireArgs) },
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
  const configHome = path.join(directory, 'opencode-xdg', 'opencode');
  await mkdir(path.join(configHome, 'node_modules'), { recursive: true });
  const plugins = writeTaskHarnessPlugins(configHome, true);
  await writeFile(path.join(configHome, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies: { '@opencode-ai/plugin': installedCliVersion } } },
  }));
  const config = {
    compaction: { auto: false }, snapshot: false,
    enabled_providers: ['fixture'], model: 'fixture/budget-model', small_model: 'fixture/budget-model',
    provider: { fixture: {
      npm: '@ai-sdk/openai-compatible', options: { baseURL: base + '/v1', apiKey: 'fixture-key' },
      models: { 'budget-model': { name: 'Budget fixture', limit: { input: inputLimit, context: inputLimit + 1000, output: 1000 } } },
    } },
  };
  const skill = path.resolve('skills', 'build-runtime-tools');
  const mcp = runtimeMcp ? { 'build-runtime-tools': { codemode: false, type: 'local', enabled: true,
    command: [process.execPath, requireTsxCli(skill), path.join(skill, 'src', 'index.ts')],
    environment: { ACCOMPLISH_BUILD_MODE: '1', ACCOMPLISH_AGENT_ID: 'fixture', BUILD_RUNTIME_TOOLS_API_PORT: String(runtimeMcp.port),
      OPENDESKMATE_TOOL_SCOPE: '{env:OPENDESKMATE_TOOL_SCOPE}' } } } : {};
  const enabled = path.join(directory, 'fixture.json');
  const missing = path.join(directory, 'missing-plugin.json');
  await writeFile(enabled, JSON.stringify({ ...config, mcp, permission: { 'build-runtime-tools_*': 'allow' },
    plugin: plugins }));
  await writeFile(missing, JSON.stringify(config));
  function isolatedEnvironment(database: string): NodeJS.ProcessEnv {
    return {
      PATH: [path.dirname(process.execPath), process.env.PATH].join(path.delimiter), PATHEXT: process.env.PATHEXT,
      ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMP: tmpdir(),
      HOME: directory, USERPROFILE: directory, OPENCODE_TEST_HOME: directory,
      XDG_CONFIG_HOME: path.join(directory, 'opencode-xdg'), XDG_CACHE_HOME: path.join(directory, 'cache'),
      XDG_DATA_HOME: path.join(directory, 'data'), XDG_STATE_HOME: path.join(directory, 'state'),
      // Separate runner DBs make concurrency independent of OpenCode's session locking.
      OPENCODE_DB: database,
      OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
      OPENCODE_DISABLE_PROJECT_CONFIG: 'true', OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    };
  }
  return {
    requests,
    directory,
    async runDesktop(scope: string, prompt: string, resume?: { database: string; sessionId: string; buildRequestId?: string }, runner: 'adapter' | 'task-manager' = 'adapter') {
      const { OpenCodeAdapter } = await import('@main/opencode/adapter');
      const database = resume?.database ?? path.join(directory, randomUUID() + '.sqlite');
      try {
        for (const key of Object.keys(process.env)) {
          if (/(?:token|secret|password|credential|api_?key)/i.test(key)) vi.stubEnv(key, undefined);
        }
        for (const [key, value] of Object.entries(isolatedEnvironment(database))) vi.stubEnv(key, value);
        vi.stubEnv('OPENCODE_CONFIG_CONTENT', JSON.stringify({ enabled_providers: ['fixture'] }));
        const config: TaskConfig = {prompt, taskId:scope, agentId:'fixture', buildMode:true, speedMode:'balanced', workingDirectory:directory,
          sessionId:resume?.sessionId, buildRequestId:resume?.buildRequestId};
        if (runner === 'task-manager') {
          const { TaskManager } = await import('@main/opencode/task-manager');
          const manager = new TaskManager();
          try {
            const outcome = await new Promise<TaskResult>((resolve, reject) => {
              void manager.startTask(scope, config, { onComplete: resolve, onError: reject, onMessage: () => {}, onProgress: () => {},
                onPermissionRequest: () => reject(new Error('Unexpected permission request during fixture recovery')) }).catch(reject);
            });
            return { outcome, database };
          } finally { manager.dispose(); }
        }
        const adapter = new OpenCodeAdapter(scope);
        try {
          const [[outcome]] = await Promise.all([
            once(adapter, 'complete', { signal: AbortSignal.timeout(60_000) }) as Promise<[TaskResult]>,
            adapter.startTask(config),
          ]);
          return { outcome, database };
        } finally { adapter.dispose(); }
      } finally { vi.unstubAllEnvs(); }
    },
    async run(scope: string, prompt: string, enablePlugin = true) {
      const database = path.join(directory, randomUUID() + '.sqlite');
      const env: NodeJS.ProcessEnv = {
        ...isolatedEnvironment(database), OPENCODE_CONFIG: enablePlugin ? enabled : missing,
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ enabled_providers: ['fixture'] }),
        OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false', OPENDESKMATE_BUILD_REQUEST: '1',
        OPENDESKMATE_BUILD_STEERING_DIR: steeringDirectory(scope, {}),
        OPENDESKMATE_BUILD_BUDGET_PROVIDER: 'fixture', ...await getBuildTokenBudgetEnv(scope),
        ...(runtimeMcp?.token ? { OPENDESKMATE_TOOL_SCOPE: runtimeMcp.token } : {}),
      };
      const result = exec(cli, ['run', '--standalone', '--agent', 'odm-guarded', '--print-logs', '--model', 'fixture/budget-model', '--format', 'json', '--title', 'Fixture', prompt], {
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
    expect(errors.some(message => JSON.parse(message.error?.response?.body || '{}').buildNoRequestsDispatched === true && JSON.stringify(message.error).includes('10 available')), denied.log).toBe(true);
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
