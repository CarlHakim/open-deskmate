import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { APP_CONNECTOR_EXTENSION_CATALOG, type AppConnectorExtensionId } from '@accomplish/shared';
import { validateAppConnectorArgs } from '@main/services/app-connector-catalog';
import { executeAppConnectorAction, testAppConnectorRuntime } from '@main/services/app-connector-runtimes';

const context = vi.hoisted(() => ({
  instanceId: 'primary',
  updatedAt: '2026-01-02',
  enabled: true,
  baseUrl: '',
  credential: 'example-fake-access-token',
  metadata: { webhook_url: 'https://example.test/hidden-token' },
}));
vi.mock('@main/store/appConnectorExtensions', async () => {
  const { APP_CONNECTOR_EXTENSION_CATALOG } = await import('@accomplish/shared');
  return {
    listAppConnectorExtensionDefinitions: () => APP_CONNECTOR_EXTENSION_CATALOG,
    getAppConnectorRuntimeKey: (id: string, instance: string) => id + ':' + instance,
    resolveAppConnectorExtensionConfig: ({ id }: { id: string }) => ({
      ...context,
      id,
      baseUrl: id === 'supabase' ? 'https://example.supabase.co' : context.baseUrl,
    }),
  };
});
vi.mock('@main/store/secureStorage', () => ({ getAppConnectorSecret: async () => context.credential }));

const send = vi.fn();
const json = (body: unknown, status = 200) => Response.json(body, { status });
const run = (connectorId: AppConnectorExtensionId, action: string, args: Record<string, unknown> = {}) =>
  executeAppConnectorAction({
    connectorId,
    action,
    args: validateAppConnectorArgs(connectorId, action, args),
    connectorInstanceId: 'primary',
    expectedConfigUpdatedAt: '2026-01-02',
  });

