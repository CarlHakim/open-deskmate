import { beforeEach, expect, it, vi } from 'vitest';
import type { AutomationRun, ScheduledTask, TaskResult } from '@accomplish/shared';
import { dispatchWebhook, listAutomationRuns } from '@main/services/automation-history';
import { initializeTaskTurnTracking } from '@main/runtime/task-execution-bootstrap';
import { updateTurnUsage } from '@main/store/tokenUsage';

const state = vi.hoisted(() => ({ files: new Map<string, Record<string, unknown>>(), fail: false }));
vi.mock('electron-store', () => ({
  default: class {
    constructor(private config: { name: string; defaults: Record<string, unknown> }) {}
    get(key: string) {
      return structuredClone((state.files.get(this.config.name) ?? this.config.defaults)[key]);
    }
    set(key: string, value: unknown) {
      if (state.fail) throw new Error('simulated lock');
      state.files.set(this.config.name, { [key]: structuredClone(value) });
    }
  },
}));
vi.mock('@main/services/context/model-registry', () => ({
  getPricingForModel: () => undefined,
  computeCostUsd: () => undefined,
}));

const context = { agentId: 'desk', channel: 'webhook', privateChat: false, webChat: false };
const history = () => listAutomationRuns([], 'desk');
const sameTask = 'gateway_reused';

function turn(automationRunId: string | undefined, turnId: string) {
  initializeTaskTurnTracking({
    taskId: sameTask,
    turnId,
    automationRunId,
    activeTurnByTaskId: new Map(),
    prepared: {
      model: 'test',
      provider: 'openai',
      context: { contextLimitTokens: 2000, maxOutputTokens: 200, headroomSafetyTokens: 5 },
      estimate: {
        promptTokensEst: 500, estimated: true,
        breakdown: { system: 0, tools: 0, retrieved: 0, history: 0, newMessage: 500 },
      },
      droppedMessages: 0,
      trimmed: false,
      summaryInserted: false,
      shouldResetSession: false,
    },
  });
}

beforeEach(() => {
  state.files.clear();
  state.fail = false;
});

it('counts only the turns in one webhook, updates estimates, and snapshots results before usage expires', async () => {
  let resolve!: (result: TaskResult) => void;
  const completion = new Promise<TaskResult>(done => { resolve = done; });
  turn(undefined, 'older');
  const started = await dispatchWebhook(context, async internal => {
    turn(internal!.automationRunId, 'initial');
    turn(internal!.automationRunId, 'automatic');
    return { taskId: sameTask, completion };
  });
  expect(started.completion).toBe(completion);
  expect(history()[0]).toMatchObject({
    name: 'Incoming webhook', agentId: 'desk', status: 'running', totalTokens: 1000, estimatedTokens: true,
  });
  updateTurnUsage('initial', { inputTokens: 30, cachedInputTokens: 22, outputTokens: 10, totalTokens: 40, estimated: false });
  updateTurnUsage('initial', { inputTokens: 60, cachedInputTokens: 30, outputTokens: 20, totalTokens: 80, estimated: false });
  updateTurnUsage('automatic', { inputTokens: 12, outputTokens: 8, totalTokens: 20, estimated: false });
  resolve({ status: 'success', sessionId: 'secret-session' });
  await completion;
  await dispatchWebhook({ ...context, followUp: true }, async internal => {
    turn(internal!.automationRunId, 'follow-up');
    return { taskId: sameTask, completion: Promise.resolve<TaskResult>({ status: 'interrupted' }) };
  });
  state.files.delete('token-usage');
  const rows = history();
  expect(rows).toHaveLength(2);
  expect(rows.find(r => r.status === 'success')).toMatchObject({
    taskId: sameTask, totalTokens: 100, estimatedTokens: false, finishedAt: expect.any(String),
  });
  expect(rows.find(r => r.status === 'interrupted')).toMatchObject({
    name: 'Webhook follow-up', taskId: sameTask, totalTokens: 500, estimatedTokens: true,
  });
  expect(rows[0].id).not.toBe(rows[1].id);
  expect(JSON.stringify(rows)).not.toContain('secret-session');
});

