import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SubagentRunRecord } from '@accomplish/shared';

const state = vi.hoisted(() => ({ dir: '', parent: 'running', start: vi.fn(), resume: vi.fn(), busy: new Set<string>() }));
vi.mock('electron-store', async original => {
  const { default: Store } = await original<typeof import('electron-store')>();
  return { default: class extends Store { constructor(options: object) { super({ ...options, cwd: state.dir, projectName: 'fixture' }); } } };
});
vi.mock('electron', () => ({ app: { getPath: () => state.dir }, BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('@main/store/taskHistory', () => ({ getTask: (id: string) => id === 'parent'
  ? { id, agentId: 'owner', status: state.parent, workingDirectory: state.dir, messages: [], activity: [] } : undefined }));
vi.mock('@main/store/agents', () => {
  const agents = ['owner', 'specialist'].map(id => ({ id, name: id, subagentsEnabled: true, subagentMaxChildren: 3 }));
  return { listAgents: () => agents, getAgent: (id: string) => agents.find(agent => agent.id === id) };
});
vi.mock('@main/runtime/agent-engine', () => ({ hasActiveAgentEngineTask: (id:string) => id === 'parent' || state.busy.has(id), isAgentEngineTaskQueued: () => false,
  startAgentEngineTask: state.start, resumeAgentEngineTask: state.resume, stopAgentEngineTask: async () => 'none',
  resolveAgentEngineKnownSessionId: (_id:string,_agent:string,known?:string) => known }));
vi.mock('@main/store/tokenUsage', () => ({ getTaskCost: () => ({ costUsd: 0 }) }));
vi.mock('@main/store/appSettings', () => ({ getOllamaConfig: () => null }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForAgent: () => null }));
vi.mock('@main/runtime/task-runtime-messaging', () => ({ emitTaskActivityEvent: () => {} }));
vi.mock('@main/services/toolsets', () => ({ resolveRuntimeToolsetIds: () => [], mergeToolsetIds: () => [],
  resolveToolDiscoveryRuntimeMetadata: () => ({ mode: 'direct', enabledToolsetIds: [], availableToolsetIds: [] }) }));
vi.mock('@main/services/harness-lab/recorded-builds', () => ({ recordedBuilds: () => [] }));

beforeEach(() => {
  state.dir = mkdtempSync(path.join(tmpdir(), 'dependency-dispatch-'));
  state.parent = 'running';
  state.start.mockReset().mockResolvedValue({ task: { status: 'running' }, completion: new Promise(() => {}) });
  state.resume.mockReset().mockResolvedValue({ task: { status: 'running' }, completion: new Promise(() => {}) });
  state.busy.clear();
  vi.useFakeTimers();
});

async function persistentSessions() {
  vi.resetModules();
  const registry = await import('@main/store/subagentRegistry');
  const { spawnSubagent } = await import('@main/services/subagents/subagent-spawn');
  const now = new Date().toISOString();
  for (const label of ['alpha','beta']) {
    registry.registerSubagentRun({ runId: label, parentTaskId:'parent', parentAgentId:'owner', childAgentId:'specialist',
      childTaskId: label + '-task', childSessionKey:label, sessionId:label + '-session', task:'Previous work', label,
      persistentKey:'parent::specialist::' + label, depth:1, mode:'session', status:'done', lifecycle:'finished',
      resultStatus:'success', createdAt:now, updatedAt:now, completedAt:now });
  }
  const reuse = (label:string) => spawnSubagent({ targetAgentId:'specialist', label, mode:'session', task:'Update the shared file',
    ownedPaths:['src/shared.ts'] }, {parentTaskId:'parent', parentAgentId:'owner'});
  return { registry, reuse };
}

it('allows exactly one persistent assignee to acquire the same file when two reuse requests overlap', async () => {
  const { registry, reuse } = await persistentSessions();
  const outcomes = await Promise.all([reuse('alpha'), reuse('beta')]);
  expect(outcomes.map(result => result.status).sort()).toEqual(['accepted','forbidden']);
  expect(outcomes.find(result => result.status === 'forbidden')?.error).toContain('Overlapping file assignments');
  expect(state.resume).toHaveBeenCalledTimes(1);
  expect(registry.listSubagentRuns('parent').filter(run => run.status === 'running')).toHaveLength(1);
  expect(registry.listSubagentRuns('parent').filter(run => run.status === 'done')).toHaveLength(1);
  expect(state.start).not.toHaveBeenCalled();
});

it('persists a failed redispatch, releases its file ownership, and leaves the original session available', async () => {
  const { registry, reuse } = await persistentSessions();
  state.resume.mockRejectedValueOnce(new Error('Workspace unavailable'));
  expect(await reuse('alpha')).toMatchObject({status:'error',runId:'alpha',childTaskId:'alpha-task',error:'Workspace unavailable'});
  expect(registry.countActiveSubagentRuns('parent')).toBe(0);
  vi.resetModules();
  const restored = await import('@main/store/subagentRegistry');
  expect(restored.getSubagentRun('alpha')).toMatchObject({status:'error',lifecycle:'finished',resultStatus:'error',
    resultDelivery:{state:'ready'}, error:'Workspace unavailable',sessionId:'alpha-session'});
  expect(await reuse('beta')).toMatchObject({status:'accepted',runId:'beta'});
});

it('preserves an existing live session when its persisted status is stale', async () => {
  const { registry, reuse } = await persistentSessions();
  state.busy.add('alpha-task');
  const before = registry.getSubagentRun('alpha');
  expect((await reuse('alpha')).status).toBe('forbidden');
  expect(state.resume).not.toHaveBeenCalled();
  expect(registry.getSubagentRun('alpha')).toEqual(before);
});
afterEach(() => { vi.useRealTimers(); rmSync(state.dir, { recursive: true, force: true }); });

it.each(['release', 'missing output', 'parent cancelled', 'child cancelled'])('restores a waiting assignment after restart and handles %s', async decision => {
  vi.resetModules();
  const registry = await import('@main/store/subagentRegistry');
  const { spawnSubagent } = await import('@main/services/subagents/subagent-spawn');
  const now = new Date().toISOString();
  registry.registerSubagentRun({ runId: 'source', parentTaskId: 'parent', parentAgentId: 'owner', childAgentId: 'specialist',
    childTaskId: 'source-task', status: 'running', lifecycle: 'working', createdAt: now, updatedAt: now, task: 'Source',
    expectedOutputs: [{ id: 'output', kind: 'text', label: 'Conclusion', required: true }] } as SubagentRunRecord);
  const child = await spawnSubagent({ targetAgentId: 'specialist', task: 'Summarize the source', dependsOnRunIds: ['source'] },
    {parentTaskId: 'parent', parentAgentId: 'owner'});
  expect(child.status).toBe('accepted');
  const id = child.runId!;
  expect(registry.getSubagentRun(id)?.pendingAssignment).toBeDefined();
  let stop = (await import('@main/services/subagents/subagent-runtime')).startSubagentRuntime();
  try {
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.start).not.toHaveBeenCalled();
    stop();
    vi.resetModules();
    const restored = await import('@main/store/subagentRegistry');
    expect(restored.getSubagentRun(id)?.dependsOnRunIds).toEqual(['source']);
    if (decision === 'parent cancelled') state.parent = 'cancelled';
    if (decision === 'child cancelled') {
      await (await import('@main/services/subagents/subagent-control')).closeSubagentSession(id);
    }
    restored.patchSubagentRun('source', { status: 'done', lifecycle: 'finished', resultStatus: 'success',
      completedAt: now, resultBundle: { evidenceVersion: 1, items: [{ id: 'output', kind: 'text', label: 'Conclusion' }],
        generatedAt: now, missingExpectedOutputIds: decision === 'missing output' ? ['output'] : [] } });
    stop = (await import('@main/services/subagents/subagent-runtime')).startSubagentRuntime();
    await vi.advanceTimersByTimeAsync(15000);
    if (decision === 'release') {
      expect(state.start).toHaveBeenCalledTimes(1);
      expect(restored.getSubagentRun(id)).toMatchObject({ status: 'running', dependsOnRunIds: ['source'] });
      expect(restored.getSubagentRun(id)?.pendingAssignment).toBeUndefined();
    } else {
      expect(state.start).not.toHaveBeenCalled();
      expect(restored.getSubagentRun(id)?.resultStatus).toBe(decision === 'child cancelled' ? 'interrupted' : 'error');
    }
  } finally { stop(); }
});
