import { beforeEach, describe, it, expect, vi } from 'vitest';
import { workboard } from '@main/services/desk-web/workboard';
import type { WebContext } from '@main/services/desk-web/context';
import {
  createUsageProject,
  createUsageProjectWorkItem,
  createUsageAssignee,
  findUsageProjectWorkItem,
  updateUsageProject,
  listUsageProjectKanbanColumns,
  getUsageProject,
} from '@main/store/usageProjects';
vi.mock('electron-store', () => ({
  default: class {
    private state = new Map<string, unknown>();
    get(k: string) {
      return structuredClone(this.state.get(k));
    }
    set(k: string, v: unknown) {
      this.state.set(k, structuredClone(v));
    }
  },
}));
vi.mock('@main/services/workboard-acceptance', () => ({
  refreshWorkboardEvidence: vi.fn(),
  parseAcceptanceCriteria: () => [],
  validateAcceptanceEvidence: vi.fn(),
}));
vi.mock('@main/store/usagePricing', () => ({ getUsagePricingSettings: () => ({ currency: 'GBP' }) }));
vi.mock('@main/store/buildTaskHistory', () => ({
  getBuildTaskSession: (id: string) => ({
    id,
    agentId: 'desk',
    runs: id === 'mixed' ? [{ taskId: 'okBuild' }, { taskId: 'blocked' }] : [{ taskId: 'okBuild' }],
  }),
}));
const sources = vi.hoisted(() => ({ board: '', title: 'Source' }));
vi.mock('@main/store/taskHistory', () => ({
  getTaskList: () => [
    { id: 'target', summary: sources.title, usageProjectId: sources.board },
    { id: 'other', usageProjectId: 'another' },
    { id: 'privateSource', usageProjectId: sources.board, privacyMode: 'incognito' },
    { id: 'nested', usageProjectId: sources.board, parentTaskId: 'x' },
    { id: 'notChat', usageProjectId: sources.board, buildMode: true },
    { id: 'okBuild', buildMode: true, agentId: 'desk' },
    { id: 'private', privacyMode: 'incognito' },
    { id: 'blocked' },
    { id: 'hidden', hiddenFromHistory: true },
    { id: 'ok' },
  ],
}));
vi.mock('@main/services/usage-projects', () => ({
  getUsageProjectAnalytics: () => ({
    summary: { totalTokens: 900, cost: 8, unpricedProviders: [] },
    daily: [],
    workBreakdown: [{ taskId: 'SECRET' }],
  }),
  getUsageProjectSummary: () => ({
    project: { notes: 'SECRET' },
    summary: { totalTokens: 900, cost: 8, unpricedProviders: [] },
  }),
}));
function device(...skip: string[]) {
  const grants = ['chat', 'files', 'trusted', 'approve', 'edit', 'history', 'increase', 'unlimited'].filter(
    (g) => !skip.includes(g)
  );
  return {
    grants,
    require: (...keys: string[]) => {
      if (keys.some((k) => !grants.includes(k))) throw Error('Denied');
    },
    visible: (t: { id: string }) => t.id !== 'blocked',
  } as WebContext;
}
let usageProjectId: string;
const call = (op: string, data: Record<string, unknown> = {}, ctx = device()) =>
  workboard(ctx, 'work.' + op, { usageProjectId, ...data });
const view = async () =>
  (await call('manage')) as {
    version: string;
    name: string;
    windows: { id: string }[];
    archive: { id: string }[];
    people: { id: string; name: string; open: number }[];
  };
