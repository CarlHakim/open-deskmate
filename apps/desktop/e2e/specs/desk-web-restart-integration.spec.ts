import { _electron as electron, expect, request, test, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webProfiles } from '../../../../packages/shared/src/types/desk-web';

// Exercise the real persistent action ledger and the installed application's
// profile format without relying on an existing Windows user profile.
test('a PC restart preserves ordinary work, refuses a repeated action and respects rollback', async () => {
  test.setTimeout(180000);
  const dir = await mkdtemp(join(tmpdir(), 'odm-restart-'));
  const profile = join(dir, 'profile');
  const workspace = join(dir, 'workspace');
  const main = fileURLToPath(new URL('../../dist-electron/main/index.js', import.meta.url));
  const action = randomUUID();
  const prompt = '__e2e_success__ ' + randomUUID();
  let browser: Awaited<ReturnType<APIRequestContext['storageState']>> | undefined;
  let taskId = '';
  let privateId = '';
  let agentId = '';
  let device = '';
  let messages: unknown;
  const file = join(workspace, 'draft.txt');
  try {
    await mkdir(workspace);
    await writeFile(file, 'Keep these unsaved project edits');
    for (const phase of ['seed', 'enable', 'reopen', 'fallback']) {
      const host = await electron.launch({
        args: [main, '--e2e-skip-auth', '--e2e-mock-tasks', '--user-data-dir=' + profile],
        env: {
          ...process.env,
          CLEAN_START: '0',
          NODE_ENV: 'test',
          E2E_SKIP_AUTH: '1',
          E2E_MOCK_TASK_EVENTS: '1',
          USERPROFILE: dir,
          HOME: dir,
          APPDATA: join(dir, 'roaming'),
          LOCALAPPDATA: join(dir, 'local'),
        },
      });
      try {
        expect(await host.evaluate(({ app }) => app.getPath('userData'))).toBe(resolve(profile));
        const pc = await host.firstWindow();
        await pc.waitForFunction(() => !!window.accomplish && !!document.querySelector('#root')?.childElementCount);
        const { status } = await pc.evaluate(() => window.accomplish.getGatewayConfig());
        const origin = new URL(status.localUrl).origin;
        expect(new URL(origin).hostname).toBe('127.0.0.1');
        expect(new URL(origin).port).not.toBe('18888');
        const client = await request.newContext({
          baseURL: origin,
          storageState: browser,
          extraHTTPHeaders: { Origin: origin, 'X-ODM-Web': '1' },
        });
        const call = (op: string, input: Record<string, unknown>, id = randomUUID()) =>
          client.post('/web/request', { data: { op, input, id } });
        try {
          const admin = () => pc.evaluate(() => window.accomplish.webAdmin({ op: 'status' }));
          expect((await admin()).enabled).toBe(phase === 'reopen');
          if (phase === 'seed') {
            expect((await client.get('/web/')).status()).toBe(403);
            await pc.evaluate(async (root) => {
              await window.accomplish.setDebugMode(true);
              await window.accomplish.setWorkspaceRoot(root);
              await window.accomplish.upsertSavedPrompt({ title: 'Review', content: 'Inspect project edits' });
            }, workspace);
            continue;
          }
          const saved = await pc.evaluate(async () => ({
            debug: await window.accomplish.getDebugMode(),
            workspace: (await window.accomplish.getAppSettings()).workspaceRoot,
            prompts: (await window.accomplish.listSavedPrompts()).map((p) => p.content),
          }));
          expect(saved.debug).toBe(true);
          expect(saved.workspace).toBe(workspace);
          expect(saved.prompts).toContain('Inspect project edits');
          expect(await readFile(file, 'utf8')).toBe('Keep these unsaved project edits');
          if (phase === 'enable') {
            await pc.evaluate(() => window.accomplish.webAdmin({ op: 'enable' }));
            const { code } = await pc.evaluate(() => window.accomplish.webAdmin({ op: 'code' }));
            const pair = await client.post('/web/pair', { data: { input: { name: 'Restart fixture', code } } });
            expect(pair.ok()).toBe(true);
            const pending = (await admin()).pending!;
            expect((await pair.json()).check).toBe(pending.check);
            device = pending.id;
            await pc.evaluate(
              ({ id, grants }) =>
                window.accomplish.webAdmin({
                  op: 'approve',
                  id,
                  profile: 'Chat',
                  grants,
                  projects: [],
                }),
              { id: device, grants: webProfiles.Chat }
            );
            browser = await client.storageState();
            agentId = (await (await call('catalog', {})).json()).agents[0].id;
            const first = await call('task.start', { agentId, prompt }, action);
            expect(first.status()).toBe(200);
            taskId = (await first.json()).taskId;
            privateId = (
              await (
                await call('task.start', {
                  agentId,
                  prompt: '__e2e_success__ private fixture',
                  privacyMode: 'incognito',
                })
              ).json()
            ).taskId;
            expect(privateId).toBeTruthy();
            for (const id of [taskId, privateId])
              await expect
                .poll(async () => (await (await call('read', { taskId: id })).json()).task?.status)
                .toBe('completed');
            messages = (await pc.evaluate((id) => window.accomplish.getTask(id), taskId))?.messages;
            expect(messages).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'assistant' })]));
            continue;
          }
          expect((await pc.evaluate((id) => window.accomplish.getTask(id), taskId))?.messages).toEqual(messages);
          if (phase === 'reopen') {
            const access = await (await client.post('/web/session', { data: {} })).json();
            expect(access).toMatchObject({ deviceId: device, grants: webProfiles.Chat });
            expect((await call('task.start', { agentId, prompt }, action)).status()).toBe(409);
            const history = await (await call('history', { agentId })).json();
            expect(history.filter((t: { id: string }) => t.id === taskId)).toHaveLength(1);
            expect(history.some((t: { id: string }) => t.id === privateId)).toBe(false);
            expect((await call('read', { taskId: privateId })).status()).toBe(400);
            await pc.evaluate(() => window.accomplish.webAdmin({ op: 'disable' }));
          } else {
            expect((await client.get('/web/')).status()).toBe(403);
            expect(await (await client.get('/')).text()).toContain('WebChat');
            await pc.evaluate(() => window.accomplish.webAdmin({ op: 'enable' }));
            expect((await client.post('/web/session', { data: {} })).status()).toBe(401);
            expect((await admin()).devices).toHaveLength(0);
          }
        } finally {
          await client.dispose();
        }
      } finally {
        await host.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
