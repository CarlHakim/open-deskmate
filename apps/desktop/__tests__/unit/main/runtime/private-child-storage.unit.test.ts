import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Task } from '@accomplish/shared';
import { persistStartedTask } from '@main/runtime/task-execution-post-start';
import { privateSessionLog, closePrivateSessions, cleanAbandonedPrivateSessions } from '@main/runtime/private-session';
import { schedulePostTaskLearning } from '@main/runtime/post-task-learning';
import { getTask, flushPendingTasks, deleteTask, saveTask } from '@main/store/taskHistory';
import { saveWorkspaceCheckpoint, sharedWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';
import { getGatewaySessionByTaskId } from '@main/store/gatewaySessions';
import { getSubagentRun, patchSubagentRun } from '@main/store/subagentRegistry';
import { spawnSubagent } from '@main/services/subagents/subagent-spawn';

const state = vi.hoisted(() => ({ profile: '', start: vi.fn(), learn: vi.fn(), skill: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => state.profile } }));
// Exercise the real history, gateway and registry serializers with durable,
// inspectable writes, without loading Electron or the developer's profile.
vi.mock('electron-store', () => ({
  default: class {
    constructor(private options: { name: string; defaults: Record<string, unknown> }) {}
    get file() { return path.join(state.profile, this.options.name + '.json'); }
    read() { return fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : this.options.defaults; }
    get(key: string) { return this.read()[key]; }
    set(key: string, value: unknown) { fs.writeFileSync(this.file, JSON.stringify({ ...this.read(), [key]: value })); }
  },
}));
vi.mock('@main/store/agents', () => {
  const agent = { id: 'desk', name: 'Desk', subagentsEnabled: true, subagentMaxDepth: 3, subagentInheritPrivacyMode: false };
  return { getAgent: () => agent, listAgents: () => [agent], getDefaultAgentId: () => agent.id };
});
vi.mock('@main/store/appSettings', () => ({ getOllamaConfig: () => undefined }));
vi.mock('@main/store/taskModelOverrides', () => ({ setTaskModelOverride: vi.fn() }));
vi.mock('@main/store/tokenUsage', () => ({ getTaskCost: () => 0 }));
vi.mock('@main/runtime/agent-engine', () => ({ startAgentEngineTask: state.start }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForAgent: () => null }));
vi.mock('@main/services/toolsets', () => ({
  resolveRuntimeToolsetIds: () => [], mergeToolsetIds: () => [],
  resolveToolDiscoveryRuntimeMetadata: () => ({ enabledToolsetIds: [], availableToolsetIds: [] }),
}));
vi.mock('@main/services/subagents/subagent-build-handoff', () => ({
  captureSubagentBuildHandoffBaseline: vi.fn().mockResolvedValue({ workspaceAgentId: 'desk', workspaceRelativePath: 'project', baselineId: 'handoff-only' }),
}));
vi.mock('@main/services/subagents/subagent-worktree', () => ({}));
vi.mock('@main/services/subagents/subagent-supervisor', () => ({ appendSubagentProgressEvent: vi.fn() }));
vi.mock('@main/services/memory', () => ({ runAutomaticMemoryLearning: state.learn }));
vi.mock('@main/services/skill-workflow-generator', () => ({ runPostTaskSkillAutomation: state.skill }));
vi.mock('@main/services/skill-curator', () => ({ runUserSkillCurator: vi.fn() }));
vi.mock('@main/runtime/task-runtime-messaging', () => ({ emitTaskActivityEvent: vi.fn() }));

beforeEach(() => {
  state.profile = fs.mkdtempSync(path.join(os.tmpdir(), 'private-children-'));
  state.start.mockReset().mockImplementation(async () => ({ task: { status: 'queued' }, completion: new Promise(() => {}) }));
});

