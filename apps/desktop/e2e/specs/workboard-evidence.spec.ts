import { expect, test } from '../fixtures';

test('a saved Workboard card opens its recorded test and its linked review in Electron', async ({ window, electronApp }) => {
  const { projectId, itemId } = await window.evaluate(async () => {
    const api = window.accomplish;
    const project = await api.createUsageProject({ name: 'Release project' });
    const review = await api.createUsageProjectWorkItem({ usageProjectId: project.id, title: 'Review upgrade results' });
    const session = await api.createBuildTaskHistorySession({
      agentId: 'main', title: 'Upgrade checks', titleSourcePrompt: 'Upgrade checks', goalPrompt: 'Run tests', workspaceRelativePath: '.', usageProjectId: project.id,
    });
    const now = new Date().toISOString();
    await api.updateBuildTaskHistorySession({ sessionId: session.id, latestQualityCheckRun: {
      id: 'release-fixture-run', agentId: 'main', workspaceRoot: '.', workspaceRelativePath: '.', status: 'success',
      startedAt: now, completedAt: now, checks: [{ kind: 'test', label: 'Upgrade', status: 'success', summary: '3 migration checks passed', command: 'pnpm test' }],
    } });
    const [result] = await api.listWorkboardBuildTestResults(project.id);
    const item = await api.createUsageProjectWorkItem({ usageProjectId: project.id, title: 'Verify the upgrade', acceptanceCriteria: [
      { id: 'c1', text: 'Migration tests pass', evidence: result },
      { id: 'c2', text: 'Reviewer signs off', evidence: { kind: 'workboard', itemId: review.id } },
    ] });
    const done = (await api.listUsageProjectKanbanColumns({ projectId: project.id })).find(column => column.doneState)!;
    await api.updateUsageProjectWorkItem(item.id, { statusId: done.id });
    return { projectId: project.id, itemId: item.id };
  });
  await window.evaluate(({ projectId, itemId }) => { window.location.hash = `/workboard/${projectId}/${itemId}`; }, { projectId, itemId });
  await expect(window.getByRole('heading', { name: 'Verify the upgrade' })).toBeVisible();
  await window.getByText(/^Passed · Upgrade checks/).click();
  await expect(window.getByText('3 migration checks passed')).toBeVisible();
  const nextWindow = electronApp.waitForEvent('window');
  await window.getByRole('button', { name: 'Open review · Review upgrade results' }).click();
  await expect((await nextWindow).getByRole('heading', { name: 'Review upgrade results' })).toBeVisible();
});
