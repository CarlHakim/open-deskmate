import { beforeEach, expect, it, vi } from 'vitest';
import type { SubagentRunRecord } from '@accomplish/shared';
const state = vi.hoisted(() => ({ steer: vi.fn(), resume: vi.fn(), active: false, session: '', runs: {} as Record<string, SubagentRunRecord>, spawn: vi.fn(), prompt: vi.fn() }));
vi.mock('@main/store/taskHistory', () => ({ getTask: () => undefined, updateTaskStatus: vi.fn() }));
vi.mock('@main/store/subagentRegistry', () => ({
  getSubagentRun: (id: string) => state.runs[id], listSubagentRuns: () => Object.values(state.runs),
  countActiveSubagentRuns: () => 0,
  patchSubagentRun: (id: string, patch: Partial<SubagentRunRecord>) => Object.assign(state.runs[id], patch),
}));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySessionByTaskId: () => undefined, deleteGatewaySession: vi.fn() }));
vi.mock('@main/store/taskModelOverrides', () => ({ setTaskModelOverride: vi.fn() }));
vi.mock('@main/store/agents', () => ({ getAgent: vi.fn() }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForTask: vi.fn() }));
vi.mock('@main/services/build-mode/steering', () => ({ steeringDirectory: () => 'child', queueBuildCorrection: state.steer }));
vi.mock('@main/runtime/agent-engine', () => ({ getAgentEngineTaskConfig: () => ({ buildMode: true }), hasActiveAgentEngineTask: () => state.active, isAgentEngineTaskQueued: () => false, stopAgentEngineTask: vi.fn().mockResolvedValue('none'), resumeAgentEngineTask: state.resume, resolveAgentEngineKnownSessionId: () => state.session }));
vi.mock('@main/runtime/task-runtime-messaging', () => ({ emitTaskActivityEvent: vi.fn() }));
vi.mock('@main/services/subagents/subagent-spawn', () => ({ spawnSubagent: state.spawn, attachTrackedSubagentCompletion: vi.fn() }));
vi.mock('@main/services/subagents/subagent-supervisor', () => ({
  syncSubagentRunSupervisor: (id: string) => state.runs[id], buildReplacementPrompt: state.prompt,
  appendSubagentProgressEvent: vi.fn(), diagnoseSubagentRun: vi.fn(),
  recordSubagentRecoveryStarted: () => ({ recoveryId: 'recovery' }), recordSubagentRecoveryFinished: vi.fn(),
}));
vi.mock('@main/services/subagents/subagent-build-handoff', () => ({ generateSubagentBuildHandoffBundle: vi.fn().mockResolvedValue(undefined), formatBuildHandoffForPrompt: vi.fn() }));
vi.mock('@main/services/subagents/subagent-shared-context', () => ({ buildSubagentSharedContext: () => ({}), formatInheritedToolContextForPrompt: vi.fn(), formatSubagentSharedContextForPrompt: vi.fn() }));
import { buildRoutingReason, parentRecovery, parentWork } from '@main/services/subagents/build-delegation';
import { waitForSubagentRun, recoverSubagentRun, replaceSubagentRun } from '@main/services/subagents/subagent-control';
beforeEach(() => {
  state.runs = { old: { runId: 'old', childTaskId: 'task', childAgentId: 'helper', parentTaskId: 'parent', status: 'running', task: 'Original work' } as SubagentRunRecord };
  state.active = false; state.resume.mockReset(); state.session = ''; state.steer.mockReset();
  state.prompt.mockReset().mockReturnValue('Mandatory handoff plus custom instruction');
  state.spawn.mockReset().mockImplementation(async () => {
    state.runs.new = { ...state.runs.old, runId: 'new', childTaskId: 'new-task', replacesRunId: 'old' };
    return { status: 'accepted', runId: 'new', childTaskId: 'new-task' };
  });
});
it('dispatches the generated handoff with custom instructions and reserves assignment space', async () => {
  state.runs.old.ownedPaths = ['src'];
  state.runs.old.assignment = { shape: 'dependent', specialistRole: 'editor', requiredToolsets: ['coding'], attachments: ['source.txt'], contextRunIds: ['report'] };
  state.runs.old.dependsOnRunIds = ['producer'];
  await replaceSubagentRun({ runId: 'old', instruction: 'Inspect README' });
  expect(state.prompt.mock.calls[0][2]).toBe('Inspect README');
  expect(state.prompt.mock.calls[0][3]).toBeLessThan(8000);
  expect(state.spawn.mock.calls[0][0].task).toBe('Mandatory handoff plus custom instruction');
  expect(state.spawn.mock.calls[0][0]).toMatchObject({ assignment: state.runs.old.assignment, dependsOnRunIds: ['producer'] });
});
it('returns the same replacement for concurrent calls and later retries on the original', async () => {
  const results = await Promise.all([replaceSubagentRun({ runId: 'old' }), replaceSubagentRun({ runId: 'old' })]);
  expect(results.map(result => result.replacement.runId)).toEqual(['new', 'new']);
  expect((await replaceSubagentRun({ runId: 'old' })).replacement.runId).toBe('new');
  expect(state.spawn).toHaveBeenCalledOnce();
});
it('preserves a failed dispatch run ID through recover action=replace', async () => {
  state.spawn.mockResolvedValue({ status: 'error', runId: 'failed-child', childTaskId: 'failed-task', error: 'Dispatch failed' });
  const result = await recoverSubagentRun({ runId: 'old', action: 'replace' });
  expect(result).toMatchObject({ ok: false, replacementRunId: 'failed-child', error: 'Dispatch failed', replacement: { childTaskId: 'failed-task' } });
});
it('does not spawn a tracked child when the handoff cannot fit', async () => {
  state.prompt.mockImplementation(() => { throw new Error('File assignments leave too little room'); });
  await expect(replaceSubagentRun({ runId: 'old' })).rejects.toThrow('too little room');
  expect(state.spawn).not.toHaveBeenCalled();
});