describe('Connector action transport', () => {
  beforeEach(() => {
    Object.assign(context, {
      instanceId: 'primary',
      updatedAt: '2026-01-02',
      enabled: true,
      baseUrl: '',
      credential: 'example-fake-access-token',
    });
    send.mockReset().mockImplementation(async () => json({ id: 'resource' }));
    vi.stubGlobal('fetch', send);
  });
  afterEach(() => vi.unstubAllGlobals());

  const repo = { owner: 'user', repo: 'project' };
  const examples: [AppConnectorExtensionId, string, Record<string, unknown>, string, string][] = [
    ['github', 'list_repositories', {}, 'GET', '/user/repos'],
    ['github', 'search_repositories', { query: 'local assistant' }, 'GET', '/search/repositories'],
    ['github', 'get_file', { ...repo, path: 'src/a b.txt' }, 'GET', '/repos/user/project/contents/src/a%20b.txt'],
    ['github', 'list_branches', repo, 'GET', '/repos/user/project/branches'],
    ['github', 'create_branch', { ...repo, branch: 'dev', sha: 'abcd' }, 'POST', '/repos/user/project/git/refs'],
    ['github', 'list_pull_requests', repo, 'GET', '/repos/user/project/pulls'],
    ['github', 'get_pull_request', { ...repo, number: 4 }, 'GET', '/repos/user/project/pulls/4'],
    ['github', 'list_pull_files', { ...repo, number: 4 }, 'GET', '/repos/user/project/pulls/4/files'],
    [
      'github',
      'review_pull_request',
      { ...repo, number: 4, event: 'COMMENT', body: 'check' },
      'POST',
      '/repos/user/project/pulls/4/reviews',
    ],
    ['github', 'list_workflow_runs', repo, 'GET', '/repos/user/project/actions/runs'],
    ['notion', 'get_page', { pageId: 'p' }, 'GET', '/v1/pages/p'],
    ['notion', 'list_blocks', { blockId: 'a' }, 'GET', '/v1/blocks/a/children'],
    ['notion', 'create_page', { parent: { page_id: 'p' }, properties: { title: 'a' } }, 'POST', '/v1/pages'],
    ['notion', 'update_page', { pageId: 'p', properties: { title: 'a' } }, 'PATCH', '/v1/pages/p'],
    ['notion', 'append_blocks', { blockId: 'b', children: [{ type: 'paragraph' }] }, 'PATCH', '/v1/blocks/b/children'],
    ['notion', 'query_database', { databaseId: 'd' }, 'POST', '/v1/databases/d/query'],
    ['notion', 'update_database', { databaseId: 'd', properties: { name: 'n' } }, 'PATCH', '/v1/databases/d'],
    ['google-drive', 'download_file', { fileId: 'f' }, 'GET', '/drive/v3/files/f'],
    ['google-drive', 'export_file', { fileId: 'f', mimeType: 'text/plain' }, 'GET', '/drive/v3/files/f/export'],
    ['google-drive', 'upload_text', { name: 'draft.txt', text: 'Hi' }, 'POST', '/upload/drive/v3/files'],
    ['google-drive', 'list_permissions', { fileId: 'f' }, 'GET', '/drive/v3/files/f/permissions'],
    [
      'google-drive',
      'share_file',
      { fileId: 'f', email: 'a@example.org', role: 'reader' },
      'POST',
      '/drive/v3/files/f/permissions',
    ],
    ['google-drive', 'revoke_permission', { fileId: 'f', permissionId: 'k' }, 'DELETE', '/drive/v3/files/f/permissions/k'],
    ['gmail', 'create_draft', { to: 'a@example.org', subject: 'test', text: 'draft' }, 'POST', '/gmail/v1/users/me/drafts'],
    [
      'gmail',
      'reply',
      { to: 'a@example.org', subject: 'test', text: 'reply', inReplyTo: '<x@example.org>', threadId: 't' },
      'POST',
      '/gmail/v1/users/me/messages/send',
    ],
    ['gmail', 'list_labels', {}, 'GET', '/gmail/v1/users/me/labels'],
    ['gmail', 'create_label', { name: 'todo' }, 'POST', '/gmail/v1/users/me/labels'],
    ['gmail', 'modify_labels', { messageId: 'm', addLabelIds: ['a'] }, 'POST', '/gmail/v1/users/me/messages/m/modify'],
    ['gmail', 'get_attachment', { messageId: 'm', attachmentId: 'a' }, 'GET', '/gmail/v1/users/me/messages/m/attachments/a'],
    [
      'google-calendar',
      'update_event',
      { eventId: 'e', changes: { summary: 'meeting' } },
      'PATCH',
      '/calendar/v3/calendars/primary/events/e',
    ],
    [
      'google-calendar',
      'free_busy',
      { timeMin: '2026-01-01T10:00:00Z', timeMax: '2026-01-01T12:00:00Z' },
      'POST',
      '/calendar/v3/freeBusy',
    ],
    ['google-sheets', 'create_spreadsheet', { title: 'plan' }, 'POST', '/v4/spreadsheets'],
    ['google-sheets', 'get_spreadsheet', { spreadsheetId: 's' }, 'GET', '/v4/spreadsheets/s'],
    [
      'google-sheets',
      'batch_update',
      { spreadsheetId: 's', requests: [{ addSheet: {} }] },
      'POST',
      '/v4/spreadsheets/s:batchUpdate',
    ],
    [
      'google-tasks',
      'update_task',
      { tasklistId: 'l', taskId: 'a', changes: { title: 'b' } },
      'PATCH',
      '/tasks/v1/lists/l/tasks/a',
    ],
    ['google-tasks', 'complete_task', { tasklistId: 'l', taskId: 'a' }, 'PATCH', '/tasks/v1/lists/l/tasks/a'],
    ['google-tasks', 'delete_task', { tasklistId: 'l', taskId: 'a' }, 'DELETE', '/tasks/v1/lists/l/tasks/a'],
    ['figma', 'export_images', { fileKey: 'f', ids: ['1:2'] }, 'GET', '/v1/images/f'],
    ['figma', 'list_comments', { fileKey: 'f' }, 'GET', '/v1/files/f/comments'],
    ['figma', 'add_comment', { fileKey: 'f', message: 'test' }, 'POST', '/v1/files/f/comments'],
    ['figma', 'delete_comment', { fileKey: 'f', commentId: 'c' }, 'DELETE', '/v1/files/f/comments/c'],
    ['youtube', 'list_captions', { videoId: 'v' }, 'GET', '/youtube/v3/captions'],
    ['youtube', 'download_caption', { captionId: 'c' }, 'GET', '/youtube/v3/captions/c'],
    ['youtube', 'list_playlists', { channelId: 'a' }, 'GET', '/youtube/v3/playlists'],
    ['youtube', 'list_playlist_items', { playlistId: 'p' }, 'GET', '/youtube/v3/playlistItems'],
    ['youtube', 'add_to_playlist', { playlistId: 'p', videoId: 'v' }, 'POST', '/youtube/v3/playlistItems'],
    ['canva', 'list_folders', { folderId: 'f' }, 'GET', '/rest/v1/folders/f/items'],
    ['canva', 'create_folder', { name: 'designs', parentId: 'f' }, 'POST', '/rest/v1/folders'],
    ['canva', 'list_brand_templates', {}, 'GET', '/rest/v1/brand-templates'],
    ['canva', 'get_template_dataset', { templateId: 't' }, 'GET', '/rest/v1/brand-templates/t/dataset'],
    ['canva', 'create_autofill_job', { templateId: 't', data: { field: 'value' } }, 'POST', '/rest/v1/autofills'],
    ['canva', 'get_autofill_job', { jobId: 'j' }, 'GET', '/rest/v1/autofills/j'],
    ['canva', 'update_design', { designId: 'd', data: { field: 'value' } }, 'POST', '/rest/v1/autofills'],
  ];
  it.each(examples)('%s %s matches its public schema and API endpoint', async (id, action, args, method, endpoint) => {
    send.mockResolvedValueOnce(json({ id: 'result', data: 'YWJj' }));
    const result = await run(id, action, args);
    expect(result.connectorInstanceId).toBe('primary');
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    const base = APP_CONNECTOR_EXTENSION_CATALOG.find((def) => def.id === id)!.defaultBaseUrl!;
    expect(new URL(url).origin).toBe(new URL(base).origin);
    expect(new URL(url).pathname).toBe(endpoint);
    expect(init).toMatchObject({ method, redirect: 'error' });
    expect(JSON.stringify(init.headers)).toContain(context.credential);
    if (action === 'reply') {
      expect(Buffer.from(JSON.parse(init.body).raw, 'base64url').toString()).toContain('In-Reply-To: <x@example.org>');
    }
  });

  it('rejects unknown instances and stale approvals before fetching', async () => {
    context.instanceId = 'other';
    await expect(run('github', 'list_repositories')).rejects.toThrow(/instance/);
    context.instanceId = 'primary';
    context.updatedAt = 'later';
    await expect(run('github', 'list_repositories')).rejects.toThrow(/changed/);
    expect(send).not.toHaveBeenCalled();
  });

  it('requires API-relative paths and omits credentials in errors and successful responses', async () => {
    const raw = (args: Record<string, unknown>) =>
      executeAppConnectorAction({ connectorId: 'google-maps', action: 'request', args });
    for (const unsafe of ['https://other.invalid/', '//other.invalid/', '/../', '/%2E%2e/token']) {
      await expect(raw({ path: unsafe })).rejects.toThrow();
    }
    await expect(raw({ path: '/geocode/json', headers: { host: 'example.test' } })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(json({ error: context.credential }, 403));
    await expect(raw({ path: '/geocode/json' })).rejects.toThrow(/403/);
    send.mockResolvedValueOnce(json({ detail: 'echo ' + context.credential, access_token: 'hidden' }));
    const output = JSON.stringify(await raw({ path: '/geocode/json' }));
    expect(output).not.toContain(context.credential);
    expect(output).not.toContain('hidden');
  });

  it('detects provider-level errors on HTTP success', async () => {
    send.mockResolvedValueOnce(json({ ok: false, error: 'channel_not_found' }));
    await expect(run('slack', 'send_message', { channel: 'test', text: 'hi' })).rejects.toThrow(/channel_not_found/);
    send.mockResolvedValueOnce(json({ status: 'REQUEST_DENIED' }));
    expect((await testAppConnectorRuntime('google-maps')).ok).toBe(false);
  });

  it('resolves Canva nested export results and rejects a failed job', async () => {
    send.mockResolvedValueOnce(json({ job: { status: 'success', urls: ['https://example.test/asset'] } }));
    const success = await run('canva', 'poll_export_job', { exportId: 'e' });
    expect(success.data).toMatchObject({ job: { status: 'success' } });
    send.mockResolvedValueOnce(json({ job: { status: 'failed' } }));
    await expect(run('canva', 'poll_export_job', { exportId: 'e' })).rejects.toThrow(/failed/);
  });

  it('tests the configured service with the correct account and never substitutes a missing one', async () => {
    expect((await testAppConnectorRuntime('gmail', 'missing')).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect((await testAppConnectorRuntime('gmail', 'primary')).ok).toBe(true);
    expect(send.mock.calls[0][0]).toBe('https://gmail.googleapis.com/gmail/v1/users/me/profile');
  });

  it('does not expose webhook secrets or allow redirecting a test', async () => {
    const info = await run('email-triggers', 'get_config');
    expect(info.data).toEqual({ configured: true });
    const result = await executeAppConnectorAction({
      connectorId: 'email-triggers',
      action: 'send_test_event',
      args: { webhookUrl: 'https://other.invalid' },
    });
    expect(send.mock.calls[0][0]).toBe(context.metadata.webhook_url);
    expect(JSON.stringify(result)).not.toContain('hidden-token');
  });

  it('rejects unfiltered changes and preserves the PostgREST response preference', async () => {
    await expect(
      executeAppConnectorAction({
        connectorId: 'supabase',
        action: 'update_rows',
        args: { table: 'items', changes: { name: 'B' }, query: { limit: 1 } },
      }),
    ).rejects.toThrow(/filter/);
    await run('supabase', 'update_rows', { table: 'items', changes: { name: 'B' }, filters: { id: 'eq.42' } });
    expect(send.mock.calls[0][1].headers.Prefer).toBe('return=representation');
  });

  it('bounds result size and returns resumable bytes', async () => {
    send.mockResolvedValueOnce(json({ payload: 'x'.repeat(70000) }));
    expect((await run('github', 'list_repositories')).data).toMatchObject({ truncated: true });
    send.mockResolvedValueOnce(new Response(Buffer.alloc(9000)));
    expect((await run('google-drive', 'download_file', { fileId: 'f' })).data).toMatchObject({
      size: 9000,
      nextOffset: 8192,
    });
  });

  it('keeps vault note reads and writes inside the selected local folder', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'odm-vault-'));
    try {
      context.baseUrl = path.join(tmp, 'notes');
      fs.mkdirSync(context.baseUrl);
      fs.symlinkSync(tmp, path.join(context.baseUrl, 'link'), 'junction');
      await expect(run('obsidian', 'write_note', { path: 'link/other.md', content: 'x' })).rejects.toThrow();
      await run('obsidian', 'write_note', { path: 'inbox/ok.md', content: 'safe' });
      expect((await run('obsidian', 'read_note', { path: 'inbox/ok.md' })).data).toMatchObject({ content: 'safe' });
    } finally {
      fs.rmSync(tmp, { force: true, recursive: true });
    }
  });

  it('paginates vault entries, searches filenames and appends without replacing content', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'odm-vault-list-'));
    try {
      context.baseUrl = root;
      fs.mkdirSync(path.join(root, 'work'));
      fs.mkdirSync(path.join(root, '.obsidian'));
      fs.writeFileSync(path.join(root, 'work/Today.md'), 'before');
      fs.writeFileSync(path.join(root, 'one.md'), 'first');
      fs.writeFileSync(path.join(root, '.hidden.md'), 'private');
      fs.writeFileSync(path.join(root, 'file.txt'), 'ignored');
      fs.symlinkSync(path.join(root, 'work'), path.join(root, 'linked'), 'junction');
      const call = async (action: string, args: Record<string, unknown>) =>
        (await run('obsidian', action, args)).data as { entries: { path: string }[]; nextOffset: number | null };
      const first = await call('list_notes', { limit: 1 });
      expect(first.nextOffset).toBeGreaterThan(0);
      const second = await call('list_notes', { limit: 1, offset: first.nextOffset });
      expect([...first.entries, ...second.entries].map((entry) => entry.path).sort()).toEqual(['one.md', 'work']);
      expect(second.nextOffset).toBeNull();
      expect((await call('search_notes', { folder: 'work', query: 'TOD' })).entries).toEqual([
        { path: 'work/Today.md', kind: 'note' },
      ]);
      await call('append_note', { path: 'work/Today.md', content: '\nafter' });
      expect(fs.readFileSync(path.join(root, 'work/Today.md'), 'utf8')).toBe('before\nafter');
      await expect(call('append_note', { path: 'missing.md', content: 'text' })).rejects.toThrow();
      await expect(call('append_note', { path: 'file.txt', content: 'text' })).rejects.toThrow();
      await expect(call('list_notes', { folder: 'linked' })).rejects.toThrow();
      await expect(call('list_notes', { folder: '..' })).rejects.toThrow();
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  }, 15000);
});
