import { expect, it, vi } from 'vitest';
import { dispatchBuildTask } from '@/lib/dispatch-build-task';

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