async function change(action: string, data: Record<string, unknown> = {}, ctx = device()) {
  return call('change', { version: (await view()).version, confirm: true, action, ...data }, ctx);
}
describe('Web board management', () => {
  beforeEach(() => {
    usageProjectId = createUsageProject({ name: 'Test', notes: 'SECRET' }).id;
    sources.board = usageProjectId;
  });
  it('only links a reviewed regular chat already assigned to this board', async () => {
    const { id } = createUsageProjectWorkItem({ usageProjectId, title: 'Manual' });
    const data = { ...(await call('read', { id })), id, action: 'sources' };
    await expect(call('read', data, device('approve'))).rejects.toThrow('Denied');
    const options = (await call('read', data)) as { id: string; version: string }[];
    expect(options).toEqual([expect.objectContaining({ id: 'target' })]);
    const request = { ...data, linkTask: 'target', sourceVersion: options[0].version, confirm: true };
    await expect(call('update', { ...request, confirm: false })).rejects.toThrow('confirm');
    await expect(call('update', { ...request, linkTask: 'privateSource' })).rejects.toThrow('confirm');
    sources.title = 'New';
    await expect(call('update', request)).rejects.toThrow('confirm');
    sources.title = 'Source';
    await call('update', request);
    expect(findUsageProjectWorkItem(id)).toMatchObject({
      usageProjectId,
      sourceType: 'chat_task',
      sourceId: 'target',
    });
    await expect(call('update', request)).rejects.toThrow('changed');
  });
  it('authorizes every run before including Build session sources', async () => {
    for (const sourceId of ['allowed', 'mixed'])
      createUsageProjectWorkItem({ usageProjectId, sourceType: 'build_session', sourceId, title: sourceId });
    expect(await call('list')).toEqual([expect.objectContaining({ title: 'allowed' })]);
  });
  it('persists calendar dates and checklist changes once while retaining desktop fields', async () => {
    const startDate = '2026-03-05T12:24:30.000Z';
    const step = {
      id: 'step1',
      text: 'Review',
      completed: false,
      dueDate: startDate,
      createdAt: startDate,
      assigneeIds: ['one'],
    };
    const list = { name: 'QA', id: 'list1', createdAt: startDate, items: [step], context: 'Context' };
    const { id } = createUsageProjectWorkItem({
      usageProjectId,
      title: 'QA',
      checklist: [step],
      checklistLists: [list],
      startDate,
      dueDate: startDate,
    });
    const data = { ...(await call('read', { id })), id };
    expect(data).toMatchObject({
      startDate: '2026-03-05',
      dueDate: '2026-03-05',
      checklists: [{ name: 'QA' }],
    });
    const progress = [
      { name: 'QA', items: [{ ...step, completed: true, assigneeIds: ['other'] }] },
      { name: 'Publish', items: [{ text: 'Check deployment', completed: false }] },
    ];
    await expect(call('update', { ...data, progress }, device('edit'))).rejects.toThrow('Denied');
    await expect(call('update', { ...data, progress: [] })).rejects.toThrow('Keep');
    await expect(
      call('update', { ...data, progress: [{ name: 'QA', items: [{ ...step, text: 'Rewrite' }] }] })
    ).rejects.toThrow('Keep');
    await call('update', { ...data, progress });
    const stored = findUsageProjectWorkItem(id)!;
    expect(stored.startDate).toBe(startDate);
    expect(stored.checklistLists?.[0]).toMatchObject({ ...list, items: [{ ...step, completed: true }] });
    expect(stored.checklist).toEqual(stored.checklistLists?.flatMap((list) => list.items));
    await expect(call('update', data)).rejects.toThrow('changed');
    const next = { ...(await call('read', { id })), id };
    await call('update', { ...next, dueDate: '2026-03-06' });
    expect(findUsageProjectWorkItem(id)!.dueDate).toBe('2026-03-06T00:00:00.000Z');
  });
  it('rejects overflow and archived boards without silently discarding data', async () => {
    const notes = Array.from({ length: 100 }, (_, i) => ({
      id: 'n' + i,
      text: 'note',
      createdAt: '2026-01-01',
    }));
    const { id } = createUsageProjectWorkItem({ usageProjectId, title: 'Full', notes });
    const data = { ...(await call('read', { id })), id };
    await expect(call('update', { ...data, note: 'New' })).rejects.toThrow('100 notes');
    await expect(call('update', { ...data, description: 'x'.repeat(5001) })).rejects.toThrow();
    await change('archiveBoard');
    await expect(call('update', data)).rejects.toThrow('no longer available');
  });
  it('requires fresh versions, explicit confirmation and management grants', async () => {
    const before = await view();
    await expect(change('rename', { name: 'changed' }, device('approve'))).rejects.toThrow('Denied');
    await expect(change('rename', { name: 'changed', confirm: false })).rejects.toThrow('Confirm');
    updateUsageProject(usageProjectId, { name: 'PC edit' });
    await expect(change('rename', { name: 'overwrite', version: before.version })).rejects.toThrow('changed');
    await change('rename', { name: 'new' });
    expect((await view()).name).toBe('new');
    await expect(change('archiveBoard', {}, device('unlimited'))).rejects.toThrow('Denied');
    await change('archiveBoard');
    const [record] = (await call('manage', { action: 'archived' })) as { version: string }[];
    await call('change', { action: 'restoreBoard', confirm: true, version: record.version });
    expect(getUsageProject(usageProjectId)?.status).toBe('active');
  });
  it('keeps task-linked items private and excludes unrelated work from the workload', async () => {
    const p = createUsageAssignee({ name: 'Jane', email: 'SECRET' });
    for (const sourceId of ['private', 'hidden', 'blocked', 'ok']) {
      createUsageProjectWorkItem({
        usageProjectId,
        sourceType: 'chat_task',
        sourceId,
        title: sourceId === 'ok' ? 'allowed' : 'SECRET',
        assigneeIds: [p.id],
      });
    }
    createUsageProjectWorkItem({
      usageProjectId: createUsageProject({ name: 'Other' }).id,
      title: 'SECRET',
      assigneeIds: [p.id],
    });
    const result = await view();
    expect(JSON.stringify(result)).not.toContain('SECRET');
    expect(result.people.find((u) => u.id === p.id)?.open).toBe(1);
    expect(await call('list')).toEqual([expect.objectContaining({ title: 'allowed' })]);
  });
  it('assigns, archives and restores items without modifying their notes', async () => {
    await change('personAdd', { name: 'Sam' });
    const id = (await view()).people.find((p) => p.name === 'Sam')!.id;
    const item = createUsageProjectWorkItem({ usageProjectId, title: 'Task' });
    const data = { ...(await call('read', { id: item.id })), id: item.id, assigneeIds: [id] };
    await expect(call('update', data)).rejects.toThrow('Confirm');
    await call('update', { ...data, confirm: true });
    expect(findUsageProjectWorkItem(item.id)?.assigneeIds).toEqual([id]);
    const version = ((await call('read', { id: item.id })) as { version: string }).version;
    await call('update', { id: item.id, version, confirm: true, archive: true });
    expect((await view()).archive).toEqual([{ id: item.id, title: 'Task' }]);
    await change('restoreItem', { id: item.id });
    expect(findUsageProjectWorkItem(item.id)?.archived).toBe(false);
    await change('personRename', { id, name: 'Samuel' });
    await change('personArchive', { id });
  });
  it('limits each budget change to the selected board and required spending grants', async () => {
    const budget = {
      name: 'Trial',
      start: '2026-03-01',
      tokenLimit: 300,
      moneyLimit: null,
      mode: 'block',
      enabled: true,
    };
    await expect(change('budgetCreate', budget, device('increase'))).rejects.toThrow('Denied');
    await expect(change('budgetCreate', { ...budget, start: '2026-02-31' })).rejects.toThrow();
    await change('budgetCreate', budget);
    const id = (await view()).windows[0].id;
    await expect(change('budgetUpdate', { ...budget, id: 'another' })).rejects.toThrow('on this board');
    await expect(change('budgetUpdate', { ...budget, id, mode: 'warn' }, device('unlimited'))).rejects.toThrow(
      'Denied'
    );
    await change('budgetUpdate', { ...budget, id, tokenLimit: 400 });
    await expect(change('budgetDelete', { id }, device('unlimited'))).rejects.toThrow('Denied');
    await change('budgetDelete', { id });
    expect((await view()).windows).toHaveLength(0);
  });
  it('reorders columns without deleting occupied columns or touching a different board', async () => {
    await change('columnAdd', { name: 'Review' });
    const columns = () => listUsageProjectKanbanColumns(usageProjectId);
    const id = columns().at(-1)!.id;
    await change('columnMove', { id, direction: 'up' });
    expect(columns().at(-2)!.id).toBe(id);
    await change('columnEdit', { id, name: 'Check', wipLimit: 3 });
    await expect(change('columnDelete', { id: 'other' })).rejects.toThrow();
    await change('columnDelete', { id });
    const item = createUsageProjectWorkItem({ usageProjectId, title: 'In progress' });
    await expect(change('columnDelete', { id: item.statusId })).rejects.toThrow('Move');
  });
});
