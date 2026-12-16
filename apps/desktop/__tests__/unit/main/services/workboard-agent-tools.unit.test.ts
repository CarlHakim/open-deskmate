import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as usageProjects from '@main/store/usageProjects';
import * as history from '@main/store/buildTaskHistory';
import * as workboard from '@main/services/workboard-agent-tools';
import * as audit from '@main/services/audit';

const mockStores = vi.hoisted(() => new Map<string, Record<string, unknown>>());

vi.mock('electron-store', () => {
  class MockStore<T extends Record<string, unknown>> {
    private name: string;
    private defaults: Partial<T>;

    constructor(options?: { name?: string; defaults?: T }) {
      this.name = options?.name || 'default';
      this.defaults = options?.defaults ?? {};
    }

    private get data(): Record<string, unknown> {
      if (!mockStores.has(this.name)) mockStores.set(this.name, structuredClone(this.defaults));
      return mockStores.get(this.name)!;
    }

    get(key: string) {
      return this.data[key];
    }

    set(key: string, value: unknown) {
      this.data[key] = value;
    }
  }

  return { default: MockStore };
});

describe('workboard agent tools', () => {
  beforeEach(() => {
    mockStores.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mutates usage project work items and records contextual audit entries', async () => {
    const project = usageProjects.createUsageProject({ name: 'Hermes board', trackingEnabled: true });

    const created = workboard.executeWorkboardAgentTool('create', {
      projectId: project.id,
      title: 'Ship Workboard agent tools',
      description: 'Expose Kanban actions to agents.',
      statusName: 'Ready',
      tags: ['agent-tools'],
      parentTaskId: 'task-123',
      parentAgentId: 'agent-main',
    });
    const itemId = (created.item as { id: string }).id;

    workboard.executeWorkboardAgentTool('comment', {
      itemId,
      title: 'Implementation note',
      text: 'Created through the node-tools bridge.',
      parentTaskId: 'task-123',
      parentAgentId: 'agent-main',
    });
    workboard.executeWorkboardAgentTool('block', {
      itemId,
      reason: 'Waiting on review.',
      parentTaskId: 'task-123',
      parentAgentId: 'agent-main',
    });
    workboard.executeWorkboardAgentTool('unblock', {
      itemId,
      text: 'Review completed.',
      parentTaskId: 'task-123',
      parentAgentId: 'agent-main',
    });
    workboard.executeWorkboardAgentTool('link', {
      itemId,
      url: 'https://example.com/spec',
      title: 'Spec',
      parentTaskId: 'task-123',
      parentAgentId: 'agent-main',
    });
    const completed = workboard.executeWorkboardAgentTool('complete', {
      itemId,
      text: 'Ready to hand off.',
      parentTaskId: 'task-123',
      parentAgentId: 'agent-main',
    });

    const stored = usageProjects.listUsageProjectWorkItems(project.id, { includeArchived: true })[0];
    expect(stored.id).toBe(itemId);
    expect(stored.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(stored.blocked).toBe(false);
    expect(stored.sources?.[0]).toMatchObject({ title: 'Spec', url: 'https://example.com/spec' });
    expect(stored.notes.map((note) => note.title)).toEqual(expect.arrayContaining([
      'Implementation note',
      'Unblocked',
      'Completed',
    ]));
    expect((completed.item as { completedAt?: string }).completedAt).toBe(stored.completedAt);

    const events = audit.listAuditEvents({ includeDerived: false, limit: 20 }).events;
    expect(events.map((event) => event.action)).toEqual(expect.arrayContaining([
      'workboard.create',
      'workboard.comment',
      'workboard.block',
      'workboard.unblock',
      'workboard.link',
      'workboard.complete',
    ]));
    const createEvent = events.find((event) => event.action === 'workboard.create');
    expect(createEvent).toMatchObject({
      agentId: 'agent-main',
      taskId: 'task-123',
      projectId: project.id,
      targetType: 'workboard_item',
      targetId: itemId,
      source: 'workboard-agent-tools',
    });
    expect(events.find((event) => event.action === 'workboard.block')?.status).toBe('warning');
  }, 10_000);

  it('requires evidence on completion through the editor, status columns and agent tools', async () => {
    const project = usageProjects.createUsageProject({ name: 'Release' });
    const projectId = project.id;
    const columns = usageProjects.listUsageProjectKanbanColumns(projectId);
    const done = columns.find(column => column.doneState)!;
    const { item } = workboard.executeWorkboardAgentTool('create', {
      projectId, title: 'Update the app', acceptanceCriteria: [{ text: 'Upgrade keeps existing chats' }],
    });
    const itemId = (item as { id: string }).id;
    const getItem = () => usageProjects.listUsageProjectWorkItems(projectId).find(card => card.id === itemId)!;
    const criterion = getItem().acceptanceCriteria![0];
    expect(criterion.id).toBeTruthy();
    const missing = /Link a test result or review.*Upgrade keeps existing chats/;
    expect(() => usageProjects.updateUsageProjectWorkItem(itemId, { statusId: done.id, completedAt: null })).toThrow(missing);
    expect(() => usageProjects.updateUsageProjectWorkItem(itemId, { completedAt: new Date().toISOString() })).toThrow(missing);
    expect(() => usageProjects.updateUsageProjectKanbanColumn(getItem().statusId, { doneState: true })).toThrow(missing);
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId })).toThrow(missing);
    expect(getItem().statusId).not.toBe(done.id);
    expect(() => workboard.executeWorkboardAgentTool('update', {
      itemId, acceptanceCriteria: [{ ...criterion, evidence: { kind: 'test', url: 'file:///local' } }],
    })).toThrow(/http/);
    expect(() => workboard.executeWorkboardAgentTool('update', {
      itemId, acceptanceCriteria: [{ ...criterion, evidence: { kind: 'workboard', itemId } }],
    })).toThrow(/another item/);
    const review = usageProjects.createUsageProjectWorkItem({ usageProjectId: projectId, title: 'Review upgrade log' });
    const other = usageProjects.createUsageProject({ name: 'Another project' });
    const otherReview = usageProjects.createUsageProjectWorkItem({ usageProjectId: other.id, title: 'Different release' });
    expect(() => workboard.executeWorkboardAgentTool('update', {
      itemId, acceptanceCriteria: [{ ...criterion, evidence: { kind: 'workboard', itemId: otherReview.id } }],
    })).toThrow(/this project/);
    const testReview = usageProjects.createUsageProjectWorkItem({usageProjectId:projectId,title:'Assess CI results'});
    workboard.executeWorkboardAgentTool('complete', { itemId:testReview.id });
    workboard.executeWorkboardAgentTool('update', {
      itemId, acceptanceCriteria: [
        { ...criterion, evidence: { kind: 'workboard', itemId:testReview.id } },
        { text: 'Changes reviewed', evidence: { kind: 'workboard', itemId: review.id } },
      ],
    });
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId })).toThrow(/passing reviews/);
    const verdicts = getItem().acceptanceCriteria!.map(row => ({ ...row, reviewRequest: { reviewer: 'Sam', verdict: 'pass' as const } }));
    expect(() => workboard.executeWorkboardAgentTool('update', { itemId, acceptanceCriteria: verdicts })).toThrow(/workspace reviewer/);
    usageProjects.updateUsageProjectWorkItem(itemId, { acceptanceCriteria: verdicts }, true);
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId })).toThrow(/Complete the linked review/);
    workboard.executeWorkboardAgentTool('complete', { itemId: review.id });
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId })).toThrow(/linked review changed/);
    usageProjects.updateUsageProjectWorkItem(itemId, { acceptanceCriteria: getItem().acceptanceCriteria!.map(row =>
      row.evidence?.kind === 'workboard' && row.evidence.itemId === review.id ? { ...row, reviewRequest: { reviewer: 'Sam', verdict: 'pass' as const } } : row) }, true);
    workboard.executeWorkboardAgentTool('complete', { itemId });
    expect(getItem().completedAt).toBeTruthy();
    expect(getItem().acceptanceCriteria).toMatchObject([
      { ...criterion, evidence: { kind: 'workboard', itemId:testReview.id } },
      { id: expect.any(String), text: 'Changes reviewed', evidence: { kind: 'workboard', itemId: review.id } },
    ]);
    expect(() => usageProjects.updateUsageProjectWorkItem(review.id, { usageProjectId: other.id })).toThrow(/links/);
  });

  it('attaches the recorded passing Build test and retains the receipt when the next run replaces it', async () => {
    const project = usageProjects.createUsageProject({ name: 'Checkout' });
    const session = history.createBuildTaskSession({ agentId: 'designer', titleSourcePrompt: 'Build checkout', goalPrompt: 'Build checkout',
      workspaceRelativePath: '.', usageProjectId: project.id });
    const timestamp = new Date().toISOString();
    history.updateBuildTaskSession({ sessionId: session.id, latestQualityCheckRun: {
      id: 'win-12', agentId: 'designer', workspaceRoot: 'work', workspaceRelativePath: '.', startedAt: timestamp,
      completedAt: timestamp, status: 'success', checks: [{ kind: 'test', label: 'Unit tests', status: 'success', command: 'pnpm test', summary: '8 passed' }],
    } });
    const item = usageProjects.createUsageProjectWorkItem({ usageProjectId: project.id, title: 'Checkout works' });
    const shown = workboard.executeWorkboardAgentTool('show', { itemId: item.id, includeTestResults: true });
    expect(shown.testResults).toEqual([expect.objectContaining({ runId: 'win-12', summary: '8 passed' })]);
    const criterion = { id: 'c', text: 'Checkout succeeds', evidence: { kind: 'build-test', runId: 'win-12', sessionId: session.id, summary: 'unverified' } };
    const attached = workboard.executeWorkboardAgentTool('update', { itemId: item.id, acceptanceCriteria: [criterion] });
    expect(attached.item).toMatchObject({ acceptanceCriteria: [{ evidence: { summary: '8 passed', command: 'pnpm test' } }] });
    history.updateBuildTaskSession({ sessionId: session.id, latestQualityCheckRun: null });
    expect(history.listWorkboardBuildTestResults(project.id)).toEqual([]);
    workboard.executeWorkboardAgentTool('update', { itemId: item.id, acceptanceCriteria: [criterion] });
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId: item.id })).toThrow(/current committed project/);
    expect(() => workboard.executeWorkboardAgentTool('create', { projectId: project.id, title: 'Other card', acceptanceCriteria: [criterion] })).toThrow(/recorded passing Build test/);
  });

  it('requires independent matching decisions on the same criterion and evidence revision', () => {
    const project = usageProjects.createUsageProject({ name: 'Peer review' });
    const initial = { id: 'tone', text: 'Tone fits the audience', requiredReviewers: 2 as const,
      evidence: { kind: 'review' as const, url: 'https://review.example/versions/1' } };
    const item = usageProjects.createUsageProjectWorkItem({ usageProjectId: project.id, title: 'Review text', acceptanceCriteria: [initial] });
    const vote = (reviewer: string, verdict: 'pass' | 'fail', row = initial) => usageProjects.updateUsageProjectWorkItem(item.id, {
      acceptanceCriteria: [{ ...row, reviewRequest: { reviewer, verdict } }],
    }, true);
    vote('Ada', 'pass');
    expect(() => vote('ADA', 'pass')).toThrow(/one decision/);
    vote('Grace', 'fail');
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId: item.id })).toThrow(/matching passing reviews/);
    const revised = { ...initial, evidence: { kind: 'review' as const, url: 'https://review.example/versions/2' } };
    expect(vote('Grace', 'pass', revised).acceptanceCriteria![0].reviews).toHaveLength(1);
    vote('Ada', 'pass', revised);
    expect(() => workboard.executeWorkboardAgentTool('complete', { itemId: item.id })).toThrow(/successful GitHub Actions/);
  });

  it('lists and shows boards without mutating item content', async () => {
    const project = usageProjects.createUsageProject({ name: 'Read board', trackingEnabled: true });
    const created = workboard.executeWorkboardAgentTool('create', {
      projectId: project.id,
      title: 'Readable item',
      parentTaskId: 'task-read',
      parentAgentId: 'agent-main',
    });
    const itemId = (created.item as { id: string }).id;

    const listed = workboard.executeWorkboardAgentTool('list', {
      projectName: 'Read board',
      query: 'readable',
      parentTaskId: 'task-read',
      parentAgentId: 'agent-main',
    });
    const shown = workboard.executeWorkboardAgentTool('show', {
      itemId,
      parentTaskId: 'task-read',
      parentAgentId: 'agent-main',
    });

    expect(((listed.projects as Array<{ items: unknown[] }>)[0]?.items || [])).toHaveLength(1);
    expect((shown.item as { title?: string }).title).toBe('Readable item');
    expect(audit.listAuditEvents({ includeDerived: false, limit: 10 }).events.map((event) => event.action))
      .toEqual(expect.arrayContaining(['workboard.list', 'workboard.show']));
  });
});