it('keeps schedule deletion semantics and metadata, using actual run agent before schedule and default', () => {
  const base = { status: 'success', trigger: 'cron' } as const;
  const schedules: ScheduledTask[] = [{
    id: 's1', createdAt: '', updatedAt: '', name: 'Daily', prompt: 'private instructions',
    cron: '0 9 * * *', enabled: false, runs: [
      { ...base, id: 'r1', startedAt: '2021-01-01' },
      { ...base, id: 'r2', startedAt: '2022-01-01', trigger: 'manual', agentId: 'other', totalTokens: 0 },
    ],
  }];
  const rows = listAutomationRuns(schedules, 'desk');
  expect(rows.map(r => [r.id, r.agentId, r.totalTokens])).toEqual([['r2', 'other', 0], ['r1', 'desk', undefined]]);
  expect(rows[0]).toMatchObject({ name: 'Daily', scheduleId: 's1', trigger: 'manual' });
  expect(JSON.stringify(rows)).not.toContain('private instructions');
  expect(history()).toEqual([]);
});

it('records startup and completion failures without copying raw errors into stored rows', async () => {
  await expect(dispatchWebhook(context, async () => { throw Error('secret-1'); })).rejects.toThrow('secret-1');
  await dispatchWebhook(context, async () => ({
    taskId: 'one', completion: Promise.resolve<TaskResult>({ status: 'error', error: 'secret-2' }),
  }));
  const { completion } = await dispatchWebhook(context, async () => ({
    taskId: 'two', completion: Promise.reject(Error('secret-3')),
  }));
  await expect(completion).rejects.toThrow('secret-3');
  const rows = history();
  expect(rows).toHaveLength(3);
  expect(rows.every(row => row.status === 'error' && row.error && row.finishedAt)).toBe(true);
  expect(JSON.stringify(state.files.get('automation-webhooks'))).not.toContain('secret');
});

it.each([{ privateChat: true }, { webChat: true }, { channel: 'telegram' }])(
  'does not track private, browser or connector traffic %j', async changes => {
    const result = await dispatchWebhook({ ...context, ...changes }, async internal => {
      expect(internal).toBeUndefined();
      return { taskId: sameTask, completion: Promise.resolve<TaskResult>({ status: 'success' }) };
    });
    await result.completion;
    expect(history()).toEqual([]);
  }
);

it('caps webhook records and marks unfinished work interrupted once after a restart', async () => {
  const old: AutomationRun = {
    id: 'previous', startedAt: '2000-01-01', status: 'success', name: 'Old', trigger: 'webhook',
  };
  state.files.set('automation-webhooks', { runs: Array.from({ length: 500 }, (_, i) => ({ ...old, id: String(i) })) });
  await dispatchWebhook(context, async internal => {
    turn(internal!.automationRunId, 'abandoned');
    return { taskId: sameTask, completion: new Promise<TaskResult>(() => {}) };
  });
  expect(history()).toHaveLength(500);
  expect(history().some(row => row.id === '499')).toBe(false);
  expect(history()[0].status).toBe('running');
  vi.resetModules();
  const restarted = await import('@main/services/automation-history');
  expect(restarted.listAutomationRuns([], 'desk')[0]).toMatchObject({ status: 'interrupted', totalTokens: 500 });
  expect(restarted.listAutomationRuns([], 'desk')[0].finishedAt).toBeUndefined();
});

it('does not retry or fail the dispatch when the history file is locked', async () => {
  state.fail = true;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const start = vi.fn(async () => ({ taskId: sameTask, completion: Promise.resolve<TaskResult>({ status: 'success' }) }));
  try {
    const result = await dispatchWebhook(context, start);
    await expect(result.completion).resolves.toEqual({ status: 'success' });
    expect(start).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
  } finally { warn.mockRestore(); }
});

it('keeps the newest runs if a webhook outlives the history window', async () => {
  let release!: (result: TaskResult) => void;
  const completion = new Promise<TaskResult>(resolve => { release = resolve; });
  await dispatchWebhook(context, async () => ({ taskId: 'old', completion }));
  const newer = { ...history()[0], startedAt: '2100-01-01', status: 'success' };
  state.files.set('automation-webhooks', { runs: Array.from({ length: 500 }, (_, i) => ({ ...newer, id: String(i) })) });
  release({ status: 'success' });
  await completion;
  expect(history()).toHaveLength(500);
  expect(history().some(row => row.taskId === 'old')).toBe(false);
  expect(history().some(row => row.id === '499')).toBe(true);
});
