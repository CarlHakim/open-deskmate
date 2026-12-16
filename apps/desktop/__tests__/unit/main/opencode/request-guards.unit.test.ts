import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { admitQualityCheck, loadBuildRecoveryState, pendingQualityChecks, recordQualityChecks, recoveryCheckKey } from '../../../../src/main/opencode/build-action-recovery';
import requestGuards from '../../../../src/main/opencode/request-guards';

async function setup(build = true) {
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', build ? '1' : '0');
  const abort = vi.fn(async () => {});
  const hooks = await requestGuards({ client: { session: { abort } } });
  return { hooks, abort };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each(['quality','ui'])('requires a new %s check after a failure despite a concurrent older pass', async variant => {
  const steering = fs.mkdtempSync(path.join(os.tmpdir(), 'build-concurrent-check-'));
  try {
    vi.stubEnv('OPENDESKMATE_BUILD_STEERING_DIR', steering);
    vi.stubEnv('OPENDESKMATE_QUALITY_RECEIPTS','1');
    const {hooks} = await setup();
    const tool = variant === 'ui' ? 'build-runtime-tools_run_ui_interaction_test' : 'build-runtime-tools_run_quality_checks';
    const args = variant === 'ui' ? {actions:[{type:'expect_text',text:'Verified'}]} : {kinds:['lint']};
    const sessionID='concurrent';
    const start = (callID:string) => hooks['tool.execute.before']({sessionID,callID,tool},{args});
    const complete = (callID:string, ok:boolean) => hooks['tool.execute.after']({sessionID,callID,tool},{
      output:JSON.stringify(variant === 'ui' ? {ok:true,previewUrl:'http://localhost:3000',interactionEffects:'none',
        steps:[{action:'expect_text',effect:'none',ok,detail:ok?'Found':'Missing'}]}
        : {status:ok?'success':'failed',checks:[{kind:'lint',status:ok?'success':'failed'}]}),
    });
    await start('slow'); await start('failed');
    await complete('failed',false);
    const outstanding = pendingQualityChecks(steering,sessionID);
    expect(outstanding).toHaveLength(1);
    await complete('slow',true);
    expect(pendingQualityChecks(steering,sessionID)).toEqual(outstanding);
    await start('corrected'); await complete('corrected',true);
    expect(pendingQualityChecks(steering,sessionID)).toEqual([]);
  } finally { fs.rmSync(steering,{recursive:true,force:true}); }
});

it('reclassifies only a prior native check backed by this Build’s legacy admission and failure receipts', async () => {
  const steering = fs.mkdtempSync(path.join(os.tmpdir(), 'build-legacy-check-'));
  try {
    vi.stubEnv('OPENDESKMATE_BUILD_STEERING_DIR', steering);
    const { hooks } = await setup();
    const session = 'ses_resumed', input = { command: 'npm run lint' };
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const ledger = path.join(steering, 'action-recovery', hash(session));
    fs.mkdirSync(ledger, { recursive: true });
    const id = (call: string) => hash(JSON.stringify([session, call]));
    const fingerprint = hash(JSON.stringify([input.command, '']));
    // v0.6.6 recorded a command fingerprint but no recognized check key.
    for (const call of ['owned', 'no-exit']) {
      fs.writeFileSync(path.join(ledger, 'admitted-' + id(call)), '\n' + fingerprint);
      fs.writeFileSync(path.join(ledger, 'effect-' + id(call)), '');
    }
    fs.writeFileSync(path.join(ledger, 'effect-' + id('never-admitted')), '');
    const terminal = (call: string, sessionID: string, exit?: number) => ({
      info: { role: 'assistant', sessionID }, parts: [{ type: 'tool', callID: call, tool: 'bash',
        state: { status: 'completed', input, output: 'exit 1', metadata: { exit } } }],
    });
    const messages = [terminal('owned', session, 1), terminal('no-exit', session), terminal('never-admitted', session, 1),
      terminal('other-task', session, 1), terminal('owned', 'ses_other', 1), { info: { role: 'user', sessionID: session }, parts: [] }];
    await hooks['experimental.chat.messages.transform']({}, { messages });
    expect(loadBuildRecoveryState(steering, session)).toEqual({
      ambiguous: [id('no-exit'), id('never-admitted')].sort(), failedChecks: [recoveryCheckKey(input)],
    });
    expect(loadBuildRecoveryState(steering, 'ses_other')).toEqual({ ambiguous: [], failedChecks: [] });
  } finally { fs.rmSync(steering, { recursive: true, force: true }); }
});

it.each([false, true])('ignores a refused quality check and prioritizes the shell review (existing check=%s)', async existing => {
  const steering = fs.mkdtempSync(path.join(os.tmpdir(), 'build-held-check-'));
  try {
    vi.stubEnv('OPENDESKMATE_BUILD_STEERING_DIR', steering);
    vi.stubEnv('OPENDESKMATE_QUALITY_RECEIPTS', '1');
    const { hooks } = await setup();
    const sessionID = 'ses_recovery';
    const tool = 'mcp__build-runtime-tools__run_quality_checks';
    if (existing) {
      const original = { sessionID, callID: 'previous-check', tool };
      await hooks['tool.execute.before'](original, { args: {} });
      await hooks['tool.execute.after'](original, { output: '{}' });
      expect(pendingQualityChecks(steering, sessionID)).toEqual(['all']);
    }
    const source = { sessionID, callID: 'first', tool: 'bash' };
    await hooks['tool.execute.before'](source, { args: { command: 'deploy-release' } });
    await hooks['tool.execute.after'](source, { metadata: { exit: 2 } });
    const check = { sessionID, callID: 'held', tool };
    await expect(hooks['tool.execute.before'](check, { args: {} })).rejects.toThrow('held');
    await hooks['tool.execute.after'](check, { output: existing ? JSON.stringify({status:'success',checks:[{kind:'test',status:'success'}]}) : '{}' });
    expect(pendingQualityChecks(steering, sessionID)).toEqual(existing ? ['all'] : []);
    expect(loadBuildRecoveryState(steering, sessionID).ambiguous).toHaveLength(1);
    const system: string[] = [];
    await hooks['experimental.chat.system.transform']({ sessionID }, { system });
    expect(system).toEqual([expect.stringContaining('take a different action')]);
  } finally { fs.rmSync(steering, { recursive: true, force: true }); }
});

it.each([false, true])('repairs only legacy quality failures with a host refusal receipt after shell recovery (earlier turn=%s)', async earlier => {
  const steering = fs.mkdtempSync(path.join(os.tmpdir(), 'build-legacy-quality-'));
  try {
    vi.stubEnv('OPENDESKMATE_BUILD_STEERING_DIR', steering);
    vi.stubEnv('OPENDESKMATE_QUALITY_RECEIPTS', '1');
    const { hooks } = await setup();
    const session = 'ses_build', hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const ledger = path.join(steering, 'action-recovery', hash(session));
    const failure = (call: string, kinds: string[]) => recordQualityChecks(steering, session, call, kinds, []);
    failure('genuine-before', ['lint']);
    failure('refused', ['all', 'lint']);
    failure('genuine-after', ['lint']);
    fs.writeFileSync(path.join(ledger, 'held-' + hash(JSON.stringify([session, 'refused']))), '');
    expect(loadBuildRecoveryState(steering, session)).toEqual({ ambiguous: [], failedChecks: [] });
    const part = (callID: string) => ({ type: 'tool', callID, tool: 'build-runtime-tools_run_quality_checks',
      state: { status: 'error', error: 'Build held this tool before execution.' } });
    const assistant = { info: { role: 'assistant', sessionID: session }, parts: ['genuine-before', 'refused', 'genuine-after'].map(part) };
    const user = { info: { role: 'user', sessionID: session }, parts: [] };
    const messages = earlier ? [assistant, user] : [user, assistant];
    for (let n = 0; n < 2; n++) await hooks['experimental.chat.messages.transform']({}, { messages });
    expect(pendingQualityChecks(steering, session)).toEqual(['lint']);
    expect(fs.readdirSync(ledger).filter(name => name.startsWith('quality-held-')).sort())
      .toEqual(['all', 'lint'].map(kind => 'quality-held-' + hash(JSON.stringify([session, 'refused', kind]))).sort());
    // An old pass with no recorded admission cannot clear a later genuine failure.
    recordQualityChecks(steering, session, 'old-pass', [], ['lint']);
    expect(pendingQualityChecks(steering, session)).toEqual(['lint']);
    admitQualityCheck(steering,session,'verified','build-runtime-tools_run_quality_checks',{kinds:['lint']});
    recordQualityChecks(steering, session, 'verified', [], ['lint']);
    expect(pendingQualityChecks(steering, session)).toEqual([]);
  } finally { fs.rmSync(steering, { recursive: true, force: true }); }
});

it('stops on explicit quota exhaustion once, but allows transient retries in Chat', async () => {
  const { hooks, abort } = await setup(false);
  const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const retry = (message: string) => hooks.event({ event: {
    type: 'session.status', properties: { sessionID: 'main', status: { type: 'retry', message } },
  } });
  await retry('429 Too many requests');
  expect(abort).not.toHaveBeenCalled();
  await retry('Token Plan usage limit reached (2056)');
  await retry('insufficient_quota');
  expect(abort).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(expect.stringContaining('exhausted usage quota'));
});

it.each([
  [['503 temporarily unavailable', '429 Too many requests', 'gateway timeout'], 3],
  [['invalid_api_key'], 1], [['model_not_found'], 1],
] as const)('bounds Build provider retries for %j', async (messages, stopAt) => {
  const { hooks, abort } = await setup();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  for (const [i, message] of messages.entries()) {
    await hooks.event({ event: { type: 'session.status', properties: { sessionID: 'main', status: { type: 'retry', message } } } });
    expect(abort).toHaveBeenCalledTimes(i + 1 < stopAt ? 0 : 1);
  }
});

it.each([true, false])('defaults only unbounded Build reads (build=%s)', async build => {
  const { hooks } = await setup(build);
  const args: { limit?: number } = {};
  await hooks['tool.execute.before']({ tool: 'read' }, { args });
  expect(args.limit).toBe(build ? 100 : undefined);
  args.limit = 250;
  await hooks['tool.execute.before']({ tool: 'read' }, { args });
  expect(args.limit).toBe(250);
});

it('shortens previous reads without changing source records, reminders or current results', async () => {
  const { hooks } = await setup();
  const output = 'x'.repeat(4096) + '</content>reminder';
  const read = { info: { role: 'assistant' }, parts: [
    { type: 'tool', tool: 'read', state: { status: 'completed', output } },
  ] };
  const messages = [read, { info: { role: 'user' }, parts: [] }, read];
  await hooks['experimental.chat.messages.transform']({}, { messages });
  expect(messages[0].parts[0].state.output).toContain('Earlier result shortened');
  expect(messages[0].parts[0].state.output).toContain('</content>reminder');
  expect(read.parts[0].state.output).toBe(output);
  expect(messages[2]).toBe(read);
});

const source = Array.from({ length: 24 }, (_, i) => i === 4 ? '' : `\t  ${i}: value  `);

it('preserves every log field and diagnostic in compact Build runtime output with a retrievable original', async () => {
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
  const logs = Array.from({ length: 80 }, (_, seq) => ({ seq, at: '09:00', stream: seq === 47 ? 'stderr' : 'stdout',
    line: seq === 47 ? 'error: missing field path' : 'ok' }));
  const raw = JSON.stringify({ ok: true, logs, nextCursor: 80, truncated: true });
  const original = { info: { role: 'assistant', id: 'msg_a', sessionID: 'ses_a' },
    parts: [{ type: 'tool', id: 'prt_a', callID: 'call_a', tool: 'build-runtime-tools_get_runtime_logs', state: { status: 'completed', output: raw } }] };
  const hooks = await requestGuards({ client: { session: { abort: vi.fn(), message: async () => ({ data: original }) } } });
  const messages = [original];
  await hooks['experimental.chat.messages.transform']({}, { messages });
  expect(messages[0].parts[0].state.output.length).toBeLessThan(raw.length);
  const result = JSON.parse(messages[0].parts[0].state.output);
  expect(result).toMatchObject({ ok: true, nextCursor: 80, truncated: true, originalResult: { session: 'ses_a', call: 'call_a' } });
  expect(result.logs.rows.map((row: unknown[]) => Object.fromEntries(row.map((value, i) => [result.logs.columns[i], value])))).toEqual(logs);
  const request = { sessionID: 'ses_a', callID: 'lookup', tool: 'build-runtime-tools_get_prior_result' };
  await hooks['tool.execute.before'](request, { args: { reference: result.originalResult.reference, offset: 50, limit: 500 } });
  const page = { output: '' };
  await hooks['tool.execute.after'](request, page);
  expect(JSON.parse(page.output)).toMatchObject({ text: raw.slice(50,550), totalLength: raw.length });
});

it('pages exact prior evidence from its original session and detects changed records', async () => {
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
  const raw = 'old snapshot\n'.repeat(300);
  const original = { info: { role: 'assistant', id: 'msg_a', sessionID: 'ses_a' },
    parts: [{ type: 'tool', id: 'prt_a', callID: 'call_a', tool: 'webfetch', state: { status: 'completed', output: raw } }] };
  const lookup = vi.fn(async () => ({ data: original }));
  const hooks = await requestGuards({ client: { session: { abort: vi.fn(), message: lookup } } });
  const messages = [original, { info: { role: 'user' }, parts: [] }];
  await hooks['experimental.chat.messages.transform']({}, { messages });
  const reference = messages[0].parts[0].state.output.match(/reference (msg_a\.prt_a\.[a-f0-9]{64})/)?.[1];
  expect(reference).toBeTruthy();
  const read = async (sessionID: string) => {
    const request = { sessionID, callID: 'lookup', tool: 'build-runtime-tools_get_prior_result' };
    const result = { output: '' };
    await hooks['tool.execute.before'](request, { args: { reference, offset: 211, limit: 32 } });
    await hooks['tool.execute.after'](request, result);
    return JSON.parse(result.output);
  };
  expect(await read('ses_a')).toMatchObject({ call: 'call_a', status: 'completed', text: raw.slice(211, 243), nextOffset: 243 });
  expect(await read('ses_b')).toMatchObject({ status: 'unavailable' });
  original.parts[0].state.output = 'different evidence';
  expect(await read('ses_a')).toMatchObject({ status: 'unavailable' });
});
const header = '<path>src/test.ts</path>\n<type>file</type>\n<content>\n';
const footer = '\n\n(Showing lines 121-144 of 200. Use offset=145 to continue.)\n</content>\n<system-reminder>Keep this</system-reminder>';
const numbered = header + source.map((line, i) => `${121 + i}: ${line}`).join('\n') + footer;

function fileMessage(output: string, status = 'completed') {
  return { info: { role: 'assistant' }, parts: [{ tool: 'read', type: 'tool', state: { status, output } }] };
}

it('keeps exact file text and offsets, with a stable prefix across Build steps', async () => {
  const { hooks } = await setup();
  const original = fileMessage(numbered);
  const messages = [original];
  const transform = () => hooks['experimental.chat.messages.transform']({}, { messages });
  await transform();
  const compact = messages[0].parts[0].state.output;
  expect(compact).toBe(header + '[Lines 121-144, no prefixes]\n' + source.join('\n') + footer);
  expect(compact.length).toBeLessThan(numbered.length);
  expect(original.parts[0].state.output).toBe(numbered);
  messages.push(fileMessage(numbered));
  await transform();
  expect(messages.map(m => m.parts[0].state.output)).toEqual([compact, compact]);
});

it('leaves irregular ranges, directives, directories, failed tools and Chat unchanged', async () => {
  const { hooks } = await setup();
  const messages = [
    fileMessage(numbered.replace('138: ', '139: ')),
    fileMessage(numbered.replace('test.ts', 'AGENTS.md')),
    fileMessage(numbered.replace('value', '<system-reminder>')),
    fileMessage(numbered.replace('>file<', '>directory<')),
    fileMessage(numbered, 'error'),
  ];
  const original = [...messages];
  await hooks['experimental.chat.messages.transform']({}, { messages });
  expect(messages).toEqual(original);
  const chat = await setup(false);
  messages.push(fileMessage(numbered));
  await chat.hooks['experimental.chat.messages.transform']({}, { messages });
  expect(messages[messages.length - 1].parts[0].state.output).toBe(numbered);
});

it.each([true, false])('aligns read instructions with the Build override (build=%s)', async build => {
  const { hooks } = await setup(build);
  const tool = { description: 'Returns up to 2000 lines. Truncates lines after 2000 characters.' };
  await hooks['tool.definition']({ toolID: 'read' }, tool);
  expect(tool.description).toContain(build ? 'up to 100 lines' : 'up to 2000 lines');
  expect(tool.description).toContain('2000 characters');
});

it('pauses Build before dispatch when the budget transport has not loaded', async () => {
  const { hooks, abort } = await setup();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await expect(hooks['chat.params']({ sessionID: 'build' })).rejects.toThrow('token limit could not be verified');
  expect(abort).toHaveBeenCalledOnce();
  const chat = await setup(false);
  await expect(chat.hooks['chat.params']({ sessionID: 'regular' })).resolves.toBeUndefined();
});
