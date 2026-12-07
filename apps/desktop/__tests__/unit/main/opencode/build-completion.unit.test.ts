import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskConfig } from '@accomplish/shared';
import { TaskManager } from '@main/opencode/task-manager';
import { randomUUID } from 'node:crypto';
import { saveBuildScope } from '@main/services/build-mode/task-scope';
import { saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';

const calls = vi.hoisted(() => [] as { events: EventEmitter; config: TaskConfig }[]);
vi.mock('@main/opencode/adapter', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    isOpenCodeCliInstalled: async () => true,
    OpenCodeAdapter: class extends EventEmitter {
      startTask(config: TaskConfig) { calls.push({ events: this, config }); }
      getSessionId() { return 'same-session'; }
      dispose() { this.removeAllListeners(); }
    },
  };
});
vi.mock('@main/opencode/config-generator', () => ({}));
vi.mock('@main/store/appSettings', () => ({}));
vi.mock('@main/services/harness-lab/task-version', () => ({ resolveBuildHarnessForTask: () => undefined, watchBuildCanary: () => undefined }));
const profile = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => profile.dir } }));

describe('Build completion through the shared task executor', () => {
  let project: string;
  let manager: TaskManager;
  const callbacks = { onComplete: vi.fn(), onError: vi.fn(), onProgress: vi.fn(), onPermissionRequest: vi.fn(), onMessage: vi.fn() };
  beforeEach(async () => {
    project = await fs.mkdtemp(path.join(os.tmpdir(), 'build-complete-'));
    profile.dir = project;
    manager = new TaskManager();
    calls.length = 0;
    vi.clearAllMocks();
  });
  afterEach(async () => {
    manager.dispose();
    await fs.rm(project, { recursive: true, force: true });
  });
  const start = () => manager.startTask('task-a', { prompt: 'Create two reports.', workingDirectory: project,
    buildMode: true, buildBudgetScopeId: 'original-allowance', buildDeliverables: [
      { path: 'one.txt', operation: 'create' }, { path: 'two.txt', operation: 'create' },
    ] }, callbacks);
  const stop = (i: number) => calls[i].events.emit('complete', { status: 'success', sessionId: 'same-session' });

  it('pauses before dispatch when a saved source disappears and accepts restoration on the same checkpoint', async () => {
    const checkpoint = randomUUID();
    const source = path.join(project, 'saved.csv');
    await fs.writeFile(source, 'fixture');
    await saveWorkspaceCheckpoint({ id: checkpoint, agentId: 'owner', scopeId: 'scope', workspaceRoot: project,
      workspaceRelativePath: '.', createdAt: new Date().toISOString(), files: new Map(), totalBytes: 0 });
    saveBuildScope(checkpoint, 'scope', project, {objective: 'Read the saved input', sourceFiles: ['saved.csv'], outputs: []});
    const config = { prompt: 'Continue', buildMode: true, agentId: 'owner', workingDirectory: project,
      buildBudgetScopeId: 'scope', buildBaselineId: checkpoint };
    await fs.unlink(source);
    await manager.startTask('resume-source', config, callbacks);
    await vi.waitFor(() => expect(callbacks.onComplete).toHaveBeenCalledOnce());
    expect(callbacks.onComplete.mock.calls[0][0]).toMatchObject({ status: 'interrupted', buildNoRequestsDispatched: true, buildMissingInputs: ['saved.csv'] });
    expect(calls).toHaveLength(0);
    await fs.writeFile(source, 'restored');
    await vi.waitFor(() => expect(manager.hasActiveTask('resume-source')).toBe(false));
    await manager.startTask('resume-source', config, callbacks);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    stop(0);
    await vi.waitFor(() => expect(callbacks.onComplete.mock.calls[1][0].status).toBe('success'));
  });

  it('holds a green completion when extra files changed during the approved work', async () => {
    const checkpoint = randomUUID();
    await saveWorkspaceCheckpoint({ id: checkpoint, agentId: 'owner', scopeId: 'scope', workspaceRoot: project,
      workspaceRelativePath: '.', createdAt: new Date().toISOString(), files: new Map(), totalBytes: 0 });
    saveBuildScope(checkpoint, 'scope', project, {objective: 'Create a report', sourceFiles: [], outputs: ['report.md'], editPaths: ['report.md']});
    await manager.startTask('task-a', { prompt: 'Create the report', agentId: 'owner', buildMode: true,
      workingDirectory: project, buildBaselineId: checkpoint, buildBudgetScopeId: 'scope', buildDeliverables: [{ path: 'report.md', operation: 'create' }] }, callbacks);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await fs.writeFile(path.join(project, 'report.md'), 'requested');
    await fs.writeFile(path.join(project, 'unrelated.md'), 'requires review');
    stop(0);
    await vi.waitFor(() => expect(callbacks.onComplete).toHaveBeenCalledOnce());
    expect(callbacks.onComplete.mock.calls[0][0]).toMatchObject({ status: 'interrupted', buildReview: {
      status: 'pending', criterion: expect.stringContaining('unrelated.md'), scopeChangeFingerprint: expect.any(String),
    } });
  });

  it('reserves one global executor slot per ID under concurrent starts and settles queued cancellation once', async () => {
    manager = new TaskManager({ maxConcurrentTasks: 1 });
    const config = { prompt: 'Summarize locally' };
    const pair = await Promise.allSettled([manager.startTask('same', config, callbacks), manager.startTask('same', config, callbacks)]);
    expect(pair.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const queued = { ...callbacks, onComplete: vi.fn() };
    expect((await manager.startTask('queued', config, queued)).status).toBe('queued');
    expect(manager.getActiveTaskCount()).toBe(1);
    await manager.cancelTask('queued');
    expect(manager.cancelQueuedTask('queued')).toBe(false);
    expect(queued.onComplete).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'interrupted' }));
    await manager.startTask('next', config, callbacks);
    stop(0);
    await vi.waitFor(() => expect(calls.map(call => call.config.taskId)).toEqual(['same', 'next']));
    expect(manager.getActiveTaskCount()).toBe(1);
  });

  it('holds a model-complete fileless task for its approved personal review criterion', async () => {
    const checkpoint = randomUUID();
    await saveWorkspaceCheckpoint({ id: checkpoint, agentId: 'owner', scopeId: 'original-allowance', workspaceRoot: project,
      workspaceRelativePath: '.', createdAt: new Date().toISOString(), totalBytes: 0, files: new Map() });
    saveBuildScope(checkpoint, 'original-allowance', project, { objective: 'Review usability', criteria: 'I can read the controls at 200% zoom.', sourceFiles: [], outputs: [] });
    await manager.startTask('review-task', { prompt: 'Review usability', workingDirectory: project,
      buildMode: true, buildBudgetScopeId: 'original-allowance', buildBaselineId: checkpoint }, callbacks);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    stop(0);
    await vi.waitFor(() => expect(callbacks.onComplete).toHaveBeenCalledOnce());
    expect(callbacks.onComplete.mock.calls[0][0]).toMatchObject({ status: 'interrupted', buildReview: {
      status: 'pending', criterion: 'I can read the controls at 200% zoom.', checkpoint, id: expect.any(String),
    } });
  });

  it('holds back success, repairs just the unfinished output once under the original allowance, and verifies again', async () => {
    await start();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await fs.writeFile(path.join(project, 'one.txt'), 'done');
    stop(0);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(callbacks.onComplete).not.toHaveBeenCalled();
    expect(calls[1].config).toMatchObject({ taskId: 'task-a', buildBudgetScopeId: 'original-allowance', sessionId: 'same-session' });
    expect(calls[1].config.prompt).toContain('two.txt');
    expect(calls[1].config.prompt).not.toContain('one.txt');
    await fs.writeFile(path.join(project, 'two.txt'), 'also done');
    stop(1);
    await vi.waitFor(() => expect(callbacks.onComplete).toHaveBeenCalledOnce());
    expect(callbacks.onComplete.mock.calls[0][0]).toMatchObject({ status: 'success', buildDeliverableChecks: [
      { path: 'one.txt', passed: true }, { path: 'two.txt', passed: true },
    ] });
  });

  it('pauses with the individual failures when the bounded repair does not finish', async () => {
    await start();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    stop(0);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    stop(1);
    await vi.waitFor(() => expect(callbacks.onComplete).toHaveBeenCalledOnce());
    expect(calls).toHaveLength(2);
    expect(callbacks.onComplete.mock.calls[0][0]).toMatchObject({ status: 'interrupted', error: expect.stringContaining('two.txt') });
  });

  it('does not present a repair budget pause as zero dispatched requests for the full turn', async () => {
    await start();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    stop(0);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1].events.emit('complete', { status: 'interrupted', buildNoRequestsDispatched: true, error: 'Budget paused' });
    expect(callbacks.onComplete.mock.calls[0][0]).toMatchObject({ status: 'interrupted', error: 'Budget paused', buildNoRequestsDispatched: undefined });
  });

  it('never sends a conflicting create request to the model and does not apply Build rules to Chat', async () => {
    await fs.writeFile(path.join(project, 'one.txt'), 'user file');
    await start();
    await vi.waitFor(() => expect(callbacks.onComplete).toHaveBeenCalledOnce());
    expect(calls).toHaveLength(0);
    expect(callbacks.onComplete.mock.calls[0][0].buildNoRequestsDispatched).toBe(true);
    await manager.startTask('chat', { prompt: 'Describe a file', workingDirectory: project }, callbacks);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    stop(0);
    expect(callbacks.onComplete.mock.calls[1][0]).toEqual({ status: 'success', sessionId: 'same-session' });
  });
});
