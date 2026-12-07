import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '../fixtures';

test('a saved Workboard card opens its recorded test and its linked review in Electron', async ({ window, electronApp }) => {
  const agentId = 'e2e-workboard-' + randomUUID();
  const { workspaceRoot } = await window.evaluate(agentId => window.accomplish.getBuildWorkspaceRoot({ agentId }), agentId);
  expect(path.basename(workspaceRoot)).toBe(agentId);
  const repo = await mkdtemp(path.join(workspaceRoot, 'upgrade-'));
  try {
    await writeFile(path.join(repo, 'upgrade.json'), JSON.stringify({ version: 2, count: 3, enabled: true }));
    await writeFile(path.join(repo, 'upgrade.test.cjs'), [
      "const assert = require('node:assert/strict');",
      "const test = require('node:test');",
      "const upgrade = require('./upgrade.json');",
      "test('schema version', () => assert.equal(upgrade.version, 2));",
      "test('migration count', () => assert.equal(upgrade.count, 3));",
      "test('enabled flag', () => assert.equal(upgrade.enabled, true));",
    ].join('\n'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, windowsHide: true, encoding: 'utf8' }).trim();
    git('init', '--quiet', '--template=');
    git('add', '--', 'upgrade.json', 'upgrade.test.cjs');
    git('-c', 'user.name=Workboard fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=.git/disabled-hooks', 'commit', '--quiet', '-m', 'Commit upgrade fixture');
    const revision = git('rev-parse', 'HEAD');
    const workspaceRelativePath = path.basename(repo);
    const command = 'node --test --test-reporter=tap upgrade.test.cjs';
    const run = await window.evaluate(({ agentId, workspaceRelativePath, command }) => window.accomplish.runBuildQualityChecks({
      agentId, workspaceRelativePath, kinds: ['test'], commandOverrides: { test: command },
    }), { agentId, workspaceRelativePath, command });
    expect(run.status).toBe('success');
    expect(run.workspaceRevision).toBe(revision);
    expect(run.checks[0].output).toMatch(/# pass 3\b/);

    const { projectId, itemId, completedAt } = await window.evaluate(async ({ agentId, workspaceRelativePath, run }) => {
      const api = window.accomplish;
      const project = await api.createUsageProject({ name: 'Release project' });
      const done = (await api.listUsageProjectKanbanColumns({ projectId: project.id })).find(column => column.doneState);
      if (!done) throw new Error('The Release project has no completion column.');
      const review = await api.createUsageProjectWorkItem({ usageProjectId: project.id, title: 'Review upgrade results' });
      await api.updateUsageProjectWorkItem(review.id, { statusId: done.id });
      const session = await api.createBuildTaskHistorySession({
        agentId, title: 'Upgrade checks', titleSourcePrompt: 'Upgrade checks', goalPrompt: 'Run tests', workspaceRelativePath, usageProjectId: project.id,
      });
      await api.updateBuildTaskHistorySession({ sessionId: session.id, latestQualityCheckRun: run });
      const evidence = (await api.listWorkboardBuildTestResults(project.id)).find(result => result.runId === run.id && result.sessionId === session.id);
      if (!evidence || evidence.workspaceRevision !== run.workspaceRevision) throw new Error('The project did not record its test receipt.');
      const item = await api.createUsageProjectWorkItem({ usageProjectId: project.id, title: 'Verify the upgrade', acceptanceCriteria: [
        { id: 'c1', text: 'Migration tests pass', evidence },
        { id: 'c2', text: 'Reviewer signs off', evidence: { kind: 'workboard', itemId: review.id }, requiredReviewers: 2 },
      ] });
      const first = await api.updateUsageProjectWorkItem(item.id, {
        acceptanceCriteria: item.acceptanceCriteria!.map(criterion => ({ ...criterion, reviewRequest: { reviewer: 'Alex', verdict: 'pass' } })),
      });
      await api.updateUsageProjectWorkItem(item.id, {
        acceptanceCriteria: first.acceptanceCriteria!.map(criterion => criterion.id === 'c2'
          ? { ...criterion, reviewRequest: { reviewer: 'Robin', verdict: 'pass' } } : criterion),
      });
      const completed = await api.updateUsageProjectWorkItem(item.id, { statusId: done.id });
      return { projectId: project.id, itemId: item.id, completedAt: completed.completedAt };
    }, { agentId, workspaceRelativePath, run });

    expect(completedAt).toBeTruthy();
    await window.evaluate(({ projectId, itemId }) => { window.location.hash = '/workboard/' + projectId + '/' + itemId; }, { projectId, itemId });
    await expect(window.getByRole('heading', { name: 'Verify the upgrade' })).toBeVisible();
    await expect(window.getByText('Accepted by Alex', { exact: true })).toBeVisible();
    await expect(window.getByText('Accepted by Alex and Robin', { exact: true })).toBeVisible();
    await window.getByText(/^Passed · Upgrade checks/).click();
    await expect(window.getByText(command, { exact: true })).toBeVisible();
    await expect(window.getByText('Run ' + run.id, { exact: true })).toBeVisible();
    const nextWindow = electronApp.waitForEvent('window');
    await window.getByRole('button', { name: 'Open review · Review upgrade results' }).click();
    await expect((await nextWindow).getByRole('heading', { name: 'Review upgrade results' })).toBeVisible();
  } finally {
    await rm(repo, { recursive: true, force: true, maxRetries: 3 });
    await rmdir(workspaceRoot);
  }
});