it('bounds a requested twenty minute wait and leaves the child running', async () => {
  vi.useFakeTimers();
  try {
    const result = waitForSubagentRun({ runId: 'old', timeoutMs: 1200000 });
    await vi.advanceTimersByTimeAsync(60000);
    expect(await result).toMatchObject({ completed: false, waitedMs: 60000 });
    expect(state.runs.old.status).toBe('running');
  } finally { vi.useRealTimers(); }
});

it('keeps broad builds with the parent and accepts bounded assignments', () => {
  expect(buildRoutingReason({ task: 'Workspace: Demo. You are taking over Demo' }, ['src'], [])).toBe(parentWork);
  expect(buildRoutingReason({ task: 'Implement the entire app' }, ['src'], [])).toBe(parentWork);
  expect(buildRoutingReason({ task: 'Fix button' }, ['button.ts'], [])).toBeUndefined();
  expect(buildRoutingReason({ task: 'Review the project' }, [], [])).toBeUndefined();
  Object.assign(state.runs.old, { status: 'error', ownedPaths: ['button.ts'] });
  expect(buildRoutingReason({ task: 'Fix button again' }, ['button.ts'], [state.runs.old])).toBe(parentRecovery);
});

it('returns missing-session evidence instead of spawning another worker', async () => {
  Object.assign(state.runs.old, { status: 'error', inheritedContext: { buildMode: true }, error: 'Check failed' });
  const result = await recoverSubagentRun({ runId: 'old', action: 'retry' });
  expect(result.nextAction).toBe(parentRecovery);
  expect(result.handover?.reason).toBe('Check failed');
  expect(state.spawn).not.toHaveBeenCalled();
});

it('redirects a live writer without restarting its session', async () => {
  state.runs.old.inheritedContext = { buildMode: true };
  state.active = true;
  await recoverSubagentRun({ runId: 'old', action: 'retry', instruction: 'Check the relative path' });
  expect(state.steer).toHaveBeenCalledWith('child', expect.stringContaining('Check the relative path'));
  expect(state.resume).not.toHaveBeenCalled();
  expect(state.spawn).not.toHaveBeenCalled();
});

it('reapplies the current parent model when recovering a child previously using Pro', async () => {
  const { getAgent } = await import('@main/store/agents');
  const { resolveSelectedModelForTask } = await import('@main/services/agent-context');
  const { setTaskModelOverride } = await import('@main/store/taskModelOverrides');
  const pro = { provider: 'deepseek', model: 'deepseek/deepseek-v4-pro' };
  const flash = { provider: 'deepseek', model: 'deepseek/deepseek-flash' };
  vi.mocked(getAgent).mockReturnValueOnce({ id: 'manager', name: 'Manager', createdAt: '', updatedAt: '', subagentUseParentModel: true });
  vi.mocked(resolveSelectedModelForTask).mockReturnValueOnce(flash);
  Object.assign(state.runs.old, { parentAgentId: 'manager', model: pro, status: 'error' });
  state.session = 'saved';
  state.resume.mockResolvedValueOnce({ task: { status: 'running' }, completion: new Promise(() => {}) });
  await recoverSubagentRun({ runId: 'old', action: 'retry', model: pro });
  expect(resolveSelectedModelForTask).toHaveBeenCalledWith('parent', 'manager');
  expect(setTaskModelOverride).toHaveBeenCalledWith('task', flash);
  expect(state.runs.old.model).toEqual(flash);
});

it('does not leave a phantom running child after a rejected resume', async () => {
  Object.assign(state.runs.old, { inheritedContext: { buildMode: true }, status: 'error' });
  state.session = 'saved';
  state.resume.mockRejectedValueOnce(new Error('session lost'));
  await expect(recoverSubagentRun({ runId: 'old', action: 'retry' })).rejects.toThrow('session lost');
  expect(state.runs.old).toMatchObject({ status: 'error', lifecycle: 'finished', resultDelivery: { state: 'ready' } });
});