it('keeps the original checkpoint for children and grandchildren in the same workspace', async () => {
  const baselineId = randomUUID();
  const workingDirectory = path.join(state.profile, 'project');
  fs.mkdirSync(workingDirectory);
  const createdAt = new Date().toISOString();
  await saveWorkspaceCheckpoint({ id: baselineId, scopeId: 'build-1', workspaceRoot: workingDirectory, workspaceRelativePath: 'project',
    agentId: 'desk', createdAt, files: new Map(), totalBytes: 0 });
  saveTask({ id: 'build-parent', prompt: 'Build', agentId: 'desk', createdAt, status: 'running', messages: [],
    buildMode: true, buildBudgetScopeId: 'build-1', buildBaselineId: baselineId, buildWorkspaceRelativePath: 'project', workingDirectory });
  state.start.mockImplementation(async (config) => {
    const task = { ...config, id: config.taskId, status: 'queued', messages: [], createdAt };
    saveTask(task);
    return { task, completion: new Promise(() => {}) };
  });
  const child = await spawnSubagent({ task: 'Child edit', targetAgentId: 'desk' }, { parentTaskId: 'build-parent', parentAgentId: 'desk' });
  expect(child.status).toBe('accepted');
  const grandchild = await spawnSubagent({ task: 'Nested edit', targetAgentId: 'desk' }, { parentTaskId: child.childTaskId!, parentAgentId: 'desk' });
  expect(grandchild.status).toBe('accepted');
  expect(state.start.mock.calls.map(call => call[0].buildBudgetScopeId)).toEqual(['build-1', 'build-1']);
  expect(state.start.mock.calls.map(call => call[0].buildBaselineId)).toEqual([baselineId, baselineId]);
  expect(sharedWorkspaceCheckpoint(baselineId, 'build-1', path.join(state.profile, 'another-worktree'))).toBeUndefined();
  expect(sharedWorkspaceCheckpoint(baselineId, 'other-task', workingDirectory)).toBeUndefined();
});
afterEach(() => {
  deleteTask('private-parent');
  closePrivateSessions();
  flushPendingTasks();
  fs.rmSync(state.profile, { recursive: true, force: true });
});

it('cleans abandoned private sessions on startup and preserves active sessions', () => {
  const activeFile = privateSessionLog('active-private-task');
  fs.writeFileSync(activeFile, 'current conversation');
  const root = path.dirname(path.dirname(activeFile));
  const abandoned = fs.mkdtempSync(path.join(root, 'session-'));
  fs.writeFileSync(path.join(abandoned, 'opencode.db'), 'abandoned conversation');
  cleanAbandonedPrivateSessions();
  expect(fs.existsSync(abandoned)).toBe(false);
  expect(fs.readFileSync(activeFile, 'utf8')).toBe('current conversation');
});

it('does not send separate memory or skill learning requests when a Build task finishes', () => {
  const task: Task = { id: 'budgeted-build', prompt: 'Build a calculator', buildMode: true,
    buildBudgetScopeId: 'build-task', status: 'completed', createdAt: new Date().toISOString(), messages: [] };
  saveTask(task);
  schedulePostTaskLearning({ taskId: task.id, status: 'success' });
  expect(state.learn).not.toHaveBeenCalled();
  expect(state.skill).not.toHaveBeenCalled();
});

it('keeps a delegated Incognito turn out of regular titles, learning, history, registry and gateway files', async () => {
  const marker = 'private-phrase-that-must-not-enter-history';
  const regular = 'regular-control-phrase-for-history';
  const title = vi.fn().mockResolvedValue('Regular title');
  function persist(id: string, prompt: string, privacyMode: Task['privacyMode']) {
    const task: Task = { id, prompt, agentId: 'desk', privacyMode, status: 'completed', messages: [], createdAt: new Date().toISOString() };
    persistStartedTask({ task, taskId: id, createTaskHistoryEntry: true, promptForSummary: prompt,
      notifyTaskCreated: vi.fn(), notifyTaskSummary: vi.fn(), generateSummary: title });
  }
  persist('normal-parent', regular, 'normal');
  persist('private-parent', marker, 'incognito');
  const transcript = privateSessionLog('private-parent');
  fs.writeFileSync(transcript, marker);
  expect(privateSessionLog('private-parent')).toBe(transcript);
  expect(getTask('private-parent')?.prompt).toBe(marker);
  schedulePostTaskLearning({ taskId: 'private-parent', status: 'success' });
  expect(state.learn).not.toHaveBeenCalled();
  expect(state.skill).not.toHaveBeenCalled();
  expect(title.mock.calls.map(args => args[0])).toEqual([regular]);

  const normalChild = await spawnSubagent({ task: regular, targetAgentId: 'desk' }, { parentTaskId: 'normal-parent', parentAgentId: 'desk' });
  const privateChild = await spawnSubagent({ task: marker, targetAgentId: 'desk' }, { parentTaskId: 'private-parent', parentAgentId: 'desk' });
  expect(privateChild.status).toBe('accepted');
  expect(state.start.mock.calls.map(call => call[0].privacyMode)).toEqual(['normal', 'incognito']);
  expect(getGatewaySessionByTaskId(normalChild.childTaskId!)?.lastPrompt).toBe(regular);
  expect(getGatewaySessionByTaskId(privateChild.childTaskId!)).toBeUndefined();
  patchSubagentRun(privateChild.runId!, { finalReport: marker });
  expect(getSubagentRun(privateChild.runId!)?.finalReport).toBe(marker);
  flushPendingTasks();
  closePrivateSessions();
  expect(fs.existsSync(transcript)).toBe(false);
  for (const name of ['gateway-sessions', 'subagent-registry', 'task-history']) {
    const persisted = fs.readFileSync(path.join(state.profile, name + '.json'), 'utf8');
    expect(persisted).toContain(regular);
    expect(persisted).not.toContain(marker);
  }
});
