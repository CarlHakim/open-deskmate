import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Task } from '@accomplish/shared';
import { buildAnswerDigest } from '@main/services/build-mode/task-scope';
import { prepareBuildDeliverables, verifyBuildDeliverables } from '@main/services/build-mode/deliverable-contract';
import { saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';
import { decideBuildReview } from '@main/services/build-mode/task-review';

const state = vi.hoisted(() => ({ profile: '', task: undefined as Task | undefined }));
vi.mock('electron', () => ({ app: { getPath: () => state.profile } }));
vi.mock('@main/store/taskHistory', () => ({
  getTask: () => state.task,
  updateTaskStatus: (_id: string, status: Task['status'], _at: string, result: Task['result']) => Object.assign(state.task!, { status, result }),
}));
vi.mock('@main/store/buildTaskHistory', () => ({ getBuildTaskSession: () => null, updateBuildTaskSession: vi.fn() }));
beforeEach(async () => {
  state.profile = await fs.mkdtemp(path.join(os.tmpdir(), 'build-manual-review-'));
  const project = path.join(state.profile, 'app');
  await fs.mkdir(project);
  const id = randomUUID();
  await saveWorkspaceCheckpoint({ id, agentId: 'owner', scopeId: 'budget', workspaceRoot: project,
    workspaceRelativePath: 'app', createdAt: new Date().toISOString(), totalBytes: 0, files: new Map() });
  const messages: Task['messages'] = [{ id: 'm', timestamp: new Date().toISOString(), type: 'assistant', content: 'The result for review.' }];
  state.task = { id: 't', status: 'interrupted', agentId: 'owner', prompt: 'Build something', messages, createdAt: new Date().toISOString(),
    buildMode: true, workingDirectory: project, buildBaselineId: id, buildBudgetScopeId: 'budget',
    result: { status: 'interrupted', buildReview: { checkpoint: id, criterion: 'Readable at 200% zoom', status: 'pending', id: 'review', answerDigest: buildAnswerDigest(messages) } } };
});
afterEach(async () => { await fs.rm(state.profile, { recursive: true, force: true }); });
it('allows a single owner decision for the reviewed answer, with no model request or file requirement', async () => {
  await expect(decideBuildReview('other', 't', 'review', true, '')).rejects.toThrow('no longer pending');
  await expect(decideBuildReview('owner', 't', 'older-review', true, '')).rejects.toThrow('no longer pending');
  const result = await decideBuildReview('owner', 't', 'review', true, '');
  expect(result).toMatchObject({ status: 'completed', result: { status: 'success', buildReview: { status: 'accepted' } } });
  await expect(decideBuildReview('owner', 't', 'review', false, '')).rejects.toThrow('no longer pending');
});
it('rejects a stale file proof and preserves requested changes for a bounded continuation', async () => {
  const task = state.task!;
  task.buildDeliverables = [{ path: 'output.txt', operation: 'create' }];
  const contract = await prepareBuildDeliverables(task);
  const file = path.join(task.workingDirectory!, 'output.txt');
  await fs.writeFile(file, 'first');
  task.result!.buildDeliverableChecks = (await verifyBuildDeliverables(contract!, { status: 'success' })).buildDeliverableChecks;
  await fs.writeFile(file, 'second');
  await expect(decideBuildReview('owner', 't', 'review', true, '')).rejects.toThrow('output changed');
  expect((await decideBuildReview('owner', 't', 'review', false, 'Recheck the changed file.')).result?.buildReview)
    .toMatchObject({ status: 'changes_requested', feedback: 'Recheck the changed file.' });
});
