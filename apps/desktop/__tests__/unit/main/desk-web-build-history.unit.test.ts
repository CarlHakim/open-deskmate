import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TaskMessage } from '@accomplish/shared';
import { content } from '@main/services/desk-web/content';
import { availableProjects, contextFor } from '@main/services/desk-web/workspaces';
import { tasks } from '@main/services/desk-web/tasks';
import { setWebTaskWindow } from '@main/services/desk-web/tasks-window';
import {
  archiveBuildTaskSession,
  createBuildTaskSession,
  deleteBuildTaskSession,
  getBuildTaskSession,
  renameBuildTaskSession,
  setPinnedBuildTaskSession,
  updateBuildTaskSession,
} from '@main/store/buildTaskHistory';
import {
  clearTaskHistoryStore,
  getTask,
  getTaskList,
  saveTask,
  setMaxHistoryItems,
  updateBuildTaskScope,
} from '@main/store/taskHistory';

const state = vi.hoisted(() => ({ root: '', active: true, resume: vi.fn(), stores: [] as { clear(): void }[] }));
vi.mock('electron', () => ({ app: {} }));
// Use real history stores and the real project/device visibility rules. Never
// read a user profile, launch a model or access a real workspace.
vi.mock('electron-store', () => ({
  default: class {
    store: Record<string, unknown> = {};
    constructor(private options: { defaults?: object }) {
      this.clear();
      state.stores.push(this);
    }
    get(key: string) {
      return structuredClone(this.store[key]);
    }
    set(key: string, value: unknown) {
      this.store[key] = structuredClone(value);
    }
    clear() {
      this.store = structuredClone(this.options?.defaults ?? {});
    }
  },
}));
vi.mock('@main/store/agents', () => ({
  listAgents: () => [
    { id: 'john', name: 'John' },
    { id: 'other', name: 'Other' },
  ],
  getDefaultAgentId: () => 'john',
  getAgent: (id: string) => ({ id }),
}));
vi.mock('@main/services/desk-web/registry', () => ({ registry: () => ({ active: () => state.active }) }));
vi.mock('@main/services/build-mode/file-service', () => ({ resolveAgentWorkspaceRoot: () => state.root }));
vi.mock('@main/services/build-mode/task-review', () => ({}));
vi.mock('@main/services/build-mode/task-scope', () => ({}));
vi.mock('@main/runtime/private-session', () => ({ closePrivateSessions: vi.fn() }));
vi.mock('@main/store/tokenUsage', () => ({ getRecordedTaskModel: () => undefined }));
vi.mock('@main/store/taskModelOverrides', () => ({ getTaskModelOverride: () => undefined }));
vi.mock('@main/store/appSettings', () => ({}));
vi.mock('@main/store/savedPrompts', () => ({}));
vi.mock('@main/store/schedules', () => ({}));
vi.mock('@main/store/appConnectorExtensions', () => ({}));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({}));
vi.mock('@main/store/usageProjects', () => ({}));
vi.mock('@main/services/desk-web/models', () => ({}));
vi.mock('@main/services/usage-summary', () => ({}));
vi.mock('@main/services/user-presence', () => ({}));
vi.mock('@main/services/agent-context', () => ({
  getAgentContext: (agentId: string) => ({ agentId, agent: { id: agentId } }),
  composeAgentSystemPromptAppend: () => '',
}));
vi.mock('@main/services/desk-web/tasks-build', () => ({
  prepareBuild: async (_ctx: unknown, _input: unknown, _config: unknown, previous: Task) => ({
    config: { buildBudgetScopeId: previous.buildBudgetScopeId, buildWorkspaceRelativePath: 'site' },
  }),
}));
vi.mock('@main/services/desk-web/tasks-control', () => ({
  pending: (_ctx: unknown, task: Task) => ({ revision: task.id }),
  turnRevision: (task: Task) => task.id,
  isRunning: () => false,
  taskRequestAlerts: () => [],
}));
vi.mock('@main/runtime/desktop-agent-engine', () => ({
  ensureDesktopRuntimeServices: vi.fn(),
  maybeStartDesktopMockTask: () => null,
  resumeDesktopSessionRequest: (input: { validatedExistingTaskId: string; resumeOptions: Task }) => {
    const saved = getTask(input.validatedExistingTaskId);
    state.resume(input, saved);
    updateBuildTaskScope(input.validatedExistingTaskId, input.resumeOptions.buildBudgetScopeId);
    return getTask(input.validatedExistingTaskId);
  },
}));

