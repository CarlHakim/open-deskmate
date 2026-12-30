import { test, expect } from '../fixtures';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { webProfiles } from '../../../../packages/shared/src/types/desk-web';

async function request(browser: Page, op: string, input: Record<string, unknown>, id = randomUUID()) {
  return browser.evaluate(
    async (payload) => {
      const response = await fetch('/web/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-ODM-Web': '1' },
        body: JSON.stringify(payload),
      });
      return { status: response.status, data: await response.json() };
    },
    { op, input, id }
  );
}

test('two isolated web clients share the Windows host, respect grants and preserve a conflicting file', async ({
  window,
  electronApp,
}) => {
  test.setTimeout(150000);
  const admin = (input: Record<string, unknown>) =>
    window.evaluate((value) => window.accomplish.webAdmin(value), input);
  const { status } = await window.evaluate(() => window.accomplish.getGatewayConfig());
  const url = status.localUrl;
  // Never run against a concurrently installed app.
  expect(new URL(url).hostname).toBe('127.0.0.1');
  expect(new URL(url).port).not.toBe('18888');
  expect(await (await fetch(url + '/web/')).status).toBe(403);
  const before = await (await fetch(url + '/')).text();
  expect(before).toContain('WebChat');
  await admin({ op: 'enable' });
  expect((await fetch(url + '/tasks', { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status).toBe(401);
  expect((await fetch(url + '/web/classic/tasks')).status).toBe(403);
  const diagnostics = await window.evaluate(() => window.accomplish.getGatewayConfig());
  expect(diagnostics.status.listening).toBe(true);
  expect(diagnostics.status.bindHost).toBe('127.0.0.1');
  expect(diagnostics.status.securityEvents).toContainEqual(
    expect.objectContaining({ title: 'Gateway request denied' })
  );
  const errors: string[] = [];
  async function pair(name: string, width: number, height: number, build: boolean) {
    const { code } = await admin({ op: 'code' });
    const created = electronApp.waitForEvent('window');
    await electronApp.evaluate(
      ({ BrowserWindow }, { name, width, height, url }) => {
        const view = new BrowserWindow({
          width,
          height,
          show: false,
          useContentSize: true,
          webPreferences: {
            partition: 'pair-' + name,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            backgroundThrottling: false,
          },
        });
        void view.loadURL(url + '/web/');
      },
      { name, width, height, url }
    );
    const page = await created;
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.getByLabel('Device name').fill(name);
    await page.getByLabel('One-time code').fill(code);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Confirm on your PC')).toBeVisible();
    expect((await request(page, 'catalog', {})).status).toBe(401);
    const { pending } = await admin({ op: 'status' });
    await expect(page.getByText(pending.check)).toBeVisible();
    await admin({
      op: 'approve',
      id: pending.id,
      profile: build ? 'Build' : 'Monitor',
      projects: ['*'],
      grants: build ? ['build', 'files', 'edit', 'chat', 'upload', 'history', 'approve'] : [],
    });
    await expect(page.getByTestId('web-composer')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('combobox', { name: 'Select agent' })).toBeEnabled();
    expect(await page.evaluate(() => typeof window.accomplish)).toBe('undefined');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    return { page, id: pending.id };
  }
  const first = await pair('Phone', 390, 844, true);
  const second = await pair('Tablet', 820, 1080, false);
  const phone = first.page,
    tablet = second.page;
  expect(
    await tablet.evaluate(async () =>
      Promise.all(
        ['/tasks', '/web/classic/tasks', '/nodes/../tasks'].map(
          async (path) => (await fetch(path, { headers: { 'X-ODM-Web': '1' } })).status
        )
      )
    )
  ).toEqual([401, 403, 401]);
  await expect(tablet.getByTestId('web-composer')).not.toBeEditable();
  expect((await request(tablet, 'newProject', { name: 'Blocked' })).status).toBe(400);
  const catalog = await request(phone, 'catalog', {});
  expect(catalog.status).toBe(200);
  const agentId = catalog.data.agents[0].id;
  await phone.locator('.od-switch button').last().click();
  await expect(phone.getByLabel('Build prompt')).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await phone.locator('.od-switch button').first().click();
  const message = '__e2e_success__ ' + 'history '.repeat(1250) + 'final marker';
  const action = randomUUID();
  const started = Date.now();
  const submitted = await request(phone, 'task.start', { agentId, prompt: message }, action);
  expect(submitted.status, JSON.stringify(submitted.data)).toBe(200);
  const chat = { id: submitted.data.taskId };
  await expect
    .poll(async () => {
      const { task } = (await request(tablet, 'read', { taskId: chat.id })).data;
      return task?.messages.some((entry: { type: string }) => entry.type === 'assistant');
    })
    .toBe(true);
  console.log('Mock dispatch to first observed assistant message on second client, ms', Date.now() - started);
  await phone.reload();
  await expect(phone.getByTestId('web-composer')).toBeVisible();
  expect((await request(phone, 'task.start', { agentId, prompt: message }, action)).data.taskId).toBe(chat.id);
  await expect
    .poll(async () =>
      (await request(phone, 'read', { taskId: chat.id })).data.task?.prompt?.endsWith('final marker')
    )
    .toBe(true);
  expect(
    (await request(tablet, 'history', { agentId })).data.find((row: { id: string }) => row.id === chat.id).messages
  ).toHaveLength(0);
  const privateTask = await window.evaluate(
    (agentId) =>
      window.accomplish.startTask({ agentId, prompt: '__e2e_success__ private', privacyMode: 'incognito' }),
    agentId
  );
  expect((await request(phone, 'read', { taskId: privateTask.id })).status).toBe(400);
  expect(JSON.stringify((await request(tablet, 'history', { agentId })).data)).not.toContain(privateTask.id);
  const ownPrivate = await request(phone, 'task.start', {
    agentId,
    prompt: '__e2e_success__ private in browser',
    privacyMode: 'incognito',
  });
  expect(ownPrivate.status).toBe(200);
  expect((await request(phone, 'read', { taskId: ownPrivate.data.taskId })).status).toBe(200);
  expect((await request(tablet, 'read', { taskId: ownPrivate.data.taskId })).status).toBe(400);
  expect(JSON.stringify((await request(phone, 'history', { agentId })).data)).not.toContain(ownPrivate.data.taskId);
  expect((await request(tablet, 'search', { agentId, query: 'final marker' })).status).toBe(400);
  expect((await request(phone, 'search', { agentId, query: 'final marker' })).data.results[0].taskId).toBe(chat.id);
  expect((await request(phone, 'search', { agentId, query: 'private in browser' })).data.results).toEqual([]);
  expect((await request(tablet, 'media', { taskId: ownPrivate.data.taskId, messageId: '1' })).status).toBe(400);
  const id = randomUUID();
  await expect
    .poll(async () => (await request(phone, 'read', { taskId: chat.id })).data.task?.status)
    .toBe('completed');
  const messageId = (await request(phone, 'read', { taskId: chat.id })).data.task.messages.find(
    (entry: { type: string }) => entry.type === 'assistant'
  ).id;
  const source = JSON.stringify({
    type: 'chart',
    chartType: 'bar',
    labels: ['Mon', 'Tue', 'Wed'],
    values: [12, 19, 15],
    notes: 'large chart '.repeat(38000),
  });
  const data = { agentId, name: 'Chart project', taskId: chat.id, messageId, source, language: 'json' };
  expect((await request(phone, 'newProject', { ...data, messageId: 'missing' })).status).toBe(400);
  const created = await request(phone, 'newProject', data, id);
  expect(created.status, JSON.stringify(created.data)).toBe(200);
  const project = created.data.id;
  expect(created.data.staged).toBeTruthy();
  expect(created.data.stagedFiles).toHaveLength(1);
  expect(created.data.prompt.length).toBeLessThan(1000);
  expect((await request(phone, 'newProject', data, id)).data.id).toBe(project);
  expect((await request(phone, 'newProject', data)).status).toBe(400);
  expect((await request(phone, 'newProject', { ...data, name: '../outside' })).status).toBe(400);
  expect((await request(tablet, 'tools.tree', { project })).status).toBe(400);
  const file = { project, path: 'app.txt' };
  expect((await request(phone, 'tools.create', file)).status).toBe(200);
  const previous = await request(phone, 'tools.read', file);
  const save = { ...file, version: previous.data.version, text: 'Keep this version' };
  expect((await request(phone, 'tools.save', save)).data.conflict).toBe(false);
  expect((await request(phone, 'tools.save', { ...save, text: 'Different draft' })).data.conflict).toBe(true);
  expect((await request(phone, 'tools.read', file)).data.text).toBe(save.text);
  const scope = await request(phone, 'task.start', {
    agentId,
    buildMode: true,
    projectId: project,
    prompt: 'Improve this app',
  });
  expect(scope.status, JSON.stringify(scope.data)).toBe(200);
  expect(scope.data.plan).toBeDefined();
  const buildInput = {
    agentId,
    buildMode: true,
    projectId: project,
    prompt: '__e2e_success__ Improve this app',
    staged: created.data.staged,
    approved: { change: 'Update app.txt', check: 'Read the updated file', files: ['app.txt'] },
  };
  const buildId = randomUUID();
  const { data: offer } = await request(phone, 'task.start', { ...buildInput, sharePlan: true }, buildId);
  expect(offer.reviewId).toBeTruthy();
  const decision = { id: offer.reviewId, confirm: true };
  expect((await request(tablet, 'scope.read', decision)).status).toBe(400);
  expect((await request(tablet, 'scope.run', decision)).status).toBe(400);
  expect((await admin({ op: 'status' })).plans).toEqual([
    expect.objectContaining({
      id: offer.reviewId,
      prompt: buildInput.prompt,
      stagedFiles: created.data.stagedFiles,
    }),
  ]);
  await admin({
    op: 'update',
    id: second.id,
    profile: 'Build',
    grants: [...webProfiles.Build, 'approve'],
    projects: [project],
  });
  // This device has one project, no unrestricted access, and no shell.
  const reviewResult = await request(tablet, 'tools.projectChecks', { project });
  expect(reviewResult.status, JSON.stringify(reviewResult.data)).toBe(200);
  expect(reviewResult.data.checked).toBeGreaterThan(0);
  expect((await request(tablet, 'tools.projectGit', { project })).status).toBe(200);
  expect((await request(tablet, 'tools.projectSummary', { project })).status).toBe(200);
  expect((await request(tablet, 'tools.projectChecks', { project: 'unshared' })).status).toBe(400);
  for (const op of ['tools.terminals', 'tools.git', 'tools.runChecks', 'tools.start']) {
    expect((await request(tablet, op, { project })).status).toBe(400);
  }
  await tablet.getByRole('button', { name: 'Build plan awaiting review' }).click();
  const review = tablet.getByRole('dialog', { name: 'Shared Build plans' });
  await review.getByRole('button', { name: /Chart project/ }).click();
  await expect(review.getByText('Update app.txt', { exact: false }).first()).toBeVisible();
  // Let the PC receive the real approval, then lose only the response. The
  // browser must look up the accepted action rather than submit it again.
  await tablet.evaluate(() => {
    const fetch = window.fetch;
    const trace = { starts: [] as string[], receipts: [] as string[] };
    Object.assign(window, { lostApproval: trace });
    window.fetch = async (...args) => {
      const payload = args[0] === '/web/request' ? JSON.parse(String(args[1]?.body)) : {};
      if (payload.op === 'scope.run') {
        trace.starts.push(payload.id);
        const result = await fetch.apply(window, args);
        await result.text();
        throw new TypeError('Connection dropped after the PC accepted approval');
      }
      if (payload.op === 'action.result') {
        trace.receipts.push(payload.input.actionId);
        window.fetch = fetch;
      }
      return fetch.apply(window, args);
    };
  });
  await review.getByRole('button', { name: 'Approve and run' }).click();
  await expect(review).not.toBeVisible();
  const trace = await tablet.evaluate(
    () =>
      (
        window as unknown as {
          lostApproval: { starts: string[]; receipts: string[] };
        }
      ).lostApproval
  );
  expect(trace.starts).toHaveLength(1);
  expect(trace.receipts).toEqual(trace.starts);
  const decisionId = trace.starts[0] as ReturnType<typeof randomUUID>;
  const buildRun = await request(tablet, 'action.result', { actionId: decisionId });
  expect((await request(phone, 'action.result', { actionId: decisionId })).status).toBe(409);
  expect(buildRun.status, JSON.stringify(buildRun.data)).toBe(200);
  expect((await request(tablet, 'scope.run', decision, decisionId)).data.taskId).toBe(buildRun.data.taskId);
  expect((await request(phone, 'scope.run', decision)).status).toBe(400);
  expect((await request(phone, 'scope.result', decision)).data.taskId).toBe(buildRun.data.taskId);
  expect((await admin({ op: 'status' })).plans).toHaveLength(0);
  await admin({ op: 'update', id: second.id, profile: 'Monitor', grants: [], projects: ['*'] });
  expect((await request(tablet, 'action.result', { actionId: decisionId })).status).toBe(409);
  await expect
    .poll(async () => (await request(tablet, 'read', { taskId: buildRun.data.taskId })).data.task?.status)
    .toBe('completed');
  await expect
    .poll(async () =>
      window.evaluate(async (agentId) => {
        const { sessions } = await window.accomplish.listBuildTaskHistorySessions({ agentId });
        return sessions
          .filter((s) => s.workspaceRelativePath === 'Chart project')
          .map((s) => [s.runCount, s.latestRunStatus]);
      }, agentId)
    )
    .toEqual([[1, 'completed']]);
  const draft = { taskId: chat.id, text: 'Draft from phone', version: 0 };
  expect((await request(phone, 'saveDraft', draft)).data.version).toBe(1);
  expect((await request(phone, 'saveDraft', { ...draft, text: 'Stale' })).status).toBe(400);
  const usageProjectId = (await request(phone, 'work.create', { name: 'Web review' })).data.id;
  expect((await request(phone, 'work.budget', { projectId: usageProjectId })).data.statuses).toEqual([]);
  for (const period of ['day', 'week', 'month']) {
    expect((await request(tablet, 'usage', { period })).status).toBe(200);
  }
  const folder = (
    await request(phone, 'folder.create', { name: 'Design', agentId, icon: 'Star', color: '#abcdef' })
  ).data;
  const target = { folderId: folder.id, agentId, version: folder.version };
  expect((await request(tablet, 'folder.delete', { ...target, confirm: true })).status).toBe(400);
  const changed = await request(phone, 'folder.update', { ...target, name: 'Review' });
  expect(changed.data.name).toBe('Review');
  expect((await request(phone, 'folder.delete', { ...target, confirm: true })).status).toBe(400);
  expect(
    (await request(phone, 'folder.delete', { ...target, version: changed.data.version, confirm: true })).status
  ).toBe(200);
  const itemId = (await request(phone, 'work.add', { usageProjectId, title: 'Review chart' })).data.id;
  expect(itemId).toBeTruthy();
  const item = { id: itemId, usageProjectId };
  expect((await request(phone, 'work.read', item)).status).toBe(400);
  expect((await request(phone, 'work.manage', { usageProjectId })).status).toBe(400);
  for (const op of ['queue.messages', 'queue.helpers']) {
    expect((await request(tablet, op, {})).status).toBe(400);
  }
  await admin({ op: 'update', id: first.id, profile: 'Trusted', grants: webProfiles.Trusted, projects: ['*'] });
  await expect.poll(async () => (await request(phone, 'work.read', item)).data.title).toBe('Review chart');
  const fields = (await request(phone, 'work.read', item)).data;
  expect((await request(phone, 'work.update', { ...item, ...fields, title: 'Ready for review' })).status).toBe(200);
  expect((await request(phone, 'work.update', { ...item, ...fields, title: 'Stale' })).status).toBe(400);
  expect((await request(tablet, 'work.list', { usageProjectId })).data).toEqual([
    expect.objectContaining({ id: itemId, title: 'Ready for review' }),
  ]);
  const board = (await request(phone, 'work.manage', { usageProjectId, days: 7 })).data;
  expect(board.period.days).toBe(7);
  const rename = { usageProjectId, version: board.version, action: 'rename', name: 'Chart review', confirm: true };
  expect((await request(phone, 'work.change', rename)).status).toBe(200);
  expect((await request(phone, 'work.change', { ...rename, name: 'Stale rename' })).status).toBe(400);
  expect((await request(tablet, 'catalog', {})).data.boards).toContainEqual({
    id: usageProjectId,
    name: 'Chart review',
  });
  for (const op of ['queue.messages', 'queue.helpers']) {
    expect((await request(phone, op, {})).data).toEqual([]);
  }
  const legacy = await phone.evaluate(async () => {
    const r = await fetch('/web/classic/tasks', { headers: { 'X-ODM-Web': '1' } });
    return { status: r.status, text: await r.text() };
  });
  expect(legacy.status).toBe(200);
  expect(legacy.text).toContain(chat.id);
  const summary = await request(phone, 'history', { agentId });
  expect(summary.data.filter((t: { id: string }) => t.id === chat.id)).toHaveLength(1);
  const compactBytes = Buffer.byteLength(JSON.stringify(summary.data));
  const classicBytes = Buffer.byteLength(legacy.text);
  console.log('Task list JSON for the same fixture, classic and paired bytes', classicBytes, compactBytes);
  expect(compactBytes).toBeLessThan(classicBytes);
  expect(legacy.text).not.toContain(privateTask.id);
  expect(legacy.text).not.toContain(ownPrivate.data.taskId);
  // Changing the submitter's grants above invalidated its previous handoff.
  const stale = await request(phone, 'task.start', { ...buildInput, sharePlan: true });
  expect(stale.status).toBe(400);
  expect(stale.data.error).toContain('staged answer is unavailable');
  expect((await admin({ op: 'status' })).plans).toHaveLength(0);
  const local = (
    await request(phone, 'task.start', {
      ...buildInput,
      staged: undefined,
      sharePlan: true,
      prompt: '__e2e_success__ PC approval',
    })
  ).data;
  expect(local.reviewId).toBeTruthy();
  const pcApproved = await admin({ op: 'runPlan', id: local.reviewId });
  expect(pcApproved.startedTaskId).toBeTruthy();
  await expect
    .poll(async () => (await request(phone, 'read', { taskId: pcApproved.startedTaskId })).data.task?.status)
    .toBe('completed');
  expect((await request(phone, 'scope.run', { id: local.reviewId, confirm: true })).status).toBe(400);
  await expect(phone.getByTestId('web-composer')).toBeVisible();
  await admin({ op: 'revoke', id: first.id });
  await expect(phone.getByText('Pair this device')).toBeVisible();
  expect((await request(phone, 'catalog', {})).status).toBe(401);
  expect((await request(tablet, 'catalog', {})).status).toBe(200);
  await admin({ op: 'disable' });
  expect((await fetch(url + '/web/')).status).toBe(403);
  expect((await fetch(url + '/tasks')).status).toBe(200);
  expect(await (await fetch(url + '/')).text()).toBe(before);
  expect(errors).toEqual([]);
});
