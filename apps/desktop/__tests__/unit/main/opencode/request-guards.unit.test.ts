import { afterEach, expect, it, vi } from 'vitest';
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
