import { describe, it, vi, expect, beforeEach } from 'vitest';
import type { TaskMessage, UsageProjectWorkItem } from '@accomplish/shared';
import { messageView, resultView } from '@main/services/desk-web/message-view';
import { workboard } from '@main/services/desk-web/workboard';
import type { WebContext } from '@main/services/desk-web/context';

const { update, find, proof, verify } = vi.hoisted(() => ({
  update: vi.fn(),
  find: vi.fn(),
  proof: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('@main/store/usageProjects', () => ({
  getUsageProject: () => ({ status: 'active' }),
  listUsageProjectWorkItems: () => [find()],
  findUsageProjectWorkItem: find,
  updateUsageProjectWorkItem: update,
  listUsageProjectKanbanColumns: () => [{ id: 'open' }, { id: 'done', doneState: true }],
}));
vi.mock('@main/services/workboard-acceptance', () => ({
  refreshWorkboardEvidence: proof,
  validateAcceptanceEvidence: verify,
}));

describe('Web conversation transfer', () => {
  it('moves media to an on-demand request and strips raw tool arguments and private session data', () => {
    const sample: TaskMessage = {
      id: '1',
      type: 'tool',
      content: 'Wrote file',
      timestamp: '2026-01-01',
      toolName: 'apply_patch',
      toolInput: { patchText: '*** Update File: index.ts\n+secret-patch', token: 'secret-tool' },
      toolExecution: { status: 'completed' },
      attachments: [{ type: 'image', label: 'Chart', data: 'X'.repeat(262144) }],
    };
    const normal = messageView(sample, false);
    const low = messageView(sample, true);
    expect(normal.attachments).toEqual(sample.attachments);
    expect(low.attachments).toEqual([{ type: 'image', label: 'Chart', data: '' }]);
    expect(low.toolInput).toEqual({ patchText: '*** Update File: index.ts' });
    expect(JSON.stringify(normal)).not.toContain('secret');
    const size = (obj: unknown) => Buffer.byteLength(JSON.stringify(obj));
    console.log('Normal / low-data bytes', size(normal), size(low));
    expect(size(low)).toBeLessThan(size(normal) / 100);
    const result = resultView({
      status: 'success',
      sessionId: 'secret-cli',
      recoveryHold: { sessionId: 'secret', lastMessageId: '1', action: 'a', outcome: 'b', cause: 'c' },
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('Web workboard', () => {
  const grants = [
    'chat',
    'history',
    'trusted',
    'files',
    'edit',
    'execute',
    'terminal',
    'push',
    'approve',
    'subagents',
    'send',
  ];
  const ctx = (allow = grants) =>
    ({
      grants: allow,
      require: (...keys: string[]) => {
        if (keys.some((key) => !allow.includes(key))) throw Error('Forbidden');
      },
    }) as WebContext;
  const item = {
    id: 'a',
    usageProjectId: 'b',
    title: 'Review',
    statusId: 'open',
    priority: 'high',
    blocked: false,
    notes: [{ text: 'note', html: 'secret' }],
    acceptanceCriteria: [{ text: 'Tests pass', evidence: 'secret' }],
  } as unknown as UsageProjectWorkItem;
  const input = { id: 'a', usageProjectId: 'b' };
  beforeEach(() => {
    vi.clearAllMocks();
    find.mockReturnValue(item);
  });
  it('only exposes plain review fields to trusted devices', async () => {
    await expect(workboard(ctx(['chat', 'history']), 'work.read', input)).rejects.toThrow('Forbidden');
    const fields = await workboard(ctx(), 'work.read', input);
    expect(JSON.stringify(fields)).not.toContain('secret');
    expect(fields).toMatchObject({ title: item.title, criteria: ['Tests pass'] });
  });
  it('requires confirmation for completion, checks fresh evidence and preserves concurrent edits', async () => {
    const fields = await workboard(ctx(), 'work.read', input);
    const finish = { ...input, ...fields, statusId: 'done' };
    await expect(workboard(ctx(), 'work.update', finish)).rejects.toThrow('Confirm');
    proof.mockImplementationOnce(async () => find.mockReturnValue({ ...item, title: 'Changed on desktop' }));
    await expect(workboard(ctx(), 'work.update', { ...finish, confirm: true })).rejects.toThrow('board changed');
    expect(update).not.toHaveBeenCalled();
    find.mockReturnValue(item);
    await workboard(ctx(), 'work.update', { ...finish, confirm: true, note: 'Done' });
    expect(update).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({
        statusId: 'done',
        notes: [item.notes[0], expect.objectContaining({ text: 'Done' })],
      })
    );
  });
  it('verifies evidence only after version, grant and consent checks without mutating or exposing links', async () => {
    find.mockReturnValue({
      ...item,
      acceptanceCriteria: [
        { text: 'Needs review', evidence: { kind: 'review', url: 'https://secret.invalid' } },
        { text: 'Not linked' },
        { text: 'Reviewed', evidence: { kind: 'test', url: 'https://secret.invalid' } },
      ],
    });
    const fields = await workboard(ctx(), 'work.read', input);
    expect(JSON.stringify(fields)).not.toContain('secret');
    const check = { ...input, ...fields, checkEvidence: true, confirm: true };
    await expect(workboard(ctx(), 'work.update', { ...check, confirm: false })).rejects.toThrow('Confirm');
    await expect(workboard(ctx(grants.filter((key) => key !== 'send')), 'work.update', check)).rejects.toThrow(
      'fully trusted'
    );
    await expect(workboard(ctx(), 'work.update', { ...check, version: 'old' })).rejects.toThrow('changed');
    expect(proof).not.toHaveBeenCalled();
    verify.mockImplementationOnce(() => {
      throw Error('secret URL');
    });
    await expect(workboard(ctx(), 'work.update', check)).resolves.toEqual({
      verified: ['Review the evidence and approvals on the PC.', 'Add evidence on the PC.', 'Verified'],
    });
    expect(proof).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(update).not.toHaveBeenCalled();
  });
});
