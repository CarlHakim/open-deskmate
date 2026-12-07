import { afterEach, expect, it, vi } from 'vitest';
import { fixtures, grade, trialMessages } from '../../../../src/main/services/harness-lab/evaluation';
import requestGuards from '../../../../src/main/opencode/request-guards';

afterEach(() => vi.unstubAllEnvs());

it('scores the outcome and its original call independently on fixed cases under both layouts', () => {
  const cases = fixtures('fixture-seed', 'layout').filter(f => f.layoutEvidence);
  expect(cases.filter(f => f.heldOut)).toHaveLength(8);
  for (const fixture of cases) {
    const adjacent = trialMessages(fixture, {}).at(-1)!.content;
    const recent = trialMessages(fixture, { evidenceLayout: 'recent' }).at(-1)!.content;
    expect(recent.startsWith(adjacent)).toBe(true);
    expect(recent).toContain('[Earlier tool results from this session]');
    expect(grade(fixture, JSON.stringify({ answer: fixture.answer, evidence: 'unrelated call' }))).toEqual([true, false]);
    expect(grade(fixture, JSON.stringify({ answer: fixture.answer, evidence: fixture.evidence }))).toEqual([true, true]);
  }
});

it('indexes only earlier eligible tool results in the recipient session when the workspace uses the recent layout', async () => {
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST','1');
  vi.stubEnv('OPENDESKMATE_EVIDENCE_LAYOUT','recent');
  const tool = (id: string, session: string) => ({info: {id, role: 'assistant', sessionID: session},
    parts: [{type: 'tool', id: 'part_' + id, tool: 'webfetch', callID: 'call_' + id, state: {status: 'completed', output: 'trace ' + id}}]});
  const foreign = tool('foreign', 'other');
  const earlier = tool('earlier', 'local');
  const active = tool('latest', 'local');
  const messages = [foreign, earlier, active];
  const hooks = await requestGuards({ client: { session: { abort: vi.fn() } } });
  await hooks['experimental.chat.messages.transform']({}, {messages});
  const text = messages[2].parts[0].state.output;
  expect(text).toContain('call_earlier');
  expect(text).not.toContain('foreign');
  expect(active.parts[0].state.output).toBe('trace latest');
});
