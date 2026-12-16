import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_CONNECTOR_EXTENSION_CATALOG, type AppConnectorExtensionId } from '@accomplish/shared';
import { validateAppConnectorArgs, getAppConnectorAction } from '@main/services/app-connector-catalog';
import { executeAppConnectorAction } from '@main/services/app-connector-runtimes';

vi.mock('@main/store/appConnectorExtensions', async () => ({
  listAppConnectorExtensionDefinitions: () => APP_CONNECTOR_EXTENSION_CATALOG,
  getAppConnectorRuntimeKey: (id: string, instance: string) => id + ':' + instance,
  resolveAppConnectorExtensionConfig: ({ id }: { id: string }) => ({
    id,
    instanceId: 'demo',
    enabled: true,
    updatedAt: 'test',
    baseUrl: id === 'supabase' ? 'https://test.supabase.co' : undefined,
  }),
}));
vi.mock('@main/store/secureStorage', () => ({
  getAppConnectorSecret: async (key: string) =>
    key.startsWith('trello:') ? 'demo-key:demo-token' : 'demo-secret',
}));

// Exercise the original network-backed actions through the same schemas used for agent requests.
// File-backed notes and webhook tests run in app-connector-actions.unit.test.ts.
const calls: [AppConnectorExtensionId, string, Record<string, unknown>, string, string][] = [
  ['slack', 'list_channels', { types: ['public_channel', 'private_channel'] }, 'GET', '/conversations.list'],
  ['slack', 'list_messages', { channel: 'C1' }, 'GET', '/conversations.history'],
  ['slack', 'list_replies', { channel: 'C1', ts: '1.0' }, 'GET', '/conversations.replies'],
  ['slack', 'search_messages', { query: 'example' }, 'GET', '/search.messages'],
  ['slack', 'update_message', { channel: 'C1', ts: '1.0', text: 'one\ntwo' }, 'POST', '/chat.update'],
  ['slack', 'delete_message', { channel: 'C1', ts: '1.0' }, 'POST', '/chat.delete'],
  ['slack', 'add_reaction', { channel: 'C1', ts: '1.0', name: 'wave' }, 'POST', '/reactions.add'],
  ['slack', 'send_message', { channel: 'test', text: 'demo' }, 'POST', '/chat.postMessage'],
  ['github', 'create_issue', { owner: 'me', repo: 'repo', title: 'title' }, 'POST', '/repos/me/repo/issues'],
  ['notion', 'search', { query: 'term' }, 'POST', '/search'],
  ['trello', 'list_boards', {}, 'GET', '/members/me/boards'],
  ['trello', 'list_cards', { boardId: 'b' }, 'GET', '/boards/b/cards'],
  ['trello', 'create_card', { idList: 'l', name: 'test' }, 'POST', '/cards'],
  ['onedrive', 'list_root_children', {}, 'GET', '/me/drive/root/children'],
  ['onedrive', 'list_children', { itemId: 'id' }, 'GET', '/me/drive/items/id/children'],
  ['onedrive', 'create_folder', { name: 'example' }, 'POST', '/me/drive/root/children'],
  ['supabase', 'select_rows', { table: 'items' }, 'GET', '/rest/v1/items'],
  ['supabase', 'insert_rows', { table: 'items', row: { name: 'demo' } }, 'POST', '/rest/v1/items'],
  [
    'supabase',
    'update_rows',
    { table: 'items', filters: { id: 'eq.42' }, changes: { name: 'done' } },
    'PATCH',
    '/rest/v1/items',
  ],
  ['google-slides', 'get_presentation', { presentationId: 'p' }, 'GET', '/presentations/p'],
  ['google-slides', 'create_presentation', { title: 'presentation' }, 'POST', '/presentations'],
  [
    'google-slides',
    'batch_update',
    { presentationId: 'p', requests: [{ createSlide: {} }] },
    'POST',
    '/presentations/p:batchUpdate',
  ],
  ['google-tasks', 'list_tasklists', {}, 'GET', '/users/@me/lists'],
  ['google-tasks', 'list_tasks', { tasklistId: 'l' }, 'GET', '/lists/l/tasks'],
  ['google-tasks', 'create_task', { tasklistId: 'l', title: 'test' }, 'POST', '/lists/l/tasks'],
  ['google-sheets', 'get_values', { spreadsheetId: 's', range: 'A1' }, 'GET', '/spreadsheets/s/values/A1'],
  [
    'google-sheets',
    'update_values',
    { spreadsheetId: 's', range: 'A1', values: [['x']] },
    'PUT',
    '/spreadsheets/s/values/A1',
  ],
  [
    'google-sheets',
    'append_values',
    { spreadsheetId: 's', range: 'A1', values: [[2]] },
    'POST',
    '/spreadsheets/s/values/A1:append',
  ],
  ['google-docs', 'get_document', { documentId: 'd' }, 'GET', '/documents/d'],
  ['google-docs', 'create_document', { title: 'doc' }, 'POST', '/documents'],
  [
    'google-docs',
    'batch_update',
    { documentId: 'd', requests: [{ insertText: { location: { index: 1 }, text: 'a' } }] },
    'POST',
    '/documents/d:batchUpdate',
  ],
  ['google-photos', 'list_media_items', {}, 'GET', '/mediaItems'],
  ['google-photos', 'search_media_items', { albumId: 'a' }, 'POST', '/mediaItems:search'],
  ['google-photos', 'create_album', { title: 'album' }, 'POST', '/albums'],
  ['google-maps', 'geocode', { address: 'Amsterdam' }, 'GET', '/geocode/json'],
  ['google-maps', 'reverse_geocode', { lat: 0, lng: 0 }, 'GET', '/geocode/json'],
  ['google-maps', 'place_text_search', { queryText: 'Museum' }, 'GET', '/place/textsearch/json'],
  ['youtube', 'search_videos', { query: 'test' }, 'GET', '/search'],
  ['youtube', 'list_videos', { ids: ['v'] }, 'GET', '/videos'],
  ['youtube', 'list_channels', { forHandle: 'channel' }, 'GET', '/channels'],
  ['figma', 'get_file', { fileKey: 'f' }, 'GET', '/files/f'],
  ['figma', 'get_file_nodes', { fileKey: 'f', nodeIds: ['2:3'] }, 'GET', '/files/f/nodes'],
  ['figma', 'list_team_projects', { teamId: 't' }, 'GET', '/teams/t/projects'],
  ['google-calendar', 'list_events', {}, 'GET', '/calendars/primary/events'],
  [
    'google-calendar',
    'create_event',
    { summary: 'meeting', startDateTime: '2026-01-01T10:00:00Z', endDateTime: '2026-01-01T11:00:00Z' },
    'POST',
    '/calendars/primary/events',
  ],
  ['google-calendar', 'delete_event', { eventId: 'e' }, 'DELETE', '/calendars/primary/events/e'],
  ['google-drive', 'list_files', {}, 'GET', '/files'],
  ['google-drive', 'get_file', { fileId: 'f' }, 'GET', '/files/f'],
  ['google-drive', 'create_folder', { name: 'example' }, 'POST', '/files'],
  ['google-drive', 'delete_file', { fileId: 'f' }, 'DELETE', '/files/f'],
  ['gmail', 'list_messages', { q: 'label:important' }, 'GET', '/users/me/messages'],
  ['gmail', 'get_message', { messageId: 'm' }, 'GET', '/users/me/messages/m'],
  [
    'gmail',
    'send_message',
    { to: 'a@example.org', subject: 'subject', text: 'demo' },
    'POST',
    '/users/me/messages/send',
  ],
  ['microsoft-outlook', 'list_messages', {}, 'GET', '/me/messages'],
  [
    'microsoft-outlook',
    'send_message',
    { to: ['a@example.org'], subject: 't', text: 'demo' },
    'POST',
    '/me/sendMail',
  ],
  ['microsoft-outlook', 'list_events', {}, 'GET', '/me/events'],
  [
    'microsoft-outlook',
    'create_event',
    { subject: 'meet', startDateTime: '2026-01-01T10:00:00Z', endDateTime: '2026-01-01T11:00:00Z' },
    'POST',
    '/me/events',
  ],
  ['dropbox', 'list_folder', { path: '' }, 'POST', '/files/list_folder'],
  ['dropbox', 'create_folder', { path: '/folder' }, 'POST', '/files/create_folder_v2'],
  ['dropbox', 'delete_path', { path: '/folder' }, 'POST', '/files/delete_v2'],
  ['dropbox', 'upload_text', { path: '/example.txt', content: 'example' }, 'POST', '/files/upload'],
  ['miro', 'list_boards', {}, 'GET', '/boards'],
  ['miro', 'create_board', { name: 'board' }, 'POST', '/boards'],
  ['canva', 'list_designs', {}, 'GET', '/designs'],
  ['canva', 'get_design', { designId: 'd' }, 'GET', '/designs/d'],
  ['canva', 'get_design_pages', { designId: 'd' }, 'GET', '/designs/d/pages'],
  ['canva', 'get_export_formats', { designId: 'd' }, 'GET', '/designs/d/export-formats'],
  ['canva', 'create_design', { presetName: 'presentation' }, 'POST', '/designs'],
  ['canva', 'create_export_job', { designId: 'd', formatType: 'pdf' }, 'POST', '/exports'],
  ['canva', 'get_export_job', { exportId: 'e' }, 'GET', '/exports/e'],
  ['canva', 'poll_export_job', { exportId: 'e', intervalMs: 500, timeoutMs: 1000 }, 'GET', '/exports/e'],
];

