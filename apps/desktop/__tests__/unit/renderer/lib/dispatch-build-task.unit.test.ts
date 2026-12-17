import { expect, it, vi } from 'vitest';
import { awaitBuildResponse, dispatchBuildTask } from '@/lib/dispatch-build-task';

it('releases a stalled Build status read or Stop after eight seconds and accepts a fresh result', async () => {
  vi.useFakeTimers();
  try {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const first = expect(awaitBuildResponse(pending, 'Unconfirmed')).rejects.toThrow('Unconfirmed');
    await vi.advanceTimersByTimeAsync(8000);
    await first;
    const next = awaitBuildResponse(Promise.resolve('completed'), 'Unconfirmed');
    finish('running');
    await expect(next).resolves.toBe('completed');
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('uses the new request outputs on a follow-up and the original outputs on a repair', async () => {
  const api = { startTask: vi.fn().mockResolvedValue({}), resumeSession: vi.fn().mockResolvedValue({}) };
  const buildDeliverables = [{ path: 'summary.json', operation: 'create' as const }];
  const run = { scopeId: 'session', agentId: 'agent', prompt: 'Create summary.json', workingDirectory: '/work',
    workspaceRelativePath: '.', usageProjectId: null, baselineId: 'checkpoint', buildDeliverables };
  await dispatchBuildTask(api, run);
  expect(api.startTask).toHaveBeenLastCalledWith(expect.objectContaining({ buildDeliverables }));
  await dispatchBuildTask(api, { ...run, buildDeliverables: [], resume: { sessionId: 'model', taskId: 'task' } });
  expect(api.resumeSession.mock.lastCall?.at(-1)).not.toHaveProperty('buildDeliverables');
  expect(api.resumeSession.mock.lastCall?.at(-1)).toMatchObject({ newBuildRequest: true });
  await dispatchBuildTask(api, { ...run, buildDeliverables: [], budgetPausedTask: { id: 'task', sessionId: 'model', prompt: run.prompt, buildDeliverables } });
  expect(api.resumeSession.mock.lastCall?.at(-1)).toMatchObject({ newBuildRequest: false, buildDeliverables, buildBaselineId: 'checkpoint' });
});

it('keeps new runs, resumed turns and automatic repair on the same history allowance', async () => {
  const startTask = vi.fn().mockResolvedValue({ id: 'initial' });
  const resumeSession = vi.fn().mockResolvedValue({ id: 'resumed' });
  const api = { startTask, resumeSession };
  const task = { scopeId: 'history-id', agentId: 'peter', workingDirectory: '/projects/calculator',
    workspaceRelativePath: 'calculator', usageProjectId: null };
  await dispatchBuildTask(api, { ...task, prompt: 'Build calculator', baselineId: 'first' });
  await dispatchBuildTask(api, { ...task, prompt: 'Fix runtime error', baselineId: 'repair' });
  await dispatchBuildTask(api, { ...task, prompt: 'Continue', baselineId: 'next', resume: { sessionId: 'model-session', taskId: 'resumed' } });
  expect(startTask.mock.calls.map(([run]) => [run.buildBudgetScopeId, run.buildBaselineId])).toEqual([
    ['history-id', 'first'], ['history-id', 'repair'],
  ]);
  expect(resumeSession).toHaveBeenCalledWith('model-session', 'Continue', 'resumed', undefined, undefined, null,
    expect.objectContaining({ buildBudgetScopeId: 'history-id', buildBaselineId: 'next' }));
});

it('replays the complete paused request with its attachments if the CLI has no conversation yet', async () => {
  const api = { startTask: vi.fn().mockResolvedValue({}), resumeSession: vi.fn().mockResolvedValue({}) };
  const paused = { id: 'blocked-run', prompt: 'Build Mode goal:\nFix both reports and cover edge cases.\nWorkspace: calculator',
    attachedFiles: ['source-report.csv'] };
  const run = { scopeId: 'original-allowance', baselineId: 'original-checkpoint', agentId: 'peter',
    workspaceRelativePath: 'calculator', workingDirectory: '/work/calculator', usageProjectId: null,
    prompt: 'Continue the current Build task from the last completed step.', attachedFiles: ['unrelated-next-draft.txt'],
    resume: { taskId: 'old-task', sessionId: 'old-session' } };
  await dispatchBuildTask(api, { ...run, budgetPausedTask: paused });
  expect(api.startTask).toHaveBeenCalledWith(expect.objectContaining({ prompt: paused.prompt, attachedFiles: paused.attachedFiles,
    buildBudgetScopeId: run.scopeId, buildBaselineId: run.baselineId }));
  expect(api.resumeSession).not.toHaveBeenCalled();
  await dispatchBuildTask(api, { ...run, budgetPausedTask: { ...paused, sessionId: 'paused-session' } });
  expect(api.resumeSession).toHaveBeenCalledWith('paused-session', run.prompt, paused.id, undefined, undefined, null,
    expect.objectContaining({ buildBudgetScopeId: run.scopeId, buildBaselineId: run.baselineId }));
});
