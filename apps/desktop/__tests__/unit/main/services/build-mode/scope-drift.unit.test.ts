import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordBuildScopeAmendment, saveBuildScope } from '@main/services/build-mode/task-scope';
import { prepareEditBoundary, inspectEditBoundary } from '@main/services/build-mode/scope-drift';
import { getWorkspaceCheckpointDirectory, saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';
import checkpointPlugin from '@main/opencode/checkpoint-plugin';

const state = vi.hoisted(() => ({ profile: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.profile } }));
let workspace: string, checkpoint: string;
beforeEach(async () => {
  state.profile = await fs.mkdtemp(path.join(os.tmpdir(), 'build-scope-drift-'));
  workspace = path.join(state.profile, 'project'); await fs.mkdir(workspace);
  checkpoint = randomUUID();
  await saveWorkspaceCheckpoint({ id: checkpoint, agentId: 'owner', scopeId: 'scope', workspaceRoot: workspace,
    workspaceRelativePath: '.', createdAt: new Date().toISOString(), files: new Map(), totalBytes: 0 });
  saveBuildScope(checkpoint, 'scope', workspace, { objective: 'Write the current report', sourceFiles: [],
    outputs: ['report.md'], editPaths: ['report.md'] });
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
  vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR', getWorkspaceCheckpointDirectory(checkpoint));
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(state.profile, {recursive: true, force: true}); });

it('holds exact edit and rename targets before writing, including moves to another same-named file', async () => {
  const hook = (await checkpointPlugin({directory: workspace}))['tool.execute.before']!;
  await expect(hook({ tool: 'write', callID: 'valid' }, {args: {filePath: 'report.md', content: 'v1'}})).resolves.toBeUndefined();
  await expect(hook({ tool: 'write', callID: 'other' }, {args: {filePath: 'archive/report.md', content: 'v1'}})).rejects.toThrow(/held this action/);
  await expect(hook({ tool: 'apply_patch', callID: 'move' }, {args: {
    patchText: '*** Begin Patch\n*** Update File: report.md\n*** Move to: archive/report.md\n@@\n before\n*** End Patch',
  }})).rejects.toThrow(/held this action/);
  recordBuildScopeAmendment(checkpoint, 'scope', workspace, 'Allow edit: archive/report.md');
  await expect(hook({ tool: 'write', callID: 'approved' }, {args: {filePath: 'archive/report.md', content: 'v2'}})).resolves.toBeUndefined();
});

it('surfaces unrelated shell edits after restart and binds owner acceptance to the reviewed revision', async () => {
  const config = { prompt: 'Report', buildMode: true, buildBudgetScopeId: 'scope', buildBaselineId: checkpoint, workingDirectory: workspace };
  await prepareEditBoundary(config);
  const restored = (await prepareEditBoundary(config, true))!;
  await fs.writeFile(path.join(workspace, 'report.md'), 'requested');
  expect(await inspectEditBoundary(restored)).toBeUndefined();
  await fs.writeFile(path.join(workspace, '.config'), 'other activity');
  const unexpected = await inspectEditBoundary(restored);
  expect(unexpected?.explanation).toMatch(/\.config/);
  await fs.writeFile(path.join(workspace, '.config'), 'different activity');
  expect((await inspectEditBoundary(restored))?.fingerprint).not.toEqual(unexpected?.fingerprint);
  recordBuildScopeAmendment(checkpoint, 'scope', workspace, 'Allow edit: .config');
  expect(await inspectEditBoundary(restored)).toBeUndefined();
});
