import { afterEach, expect, it, vi } from 'vitest';
import requestGuards from '../../../../src/main/opencode/request-guards';

async function setup(build = true) {
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', build ? '1' : '0');
  vi.stubEnv('OPENDESKMATE_BUILD_TOKEN_BUDGET', '120');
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

it('excludes cache reads while counting fresh input, output, reasoning and cache writes once', async () => {
  const { hooks, abort } = await setup();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const request = () => hooks['chat.params']({ sessionID: 'main' });
  const step = (id: string, total?: number) => hooks.event({ event: { type: 'message.part.updated', properties: {
    part: { id, type: 'step-finish', tokens: { total, input: 5, output: 4, reasoning: 1, cache: { read: 1000, write: 50 } } },
  } } });
  await request();
  await step('one', 1060);
  await step('one', 1060);
  await request();
  await step('two');
  await expect(request()).rejects.toThrow('120 tokens excluding cache reads');
  expect(abort).toHaveBeenCalledWith({ path: { id: 'main' } });
});

it('allows a long cached run and still enforces a reported total without a breakdown', async () => {
  const { hooks, abort } = await setup();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const request = () => hooks['chat.params']({ sessionID: 'main' });
  for (let i = 0; i < 50; i++) {
    await hooks.event({ event: { type: 'message.part.updated', properties: {
      part: { id: String(i), type: 'step-finish', tokens: {
        total: 10_002, input: 1, output: 1, reasoning: 0, cache: { read: 10_000, write: 0 },
      } },
    } } });
    await request();
  }
  expect(abort).not.toHaveBeenCalled();
  await hooks.event({ event: { type: 'message.part.updated', properties: {
    part: { id: 'last', type: 'step-finish', tokens: { total: 20, input: 0, output: 0, reasoning: 0 } },
  } } });
  await expect(request()).rejects.toThrow('120 tokens excluding cache reads');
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
