import { describe, expect, it, vi } from 'vitest';
import type { WebContext } from '@main/services/desk-web/context';
import { assistance } from '@main/services/desk-web/assistance';
import {
  assistantResult,
  workPrompt,
  nextJobsPrompt,
  recentJobs,
  postcardPrompt,
} from '@renderer/desk-web/assistance';
import type { Chat } from '@renderer/desk-web/web-state';

const { getApiKey } = vi.hoisted(() => ({
  getApiKey: vi.fn(() => {
    throw Error('Unexpected provider request');
  }),
}));
vi.mock('@main/store/secureStorage', () => ({ getApiKey }));
vi.mock('@main/store/appSettings', () => ({ getWebhookBindMode: () => 'localhost' }));
vi.mock('@main/services/agent-context', () => ({
  resolveSelectedModelForAgent: () => {
    throw Error('No AI allowed');
  },
}));
vi.mock('@main/services/model-providers', () => ({}));
vi.mock('@main/store/agents', () => ({ listAgents: () => [{ id: 'john' }] }));
vi.mock('@main/store/schedules', () => ({
  listSchedules: () => [
    {
      id: 'one',
      enabled: false,
      workingDirectory: 'secret path',
      prompt: 'secret prompt',
      nextRunAt: 'secret next',
      runs: [{ status: 'error', error: 'secret details' }],
    },
  ],
}));

const input = { action: 'draft', agentId: 'john', timezone: 'Europe/London' };
function device(...skip: string[]) {
  const grants = [
    'chat',
    'increase',
    'trusted',
    'files',
    'edit',
    'execute',
    'terminal',
    'push',
    'approve',
    'subagents',
    'send',
  ].filter((g) => !skip.includes(g));
  return {
    grants,
    require: (...keys: string[]) => {
      if (keys.some((k) => !grants.includes(k))) throw Error('Denied');
    },
  } as WebContext;
}
describe('Web automation previews', () => {
  it.each([
    ['Every weekday at 9 am summarize my top 3 tasks', '0 9 * * 1-5', 'summarize my top 3 tasks'],
    ['Check the schedule every Sunday at 12:45 pm', '45 12 * * 0', 'Check the schedule'],
    ['Daily at 12 am take inventory', '0 0 * * *', 'take inventory'],
    ['List projects every weekend at 17:30', '30 17 * * 0,6', 'List projects'],
    ['Every 15 minutes check email', '*/15 * * * *', 'check email'],
    ['Every 4 hours list outstanding work', '0 */4 * * *', 'list outstanding work'],
  ])('parses %s as a disabled draft', (text, cron, prompt) => {
    const response = assistance(device(), { ...input, text, enabled: true });
    expect(response).toMatchObject({
      schedule: { agentId: 'john', cron, timezone: input.timezone, prompt, enabled: false },
      next: expect.any(String),
    });
    expect(getApiKey).not.toHaveBeenCalled();
  });
  it('rejects unauthorised, ambiguous or incomplete schedule drafts', () => {
    const request = { ...input, text: 'Every day at 9 am summarize expenses' };
    for (const grant of ['trusted', 'increase', 'send', 'chat'])
      expect(() => assistance(device(grant), request)).toThrow();
    for (const text of [
      'Tomorrow summarize expenses',
      'Every Monday and Tuesday run checks',
      'Daily at 25:00 make a report',
      'Every 13 minutes check',
      'Every day at 9 am',
    ]) {
      expect(() => assistance(device(), { ...input, text })).toThrow();
    }
    expect(() => assistance(device(), { ...request, agentId: 'missing' })).toThrow();
    expect(() => assistance(device(), { ...request, timezone: 'invalid' })).toThrow();
  });
  it('only shares lifecycle and gateway scope, excluding logs, prompts and disabled dates', () => {
    const status = assistance(device(), { action: 'info' });
    expect(JSON.stringify(status)).not.toContain('secret');
    expect(status).toMatchObject({ binding: 'localhost', schedules: [{ id: 'one', status: 'error' }] });
    expect(() => assistance(device('trusted'), { action: 'info' })).toThrow();
  });
});
describe('Web AI suggestions', () => {
  it('excludes unrelated, hidden, running and private history and passes selected labels only', () => {
    const item: Chat = {
      id: 'a',
      title: 'Important',
      agentId: 'john',
      status: 'completed',
      createdAt: '',
      prompt: 'secret prompt',
      messages: [],
    };
    const rows = recentJobs(
      [
        item,
        ...[
          { privacyMode: 'incognito' as const },
          { agentId: 'other' },
          { buildMode: true },
          { archived: true },
          { hiddenFromHistory: true },
          { parentTaskId: 'parent' },
          { status: 'running' as const },
        ].map((patch) => ({ ...item, ...patch, id: 'hidden' })),
      ],
      'john',
      false
    );
    expect(rows).toEqual([{ id: 'a', title: 'Important', status: 'completed' }]);
    const prompt = nextJobsPrompt(rows, 'Prioritize');
    expect(prompt).not.toContain('secret');
    expect(prompt).toContain('Important');
  });
  it('includes checklist metadata only when explicitly selected', () => {
    const checklist = {
      name: 'Items',
      context: 'private context',
      items: [
        { text: 'Test', completed: false, dueDate: '2026-03-04', assignees: ['Ada'] },
        { text: 'Finished', completed: true, assignees: [] },
      ],
    };
    const config = { purpose: 'review', instructions: '', checklist };
    const basic = workPrompt(config);
    expect(basic).toContain('Test');
    for (const field of ['Ada', '2026-03-04', 'Finished', 'private context']) expect(basic).not.toContain(field);
    const expanded = workPrompt({ ...config, dates: true, people: true, context: true, completed: true });
    for (const field of ['Ada', '2026-03-04', 'Finished', 'private context']) expect(expanded).toContain(field);
    expect(
      workPrompt({ purpose: 'write', instructions: '', note: { title: 'Title', text: 'Approved' } })
    ).toContain('Approved');
  });
  it('accepts bounded job and postcard suggestions as plain text and ignores injected actions', () => {
    const job = { title: 'Review', why: 'Deadline', prompt: 'Check requirements' };
    expect(assistantResult(JSON.stringify({ jobs: [{ ...job, op: 'task.start' }] }))).toEqual({
      jobs: [job],
    });
    const postcard = { title: 'Overview', summary: 'Progress', highlights: ['Ready'] };
    expect(assistantResult(JSON.stringify({ postcard: { ...postcard, href: 'secret' } }))).toEqual({
      postcard,
    });
    expect(assistantResult(JSON.stringify({ jobs: [job, job, job, job] }))).toEqual({});
    expect(assistantResult('{"postcard":42}')).toEqual({});
    expect(assistantResult('{"jobs":[null]}')).toEqual({});
    expect(postcardPrompt('x'.repeat(13000))).not.toContain('x'.repeat(12001));
  });
});