const now = '2026-01-02T03:04:05.000Z';
const agentId = 'john';
const prompt = 'An entire private task prompt with user details';
const messages: TaskMessage[] = Array.from({ length: 64 }, (_, i) => ({
  id: 'm-' + i,
  timestamp: now,
  type: i === 0 ? 'user' : 'assistant',
  content: 'Full transcript ' + i,
}));
function task(id = 'latest', fields: Partial<Task> = {}): Task {
  return {
    id,
    agentId,
    prompt,
    messages,
    status: 'completed',
    createdAt: now,
    buildMode: true,
    buildWorkspaceRelativePath: 'site',
    buildBudgetScopeId: 'build',
    ...fields,
  };
}
function session(project = 'site', id = 'latest') {
  return createBuildTaskSession(
    {
      title: 'Improve navigation',
      agentId,
      titleSourcePrompt: prompt,
      goalPrompt: 'Local unsent draft',
      workspaceRelativePath: project,
    },
    {
      scope: 'build',
      status: 'completed',
      messages,
      run: { id: 'run', taskId: id, startedAt: now, status: 'completed', sessionId: 'private-cli-token' },
    }
  );
}
let projectId: string;
const web = (projects = [projectId], grants = ['build', 'files', 'chat']) =>
  contextFor({ deviceId: 'phone', profile: 'Build', grants, projects, name: 'Phone', expires: 0, lastSeen: 0 });
const history = (ctx = web()) => content(ctx, 'history', { agentId }) as Promise<Task[]>;
const read = (ctx = web(), taskId = 'latest', before?: number) =>
  content(ctx, 'read', { taskId, before }) as Promise<{ task: Task; offset: number }>;