describe('Built-in connector action contracts', () => {
  const request = vi.fn();
  beforeEach(() => {
    request.mockReset().mockImplementation(async (url: string) =>
      Response.json({
        ok: true,
        status: new URL(url).hostname === 'maps.googleapis.com' ? 'OK' : 'success',
        job: { status: 'success' },
        id: 'sample',
      }),
    );
    vi.stubGlobal('fetch', request);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(calls)(
    '%s %s uses the configured service with the expected method',
    async (connectorId, action, input, method, endpoint) => {
      const args = validateAppConnectorArgs(connectorId, action, input);
      const result = await executeAppConnectorAction({
        connectorId,
        connectorInstanceId: 'demo',
        action,
        args,
      });
      expect(result).toMatchObject({ connectorId, action, connectorInstanceId: 'demo' });
      expect(request).toHaveBeenCalledTimes(1);
      const [url, init] = request.mock.calls[0];
      const def = APP_CONNECTOR_EXTENSION_CATALOG.find((c) => c.id === connectorId)!;
      const base =
        connectorId === 'supabase'
          ? 'https://test.supabase.co'
          : connectorId === 'dropbox' && action === 'upload_text'
            ? 'https://content.dropboxapi.com/2'
            : def.defaultBaseUrl;
      expect(new URL(url).origin + new URL(url).pathname).toBe(base + endpoint);
      expect(init).toMatchObject({ method, redirect: 'error' });
      if (action === 'list_channels' && connectorId === 'slack')
        expect(new URL(url).searchParams.get('types')).toBe('public_channel,private_channel');
      if (action === 'add_reaction')
        expect(JSON.parse(String(init.body))).toEqual({ channel: 'C1', timestamp: '1.0', name: 'wave' });
      if (action === 'update_message' && connectorId === 'slack')
        expect(JSON.parse(String(init.body)).text).toBe('one\ntwo');
      if (method === 'GET') expect(getAppConnectorAction(connectorId, action)?.risk).toBe('read');
      if (method === 'DELETE') expect(getAppConnectorAction(connectorId, action)?.risk).toBe('delete');
      if (action === 'send_message') expect(getAppConnectorAction(connectorId, action)?.risk).toBe('send');
    },
  );
});
