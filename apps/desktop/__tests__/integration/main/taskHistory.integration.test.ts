/**
 * Integration tests for taskHistory store
 * Tests real electron-store interactions with task persistence
 * @module __tests__/integration/main/taskHistory.integration.test
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Task, TaskMessage } from '@accomplish/shared';

// Create a unique temp directory for each test run
let tempDir: string;
let originalCwd: string;

// Use a factory function that closes over tempDir
const getTempDir = () => tempDir;

// electron-store loads Electron via CommonJS require(), outside Vitest's electron
// mock. Explicitly point its real filesystem implementation at this test's folder.
vi.mock('electron-store', async original => {
  const { default: Store } = await original<typeof import('electron-store')>();
  return {
    default: class extends Store {
      constructor(options: object) {
        super({ ...options, cwd: getTempDir() });
      }
    },
  };
});

// Mock electron module to control userData path
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') {
        return getTempDir();
      }
      return `/mock/path/${name}`;
    },
    getVersion: () => '0.1.0',
    getName: () => 'Accomplish',
    isPackaged: false,
  },
}));

// Helper to create a mock task
function createMockTask(id: string, prompt: string = 'Test task'): Task {
  return {
    id,
    prompt,
    status: 'pending',
    messages: [],
    createdAt: new Date().toISOString(),
  };
}

// Helper to create a mock message
function createMockMessage(
  id: string,
  type: 'assistant' | 'user' | 'tool' | 'system' = 'assistant',
  content: string = 'Test message'
): TaskMessage {
  return {
    id,
    type,
    content,
    timestamp: new Date().toISOString(),
  };
}

describe('taskHistory Integration', () => {
  beforeEach(async () => {
    // Create a unique temp directory for each test
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskHistory-test-'));
    originalCwd = process.cwd();

    // Reset module cache to get fresh electron-store instances
    vi.resetModules();
  });

  afterEach(async () => {
    // Flush any pending writes and clear timeouts
    try {
      const { flushPendingTasks, clearTaskHistoryStore } = await import('@main/store/taskHistory');
      flushPendingTasks();
      clearTaskHistoryStore();
    } catch {
      // Module may not be loaded
    }

    // Clean up temp directory
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    process.chdir(originalCwd);
  });

  it('synchronises accepted Web builds, follow-ups and terminal status without replacing desktop edits', async () => {
    const history = await import('@main/store/taskHistory');
    const builds = await import('@main/store/buildTaskHistory');
    const { trackWebBuild, checkBuildSession } = await import('@main/services/desk-web/tasks-history');
    const { setWebTaskWindow } = await import('@main/services/desk-web/tasks-window');
    const send = vi.fn();
    setWebTaskWindow(() => ({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send } }) as any);
    const sessionId = 'scope';
    const task: Task = { ...createMockTask('remote', 'Fix the navigation'), agentId: 'john', buildMode: true,
      buildBudgetScopeId: sessionId, buildWorkspaceRelativePath: 'site', usageProjectId: 'board', status: 'running',
      messages: [createMockMessage('user', 'user', 'Fix the navigation')] };
    history.saveTask(task);
    trackWebBuild(task);
    expect(send).toHaveBeenCalledWith('build-mode:history:changed', expect.objectContaining({ sessionId, agentId: 'john', taskId: task.id }));
    const initial = builds.getBuildTaskSession(sessionId)!;
    expect(builds.retainedBuildSessions('john')[0]).toMatchObject({
      titleSourcePrompt: '', messages: [], execution: { goalPrompt: '', runtimeLogs: [] },
    });
    expect(builds.retainedBuildSessions('john', task.id)[0].messages.map(m => m.id)).toEqual(['user']);
    expect(initial.execution).toMatchObject({ workspaceRelativePath: 'site', usageProjectId: 'board' });
    expect(initial.runs).toHaveLength(1);
    expect(builds.findBuildSessionForTask(task)?.id).toBe(sessionId);
    expect(builds.findBuildSessionForTask({ ...task, agentId: 'another' })).toBeNull();
    builds.renameBuildTaskSession({ sessionId, title: 'Pinned site' });
    builds.setPinnedBuildTaskSession({ sessionId, pinned: true });
    builds.updateBuildTaskSession({ sessionId, selectedPresetId: 'preset', goalPrompt: 'Local draft' });
    history.addTaskMessage(task.id, createMockMessage('a1', 'assistant', 'Navigation updated.'));
    history.updateTaskStatus(task.id, 'completed', new Date().toISOString());
    history.updateTaskSessionId(task.id, 'runner-session');
    await Promise.resolve();
    const completed = builds.getBuildTaskSession(sessionId)!;
    expect(completed.runs[0]).toMatchObject({ id: initial.runs[0].id, status: 'completed', sessionId: 'runner-session' });
    expect(completed.messages.map(m => m.id)).toEqual(['user','a1']);
    expect(builds.retainedBuildSessions('john')[0].title).toBe('Pinned site');
    expect(builds.retainedBuildSessions('john', task.id)[0].messages.map(m => m.id)).toEqual(['user','a1']);
    expect(builds.buildSessionsForWeb('john').get(task.id)).toEqual({ title: 'Pinned site', pinned: true, archived: false });
    history.addTaskMessage(task.id, createMockMessage('follow', 'user', 'Improve it further'));
    history.updateTaskStatus(task.id, 'running');
    trackWebBuild({ ...task, startedAt: new Date().toISOString() });
    builds.updateBuildTaskSession({ sessionId, messages: initial.messages });
    builds.updateBuildTaskSession({ sessionId, activeRun: completed.runs[0], messages: initial.messages, lifecycleStatus: 'completed' });
    const current = builds.getBuildTaskSession(sessionId)!;
    expect(current.runs).toHaveLength(2);
    expect(current.lifecycleStatus).toBe('active');
    expect(current.execution).toMatchObject({ selectedPresetId: 'preset', goalPrompt: 'Local draft', usageProjectId: 'board' });
    expect(current.messages.map(m => m.id)).toEqual(['user','a1','follow']);
    expect(() => checkBuildSession({ ...task, buildWorkspaceRelativePath: 'other' })).toThrow('changed');
    builds.deleteBuildTaskSession({ sessionId });
    expect(builds.retainedBuildSessions('john')).toHaveLength(0);
    expect(builds.retainedBuildSessions('john', task.id)).toHaveLength(0);
    history.updateTaskStatus(task.id, 'interrupted');
    await Promise.resolve();
    expect(builds.getBuildTaskSession(sessionId)).toBeNull();
  });

  it('keeps Web reads isolated and invalidates selected messages and summary rows on update or deletion', async () => {
    const history = await import('@main/store/taskHistory');
    const task = { ...createMockTask('chosen'), agentId: 'john', messages: [createMockMessage('one', 'user', 'Hello')] };
    history.saveTask(task);
    history.flushPendingTasks();
    const selected = () => history.getTask(task.id, undefined, 'web');
    const summary = () => history.webTaskIndex('john').get(task.id);
    expect(summary()?.messages).toEqual([]);
    selected()!.messages.splice(0);
    expect(selected()?.messages).toHaveLength(1);
    history.addTaskMessage(task.id, createMockMessage('two', 'assistant', 'World'));
    history.updateTaskStatus(task.id, 'completed', new Date().toISOString());
    expect(summary()?.status).toBe('completed');
    expect(selected()?.messages).toHaveLength(2);
    history.flushPendingTasks();
    expect(selected()?.messages).toHaveLength(2);
    expect(summary()?.messages).toEqual([]);
    history.deleteTask(task.id);
    expect(summary()).toBeUndefined();
    expect(selected()).toBeUndefined();
    history.flushPendingTasks();
    expect(summary()).toBeUndefined();
    expect(selected()).toBeUndefined();
  });

  it('keeps private Build holds in memory without any desktop Build history session', async () => {
    const history = await import('@main/store/taskHistory');
    const builds = await import('@main/store/buildTaskHistory');
    const { trackWebBuild } = await import('@main/services/desk-web/tasks-history');
    const task: Task = { ...createMockTask('private'), agentId: 'john', buildMode: true, privacyMode: 'incognito',
      buildBudgetScopeId: 'private-scope', status: 'running' };
    history.saveTask(task);
    trackWebBuild(task);
    history.updateTaskStatus(task.id, 'interrupted', undefined, { status: 'interrupted', error: 'Build paused.' });
    expect(history.getTask(task.id)?.result?.error).toBe('Build paused.');
    history.updateTaskStatus(task.id, 'running');
    expect(history.getTask(task.id)?.result).toBeUndefined();
    expect(builds.getBuildTaskSession('private-scope')).toBeNull();
    expect(builds.buildSessionsForWeb('john').size).toBe(0);
  });

  it.each(['EPERM','EACCES','EBUSY'])('retries a locked Windows history rename and saves the newest task status on %s', async code => {
    const { saveTask, getTask, updateTaskStatus, flushPendingTasks } = await import('@main/store/taskHistory');
    const { default: Store } = await import('electron-store');
    vi.useFakeTimers();
    const writer = vi.spyOn(Store.prototype, 'set');
    try {
      saveTask({ ...createMockTask('locked'), agentId:'test', status:'running', buildMode:true });
      writer.mockImplementationOnce(() => { throw Object.assign(new Error('rename failed'), { code }); });
      vi.advanceTimersByTime(250);
      expect(getTask('locked')?.status).toBe('running');
      updateTaskStatus('locked', 'completed', new Date().toISOString(), {status:'success'});
      vi.advanceTimersByTime(500);
      expect(writer).toHaveBeenCalledTimes(2);
      expect(getTask('locked')?.status).toBe('completed');
      expect(flushPendingTasks()).toBe(true);
      expect(writer).toHaveBeenCalledTimes(2);
    } finally {
      writer.mockRestore();
      vi.useRealTimers();
    }
  });

  it.runIf(process.platform === 'win32')('saves the final result automatically after Windows releases a real history file lock', async () => {
    const { saveTask, getTask, updateTaskStatus, flushPendingTasks } = await import('@main/store/taskHistory');
    const file = path.join(tempDir, 'task-history.json');
    const savedTask = () => JSON.parse(fs.readFileSync(file, 'utf8')).tasks[0];
    saveTask({ ...createMockTask('windows-lock'), agentId: 'test', status: 'running', buildMode: true });
    expect(flushPendingTasks()).toBe(true);
    expect(savedTask()).toMatchObject({ id: 'windows-lock', status: 'running' });

    // Allow ordinary reads and writes but deny the delete-sharing needed by rename.
    const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      "$ErrorActionPreference = 'Stop'",
      '$stream = [IO.File]::Open($env:ODM_TEST_HISTORY, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)',
      "try { [Console]::WriteLine('locked'); [void][Console]::ReadLine() } finally { $stream.Dispose() }",
    ].join('\n')], { windowsHide: true, timeout: 15000, env: { ...process.env, ODM_TEST_HISTORY: file } });
    const closed = once(holder, 'close');
    const warning = vi.spyOn(console, 'warn');
    try {
      const ready = once(holder.stdout, 'data').then(([chunk]) => chunk.toString().trim());
      expect(await Promise.race([ready, closed])).toBe('locked');
      updateTaskStatus('windows-lock', 'completed', new Date().toISOString(), { status: 'success' });
      await vi.waitFor(() => expect(warning).toHaveBeenCalledWith(
        expect.stringContaining('[TaskHistory]'), expect.stringMatching(/^(EPERM|EBUSY|EACCES)$/),
      ), { timeout: 5000 });
      expect(savedTask().status).toBe('running');
      expect(getTask('windows-lock')?.status).toBe('completed');
    } finally {
      warning.mockRestore();
      holder.stdin.end();
      await closed;
    }

    // Only observe the file. Another update or manual flush would hide a missed retry.
    await vi.waitFor(() => expect(savedTask()).toMatchObject({
      id: 'windows-lock', status: 'completed', result: { status: 'success' },
    }), { timeout: 8000 });
  }, 25000);

  it('interrupts orphaned pending and permission-waiting builds at startup while preserving completed builds', async () => {
    const { saveTask, flushPendingTasks, getTask } = await import('@main/store/taskHistory');
    for (const status of ['pending', 'waiting_permission', 'completed'] as const) {
      saveTask({ ...createMockTask(status), agentId: 'test', buildMode: true, status,
        messages: [createMockMessage('reply-' + status)] });
    }
    expect(flushPendingTasks()).toBe(true);
    const completed = getTask('completed');
    expect(completed?.status).toBe('completed');

    vi.resetModules();
    const startup = await import('@main/store/taskHistory');
    expect(startup.reconcileStaleTasksOnStartup()).toEqual({ interrupted: 2, cancelled: 0 });

    vi.resetModules();
    const reopened = await import('@main/store/taskHistory');
    for (const id of ['pending', 'waiting_permission']) {
      expect(reopened.getTask(id)).toMatchObject({ status: 'interrupted', messages: [{ id: 'reply-' + id }] });
    }
    expect(reopened.getTask('completed')).toEqual(completed);
    expect(reopened.reconcileStaleTasksOnStartup()).toEqual({ interrupted: 0, cancelled: 0 });
  });

  describe('saveTask and getTask', () => {
    it('reopens the latest Build request with its own checks and the original conversation allowance', async () => {
      const { saveTask, updateBuildTaskScope, flushPendingTasks } = await import('@main/store/taskHistory');
      const task = { ...createMockTask('build-chat'), buildMode: true, sessionId: 'native-session',
        buildBudgetScopeId: 'shared-allowance', messages: [createMockMessage('previous-answer')] };
      saveTask(task);
      updateBuildTaskScope(task.id, task.buildBudgetScopeId, undefined, undefined, undefined, 'follow-up');
      flushPendingTasks();
      vi.resetModules();
      const { getTask } = await import('@main/store/taskHistory');
      expect(getTask(task.id)).toMatchObject({ buildRequestId: 'follow-up', sessionId: task.sessionId,
        buildBudgetScopeId: task.buildBudgetScopeId, messages: task.messages });
    });

    it('should save and retrieve a task by ID', async () => {
      // Arrange
      const { saveTask, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      const task = createMockTask('task-1', 'Save and retrieve test');

      // Act
      saveTask(task);
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result).toBeDefined();
      expect(result?.id).toBe('task-1');
      expect(result?.prompt).toBe('Save and retrieve test');
      expect(result?.status).toBe('pending');
    });

    it('should return undefined for non-existent task', async () => {
      // Arrange
      const { getTask } = await import('@main/store/taskHistory');

      // Act
      const result = getTask('non-existent');

      // Assert
      expect(result).toBeUndefined();
    });

    it('should update existing task when saving with same ID', async () => {
      // Arrange
      const { saveTask, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      const task1 = createMockTask('task-1', 'Original prompt');
      const task2 = { ...createMockTask('task-1', 'Updated prompt'), status: 'running' as const };

      // Act
      saveTask(task1);
      flushPendingTasks();
      saveTask(task2);
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.prompt).toBe('Updated prompt');
      expect(result?.status).toBe('running');
    });

    it('should preserve task messages when saving', async () => {
      // Arrange
      const { saveTask, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      const task: Task = {
        ...createMockTask('task-1'),
        messages: [
          createMockMessage('msg-1', 'user', 'Hello'),
          createMockMessage('msg-2', 'assistant', 'Hi there'),
        ],
      };

      // Act
      saveTask(task);
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.messages).toHaveLength(2);
      expect(result?.messages[0].content).toBe('Hello');
      expect(result?.messages[1].content).toBe('Hi there');
    });

    it('should preserve sessionId when saving', async () => {
      // Arrange
      const { saveTask, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      const task: Task = {
        ...createMockTask('task-1'),
        sessionId: 'session-abc-123',
      };

      // Act
      saveTask(task);
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.sessionId).toBe('session-abc-123');
    });

    it('should keep incognito tasks in ephemeral store and never persist them', async () => {
      const { saveTask, getTask, getTasks, flushPendingTasks, clearTaskHistoryStore } = await import('@main/store/taskHistory');

      const incognitoTask: Task = {
        ...createMockTask('task-incognito', 'Incognito task'),
        privacyMode: 'incognito',
      };

      saveTask(incognitoTask);
      flushPendingTasks();

      const inMemory = getTask('task-incognito');
      expect(inMemory).toBeDefined();
      expect(inMemory?.privacyMode).toBe('incognito');
      expect(getTasks().some((t) => t.id === 'task-incognito')).toBe(true);

      // Reset module (simulate app restart) and verify incognito task is gone.
      clearTaskHistoryStore();
      vi.resetModules();
      const reloaded = await import('@main/store/taskHistory');
      expect(reloaded.getTask('task-incognito')).toBeUndefined();
      expect(reloaded.getTasks().some((t) => t.id === 'task-incognito')).toBe(false);
    });
  });

  describe('getTasks', () => {
    it('should return empty array on fresh store', async () => {
      // Arrange
      const { getTasks } = await import('@main/store/taskHistory');

      // Act
      const result = getTasks();

      // Assert
      expect(result).toEqual([]);
    });

    it('should return all saved tasks', async () => {
      // Arrange
      const { saveTask, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1', 'Task 1'));
      saveTask(createMockTask('task-2', 'Task 2'));
      saveTask(createMockTask('task-3', 'Task 3'));
      flushPendingTasks();

      // Act
      const result = getTasks();

      // Assert
      expect(result).toHaveLength(3);
    });

    it('should return tasks in reverse chronological order (newest first)', async () => {
      // Arrange
      const { saveTask, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1', 'First'));
      saveTask(createMockTask('task-2', 'Second'));
      saveTask(createMockTask('task-3', 'Third'));
      flushPendingTasks();

      // Act
      const result = getTasks();

      // Assert - newest should be first (tasks are unshifted)
      expect(result[0].id).toBe('task-3');
      expect(result[1].id).toBe('task-2');
      expect(result[2].id).toBe('task-1');
    });
  });

  describe('updateTaskStatus', () => {
    it('should update task status without affecting other fields', async () => {
      // Arrange
      const { saveTask, updateTaskStatus, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      const task: Task = {
        ...createMockTask('task-1', 'Status update test'),
        messages: [createMockMessage('msg-1')],
        sessionId: 'session-123',
      };
      saveTask(task);
      flushPendingTasks();

      // Act
      updateTaskStatus('task-1', 'completed');
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.status).toBe('completed');
      expect(result?.prompt).toBe('Status update test');
      expect(result?.messages).toHaveLength(1);
      expect(result?.sessionId).toBe('session-123');
    });

    it('should set completedAt when provided', async () => {
      // Arrange
      const { saveTask, updateTaskStatus, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();
      const completedAt = new Date().toISOString();

      // Act
      updateTaskStatus('task-1', 'completed', completedAt);
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.status).toBe('completed');
      expect(result?.completedAt).toBe(completedAt);
    });

    it('should not modify non-existent task', async () => {
      // Arrange
      const { updateTaskStatus, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');

      // Act
      updateTaskStatus('non-existent', 'completed');
      flushPendingTasks();
      const result = getTasks();

      // Assert
      expect(result).toHaveLength(0);
    });

    it('should transition through various statuses correctly', async () => {
      // Arrange
      const { saveTask, updateTaskStatus, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();

      // Act & Assert
      updateTaskStatus('task-1', 'running');
      flushPendingTasks();
      expect(getTask('task-1')?.status).toBe('running');

      updateTaskStatus('task-1', 'waiting_permission');
      flushPendingTasks();
      expect(getTask('task-1')?.status).toBe('waiting_permission');

      updateTaskStatus('task-1', 'running');
      flushPendingTasks();
      expect(getTask('task-1')?.status).toBe('running');

      updateTaskStatus('task-1', 'completed');
      flushPendingTasks();
      expect(getTask('task-1')?.status).toBe('completed');
    });
  });

  describe('addTaskMessage', () => {
    it('should append message to task', async () => {
      // Arrange
      const { saveTask, addTaskMessage, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();
      const message = createMockMessage('msg-1', 'assistant', 'Hello there');

      // Act
      addTaskMessage('task-1', message);
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.messages).toHaveLength(1);
      expect(result?.messages[0].content).toBe('Hello there');
    });

    it('should append multiple messages in order', async () => {
      // Arrange
      const { saveTask, addTaskMessage, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();

      // Act
      addTaskMessage('task-1', createMockMessage('msg-1', 'user', 'First'));
      addTaskMessage('task-1', createMockMessage('msg-2', 'assistant', 'Second'));
      addTaskMessage('task-1', createMockMessage('msg-3', 'tool', 'Third'));
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.messages).toHaveLength(3);
      expect(result?.messages[0].content).toBe('First');
      expect(result?.messages[1].content).toBe('Second');
      expect(result?.messages[2].content).toBe('Third');
    });

    it('should not modify non-existent task', async () => {
      // Arrange
      const { addTaskMessage, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');

      // Act
      addTaskMessage('non-existent', createMockMessage('msg-1'));
      flushPendingTasks();
      const result = getTasks();

      // Assert
      expect(result).toHaveLength(0);
    });

    it('should preserve existing messages when adding new ones', async () => {
      // Arrange
      const { saveTask, addTaskMessage, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      const task: Task = {
        ...createMockTask('task-1'),
        messages: [createMockMessage('msg-1', 'user', 'Existing')],
      };
      saveTask(task);
      flushPendingTasks();

      // Act
      addTaskMessage('task-1', createMockMessage('msg-2', 'assistant', 'New'));
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.messages).toHaveLength(2);
      expect(result?.messages[0].content).toBe('Existing');
      expect(result?.messages[1].content).toBe('New');
    });

    it('should keep incognito session logs ephemeral while preserving active-session context', async () => {
      const { saveTask, addTaskMessage, getTask } = await import('@main/store/taskHistory');
      const sessionFilePath = path.join(tempDir, 'incognito-session.jsonl');
      const task: Task = {
        ...createMockTask('task-incognito-log', 'Incognito context'),
        privacyMode: 'incognito',
      };
      (task as Task & { sessionFilePath?: string }).sessionFilePath = sessionFilePath;
      saveTask(task);

      addTaskMessage('task-incognito-log', createMockMessage('msg-i-1', 'user', 'first question'));
      addTaskMessage('task-incognito-log', createMockMessage('msg-i-2', 'assistant', 'first answer'));

      const updated = getTask('task-incognito-log');
      expect(updated?.messages).toHaveLength(2);
      expect(fs.existsSync(sessionFilePath)).toBe(true);
      const content = fs.readFileSync(sessionFilePath, 'utf-8');
      expect(content).toContain('first question');
      expect(content).toContain('first answer');
    });
  });

  describe('deleteTask', () => {
    it('should remove only the target task', async () => {
      // Arrange
      const { saveTask, deleteTask, getTasks, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1', 'Keep this'));
      saveTask(createMockTask('task-2', 'Delete this'));
      saveTask(createMockTask('task-3', 'Keep this too'));
      flushPendingTasks();

      // Act
      deleteTask('task-2');
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(2);
      expect(getTask('task-1')).toBeDefined();
      expect(getTask('task-2')).toBeUndefined();
      expect(getTask('task-3')).toBeDefined();
    });

    it('should handle deleting non-existent task gracefully', async () => {
      // Arrange
      const { saveTask, deleteTask, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();

      // Act
      deleteTask('non-existent');
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(1);
    });

    it('should allow deleting all tasks one by one', async () => {
      // Arrange
      const { saveTask, deleteTask, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      saveTask(createMockTask('task-2'));
      flushPendingTasks();

      // Act
      deleteTask('task-1');
      deleteTask('task-2');
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(0);
    });
  });

  describe('clearHistory', () => {
    it('should remove all tasks', async () => {
      // Arrange
      const { saveTask, clearHistory, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      saveTask(createMockTask('task-2'));
      saveTask(createMockTask('task-3'));
      flushPendingTasks();

      // Act
      clearHistory();
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(0);
    });

    it('should allow saving new tasks after clear', async () => {
      // Arrange
      const { saveTask, clearHistory, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();
      clearHistory();
      flushPendingTasks();

      // Act
      saveTask(createMockTask('task-new'));
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(1);
      expect(getTasks()[0].id).toBe('task-new');
    });
  });

  describe('setMaxHistoryItems', () => {
    it('should enforce history limit when saving new tasks', async () => {
      // Arrange
      const { saveTask, setMaxHistoryItems, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      setMaxHistoryItems(3);

      // Act - save more than the limit
      saveTask(createMockTask('task-1'));
      saveTask(createMockTask('task-2'));
      saveTask(createMockTask('task-3'));
      saveTask(createMockTask('task-4'));
      saveTask(createMockTask('task-5'));
      flushPendingTasks();

      // Assert - should only keep 3 most recent
      const tasks = getTasks();
      expect(tasks).toHaveLength(3);
      expect(tasks[0].id).toBe('task-5');
      expect(tasks[1].id).toBe('task-4');
      expect(tasks[2].id).toBe('task-3');
    });

    it('should trim existing history when limit is reduced', async () => {
      // Arrange
      const { saveTask, setMaxHistoryItems, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      saveTask(createMockTask('task-2'));
      saveTask(createMockTask('task-3'));
      saveTask(createMockTask('task-4'));
      saveTask(createMockTask('task-5'));
      flushPendingTasks();

      // Act - reduce limit
      setMaxHistoryItems(2);
      flushPendingTasks();

      // Assert
      const tasks = getTasks();
      expect(tasks).toHaveLength(2);
      expect(tasks[0].id).toBe('task-5');
      expect(tasks[1].id).toBe('task-4');
    });

    it('should not affect history when limit is increased', async () => {
      // Arrange
      const { saveTask, setMaxHistoryItems, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      setMaxHistoryItems(3);
      saveTask(createMockTask('task-1'));
      saveTask(createMockTask('task-2'));
      saveTask(createMockTask('task-3'));
      flushPendingTasks();

      // Act
      setMaxHistoryItems(10);
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(3);
    });
  });

  describe('debounced flush behavior', () => {
    it('should batch rapid updates into single write', async () => {
      // Arrange
      const { saveTask, addTaskMessage, flushPendingTasks, getTask } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));

      // Act - rapid updates without flush
      addTaskMessage('task-1', createMockMessage('msg-1'));
      addTaskMessage('task-1', createMockMessage('msg-2'));
      addTaskMessage('task-1', createMockMessage('msg-3'));

      // Force flush
      flushPendingTasks();

      // Assert
      const task = getTask('task-1');
      expect(task?.messages).toHaveLength(3);
    });

    it('should flush pending tasks when explicitly called', async () => {
      // Arrange
      const { saveTask, flushPendingTasks, getTasks } = await import('@main/store/taskHistory');

      // Act - save without waiting for debounce
      saveTask(createMockTask('task-1'));
      flushPendingTasks();

      // Assert - task should be persisted immediately
      const tasks = getTasks();
      expect(tasks).toHaveLength(1);
    });

    it('should handle interleaved saves and reads correctly', async () => {
      // Arrange
      const { saveTask, getTask, flushPendingTasks } = await import('@main/store/taskHistory');

      // Act
      saveTask(createMockTask('task-1', 'First'));
      const afterFirst = getTask('task-1');

      saveTask(createMockTask('task-2', 'Second'));
      const afterSecond = getTask('task-2');

      flushPendingTasks();

      // Assert - both should be readable even before flush
      expect(afterFirst?.prompt).toBe('First');
      expect(afterSecond?.prompt).toBe('Second');
    });
  });

  describe('updateTaskSessionId', () => {
    it('should update session ID for existing task', async () => {
      // Arrange
      const { saveTask, updateTaskSessionId, getTask, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      flushPendingTasks();

      // Act
      updateTaskSessionId('task-1', 'new-session-xyz');
      flushPendingTasks();
      const result = getTask('task-1');

      // Assert
      expect(result?.sessionId).toBe('new-session-xyz');
    });

    it('should not modify non-existent task', async () => {
      // Arrange
      const { updateTaskSessionId, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');

      // Act
      updateTaskSessionId('non-existent', 'session-123');
      flushPendingTasks();

      // Assert
      expect(getTasks()).toHaveLength(0);
    });
  });

  describe('clearTaskHistoryStore', () => {
    it('should reset store to defaults', async () => {
      // Arrange
      const { saveTask, clearTaskHistoryStore, getTasks, flushPendingTasks } = await import('@main/store/taskHistory');
      saveTask(createMockTask('task-1'));
      saveTask(createMockTask('task-2'));
      flushPendingTasks();

      // Act
      clearTaskHistoryStore();

      // Assert
      expect(getTasks()).toHaveLength(0);
    });

    it('should clear pending writes without persisting them', async () => {
      // Arrange
      const { saveTask, clearTaskHistoryStore, getTasks } = await import('@main/store/taskHistory');

      // Act - save without flush, then clear
      saveTask(createMockTask('task-1'));
      clearTaskHistoryStore();

      // Assert - pending task should not be persisted
      expect(getTasks()).toHaveLength(0);
    });
  });
});