describe('Web Build history', () => {
  beforeAll(() => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-build-history-'));
    fs.mkdirSync(path.join(state.root, 'site', 'nested'), { recursive: true });
    fs.mkdirSync(path.join(state.root, 'private'));
    session('site/nested');
    projectId = availableProjects().find((p) => p.agentId === agentId && p.name === 'site')!.id;
    setWebTaskWindow(
      () => ({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn() } }) as any
    );
  });
  beforeEach(() => {
    for (const store of state.stores) store.clear();
    state.active = true;
    state.resume.mockClear();
  });
  afterEach(clearTaskHistoryStore);
  afterAll(() => {
    setWebTaskWindow(() => null);
    fs.rmSync(state.root, { recursive: true, force: true });
  });

  it('lists only the latest run with desktop metadata and loads messages one page at a time on selection', async () => {
    session('site', 'first');
    saveTask(task('first'));
    const current = updateBuildTaskSession({
      sessionId: 'build',
      activeRun: {
        id: 'latest-run',
        taskId: 'latest',
        startedAt: now,
        status: 'completed',
        sessionId: 'private-cli-token',
      },
    });
    saveTask(task('latest', { messages: [{ ...messages[63], content: 'Latest reply' }] }));
    renameBuildTaskSession({ sessionId: 'build', title: 'Improve navigation' });
    setPinnedBuildTaskSession({ sessionId: 'build', pinned: true });
    const rows = await history();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'latest',
      agentId,
      title: 'Improve navigation',
      projectId,
      pinned: true,
      archived: false,
      buildMode: true,
      prompt: '',
      messages: [],
      lastActivityAt: expect.any(String),
    });
    for (const text of [prompt, 'Local unsent draft', 'Full transcript', 'private-cli-token', state.root])
      expect(JSON.stringify(rows)).not.toContain(text);
    expect(current.runs).toHaveLength(2);
    await expect(read(web(), 'first')).rejects.toThrow('unavailable');
    const page = await read();
    expect(page.offset).toBe(4);
    expect(page.task.messages).toHaveLength(60);
    expect(page.task.messages.at(-1)?.content).toBe('Latest reply');
    expect(page.task.messages[0].content).toBe('Full transcript 4');
    expect(page.task.prompt).toBe(prompt);
    expect(JSON.stringify(page)).not.toContain('private-cli-token');
    expect((await read(web(), 'latest', page.offset)).task.messages).toHaveLength(4);
    archiveBuildTaskSession({ sessionId: 'build', archived: true });
    expect((await history())[0]).toMatchObject({ archived: true });
  });

  it('reads an explicitly retained Build after task eviction without writing until a permitted follow-up', async () => {
    session();
    setMaxHistoryItems(1);
    saveTask(task());
    saveTask(task('current', { buildMode: false, buildBudgetScopeId: undefined, summary: 'A chat' }));
    expect(getTask('latest')).toBeUndefined();
    expect((await history()).map((t) => t.id)).toEqual(['current', 'latest']);
    const page = await read();
    expect(page.task.messages).toHaveLength(60);
    expect(page.task.messages[0].content).toBe('Full transcript 4');
    const taskId = 'latest';
    const input = { taskId, projectId, prompt: 'Continue', revision: taskId };
    await tasks(web(), 'pending', { taskId });
    await expect(tasks(web([projectId], ['files']), 'continue', input)).rejects.toThrow();
    await expect(tasks(web(), 'continue', { ...input, revision: 'stale' })).rejects.toThrow('changed');
    expect(getTaskList().map((t) => t.id)).toEqual(['current']);
    expect(state.resume).not.toHaveBeenCalled();
    await expect(tasks(web(), 'continue', input)).resolves.toEqual({ taskId });
    expect(state.resume).toHaveBeenCalledWith(
      expect.objectContaining({ validatedSessionId: 'private-cli-token', validatedExistingTaskId: taskId }),
      expect.objectContaining({ id: taskId, buildBudgetScopeId: 'build', agentId, messages })
    );
    expect(getBuildTaskSession('build')?.runs).toHaveLength(2);
  });

  it('does not resurrect a removed Build session and still supports unscoped legacy tasks', async () => {
    session();
    saveTask(task());
    saveTask(task('legacy', { buildBudgetScopeId: undefined, summary: 'My first Build' }));
    deleteBuildTaskSession({ sessionId: 'build' });
    expect((await history()).map((t) => t.id)).toEqual(['legacy']);
    await expect(read()).rejects.toThrow('unavailable');
    expect((await read(web(), 'legacy')).task.id).toBe('legacy');
  });

  it.each([
    { buildMode: undefined, buildBudgetScopeId: undefined },
    { buildMode: true, buildBudgetScopeId: 'build' },
  ])('projects old task metadata onto its unique Build session only in Web %o', async (fields) => {
    session();
    saveTask(task('latest', { ...fields, buildWorkspaceRelativePath: undefined }));
    const saved = structuredClone(getTask('latest'));
    expect(await history(web([]))).toEqual([]);
    await expect(read(web([]))).rejects.toThrow('unavailable');
    expect(web([]).visible(saved!)).toBe(false);
    expect(await history()).toMatchObject([{ id: 'latest', buildMode: true, projectId }]);
    expect((await read()).task).toMatchObject({ buildMode: true, buildWorkspaceRelativePath: 'site' });
    expect(getTask('latest')).toEqual(saved);
    const input = { taskId: 'latest', revision: 'latest', projectId, prompt: 'Continue the site' };
    await expect(tasks(web(), 'continue', input)).resolves.toEqual({ taskId: 'latest' });
    expect(state.resume).toHaveBeenCalledWith(
      expect.objectContaining({
        validatedSessionId: 'private-cli-token',
        resumeOptions: expect.objectContaining({
          buildMode: true,
          buildWorkspaceRelativePath: 'site',
          workingDirectory: path.join(state.root, 'site'),
          buildBudgetScopeId: 'build',
        }),
      }),
      expect.anything()
    );
    expect(getBuildTaskSession('build')?.runs).toHaveLength(2);
  });

  it('refuses ambiguous legacy links instead of listing them as a regular chat', async () => {
    const original = session();
    createBuildTaskSession(
      { agentId: 'other', titleSourcePrompt: prompt, goalPrompt: prompt, workspaceRelativePath: 'site' },
      {
        scope: 'different',
        status: 'completed',
        messages,
        run: original.runs[0],
      }
    );
    saveTask(
      task('latest', { buildMode: undefined, buildBudgetScopeId: undefined, buildWorkspaceRelativePath: undefined })
    );
    expect(await history()).toEqual([]);
    await expect(read()).rejects.toThrow('unavailable');
  });

  it('keeps a retained nested project reachable only under an authorized parent', async () => {
    session('site/nested');
    const subproject = web()
      .projects()
      .find((p) => p.name === path.join('site', 'nested'));
    expect(subproject).toBeDefined();
    expect((await history())[0]).toMatchObject({ projectId: subproject!.id });
    expect((await read()).task.messages).toHaveLength(60);
    await expect(read(web([]))).rejects.toThrow('unavailable');
  });

  it('keeps live tasks available while syncing and never invents a running task for a saved session', async () => {
    session();
    updateBuildTaskSession({
      sessionId: 'build',
      activeRun: {
        id: 'run',
        taskId: 'latest',
        startedAt: now,
        status: 'running',
      },
    });
    expect(await history()).toEqual([]);
    await expect(read()).rejects.toThrow('unavailable');
    saveTask(task('new-live', { status: 'running', buildBudgetScopeId: 'syncing' }));
    expect((await history()).map((t) => t.id)).toEqual(['new-live']);
    expect((await read(web(), 'new-live')).task.status).toBe('running');
  });

  it('enforces access across the whole run chain and preserves monitor access to ordinary stored data', async () => {
    session('site', 'first');
    updateBuildTaskSession({
      sessionId: 'build',
      activeRun: {
        id: 'new-run',
        taskId: 'latest',
        startedAt: now,
        status: 'completed',
      },
    });
    saveTask(task('latest', { messages: [messages[63]] }));
    expect((await read(web([projectId], []))).task.messages).toHaveLength(1);
    saveTask(task('first', { buildWorkspaceRelativePath: 'private' }));
    expect(await history()).toEqual([]);
    await expect(read()).rejects.toThrow('unavailable');
  });

  it.each([
    { hiddenFromHistory: true },
    { privacyMode: 'incognito' as const },
    { parentTaskId: 'parent' },
    { agentId: 'other' },
    { buildWorkspaceRelativePath: 'private' },
    { buildBudgetScopeId: 'unrelated' },
    { buildMode: false },
    { buildMode: undefined, workingDirectory: 'private', buildWorkspaceRelativePath: undefined },
  ])('does not use a retained session to bypass a task restriction %o', async (fields) => {
    session();
    saveTask(task('latest', fields));
    expect(await history()).toEqual([]);
    await expect(read()).rejects.toThrow('unavailable');
  });

  it('rechecks project, agent, device status and grants when opening a retained conversation', async () => {
    session();
    expect(await history()).toHaveLength(1);
    expect(await content(web(), 'history', { agentId: 'other' })).toEqual([]);
    for (const ctx of [web([]), web([projectId], ['chat', 'files']), web([projectId], ['build'])]) {
      expect(await history(ctx)).toEqual([]);
      await expect(read(ctx)).rejects.toThrow('unavailable');
    }
    state.active = false;
    await expect(read()).rejects.toThrow('permission');
  });
});
