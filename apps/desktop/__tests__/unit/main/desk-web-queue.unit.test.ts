import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebContext } from '@main/services/desk-web/context';
import { queueAction } from '@main/services/desk-web/queue';

const mocks = vi.hoisted(() => ({
  cancel: vi.fn(),
  archive: vi.fn(),
  close: vi.fn(),
  jobs: vi.fn(),
  runs: vi.fn(),
}));
vi.mock('@main/store/taskHistory', () => ({
  getTaskList: () => [
    { id: 'public', prompt: 'Visible', agentId: 'owner' },
    { id: 'private', privacyMode: 'incognito', agentId: 'owner' },
    { id: 'hidden', hiddenFromHistory: true, agentId: 'owner' },
    { id: 'build', prompt: 'Build', buildMode: true, agentId: 'owner' },
    { id: 'excluded', prompt: 'Other project', buildMode: true, agentId: 'owner' },
  ],
}));
vi.mock('@main/store/subagentRegistry', () => ({ listSubagentRuns: mocks.runs }));
vi.mock('@main/services/messaging-schedules', () => ({
  listMessagingSchedules: mocks.jobs,
  cancelMessagingSchedule: mocks.cancel,
}));
vi.mock('@main/services/subagents/subagent-control', () => ({
  archiveSubagentRun: mocks.archive,
  closeSubagentSession: mocks.close,
}));

const grants = ['trusted', 'send', 'chat', 'subagents', 'history', 'approve'];
function device(rights = grants) {
  return {
    grants: rights,
    require: (...keys: string[]) => {
      if (!keys.every((k) => rights.includes(k))) throw Error('Denied');
    },
    visible: (t: { id: string }) => t.id !== 'excluded',
  } as WebContext;
}
const schedule = {
  id: 'job',
  agentId: 'owner',
  connectorId: 'telegram',
  targetId: 'friend',
  status: 'pending',
  at: '2026-02-01',
  detail: 'private provider response',
  sealed: 'secret',
};
const run = {
  runId: 'child',
  parentTaskId: 'public',
  parentAgentId: 'owner',
  childAgentId: 'helper',
  status: 'done',
  updatedAt: '2026-02-01',
  sessionId: 'sensitive session',
};
async function first(op: string) {
  const rows = (await queueAction(device(), op, {})) as Array<{ id: string; version: string }>;
  return { id: rows[0].id, version: rows[0].version, confirm: true };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.jobs.mockReturnValue([schedule]);
  mocks.runs.mockReturnValue([run]);
  mocks.cancel.mockReturnValue(true);
});

describe('Paired device queues', () => {
  it('only shares delivery metadata with authorised devices', async () => {
    for (const grant of ['trusted', 'chat', 'send']) {
      await expect(queueAction(device(grants.filter((k) => k !== grant)), 'queue.messages', {})).rejects.toThrow(
        'Denied'
      );
    }
    const rows = JSON.stringify(await queueAction(device(), 'queue.messages', {}));
    expect(rows).toContain('friend');
    expect(rows).not.toMatch(/secret|provider response|sealed/);
  });
  it('cancels the reviewed pending message only after authorisation and confirmation', async () => {
    const input = await first('queue.messages');
    await expect(queueAction(device(), 'queue.cancel', { ...input, confirm: false })).rejects.toThrow('Confirm');
    await expect(queueAction(device(grants.filter((k) => k !== 'approve')), 'queue.cancel', input)).rejects.toThrow(
      'Denied'
    );
    mocks.jobs.mockReturnValueOnce([{ ...schedule, targetId: 'different' }]);
    await expect(queueAction(device(), 'queue.cancel', input)).rejects.toThrow('changed');
    mocks.jobs.mockReturnValueOnce([{ ...schedule, status: 'sending' }]);
    await expect(queueAction(device(), 'queue.cancel', input)).rejects.toThrow('pending');
    expect(mocks.cancel).not.toHaveBeenCalled();
    await queueAction(device(), 'queue.cancel', input);
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('job');
  });
  it('filters hidden, private, missing, unassigned and unauthorised parents', async () => {
    mocks.runs.mockReturnValue(
      ['public', 'build', 'excluded', 'hidden', 'private', 'deleted']
        .map((parentTaskId) => ({ ...run, runId: parentTaskId, parentTaskId }))
        .concat([{ ...run, runId: 'mismatch', parentAgentId: 'someone' }])
    );
    const chat = await queueAction(device(), 'queue.helpers', {});
    expect(chat).toEqual([expect.objectContaining({ id: 'public' })]);
    expect(JSON.stringify(chat)).not.toContain('sensitive session');
    expect(await queueAction(device([...grants, 'build']), 'queue.helpers', {})).toHaveLength(2);
  });
  it('requires a current review and a finished run to archive, and full trust to close', async () => {
    const input = { ...(await first('queue.helpers')), archived: true };
    mocks.runs.mockReturnValueOnce([{ ...run, updatedAt: '2026-02-02' }]);
    await expect(queueAction(device(), 'queue.archive', input)).rejects.toThrow('changed');
    await expect(queueAction(device(grants.filter((k) => k !== 'trusted')), 'queue.close', input)).rejects.toThrow(
      'Denied'
    );
    expect(mocks.close).not.toHaveBeenCalled();
    await queueAction(device(), 'queue.archive', input);
    expect(mocks.archive).toHaveBeenCalledExactlyOnceWith('child', true);
    mocks.runs.mockReturnValue([{ ...run, status: 'running' }]);
    const current = await first('queue.helpers');
    await expect(queueAction(device(), 'queue.archive', { ...current, archived: true })).rejects.toThrow('Stop');
    await queueAction(device(), 'queue.close', current);
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith('child');
  });
});
