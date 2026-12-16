import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BuildScopeRecord, TaskConfig } from '@accomplish/shared';
import { getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint } from './workspace-checkpoint';

import { snapshot, type Boundary, type Snapshot } from '../../opencode/edit-boundary';
export { inspectEditBoundary } from '../../opencode/edit-boundary';

export async function prepareEditBoundary(config: TaskConfig, existingOnly = false): Promise<Boundary | undefined> {
  if (!config.buildMode || config.privacyMode === 'incognito' || config.parentTaskId || !config.buildBaselineId ||
    !sharedWorkspaceCheckpoint(config.buildBaselineId, config.buildBudgetScopeId, config.workingDirectory)) return;
  const dir = getWorkspaceCheckpointDirectory(config.buildBaselineId);
  let scope: BuildScopeRecord;
  try { scope = JSON.parse(await fs.readFile(path.join(dir, 'task-scope.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (!Array.isArray(scope.editPaths)) return;
  const root = await fs.realpath(config.workingDirectory!);
  const file = path.join(dir, 'edit-boundary-baseline.json');
  let before: Snapshot;
  try { before = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (existingOnly || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    before = await snapshot(root, dir);
    await fs.writeFile(file, JSON.stringify(before), { mode: 0o600, flag: 'wx', flush: true });
  }
  return { dir, root, edits: scope.editPaths, before };
}
