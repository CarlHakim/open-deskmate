import { randomUUID } from 'node:crypto';
import type { AppConnectorExtensionId } from '@accomplish/shared';

type Args = Record<string, unknown>;
export type ConnectorRequest = {
  method?: string;
  path: string;
  query?: Args;
  body?: unknown;
  headers?: Args;
  driveUpload?: boolean;
  dropboxUpload?: boolean;
  downloadOffset?: number;
};

function required(value: unknown, name: string) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n\0]/.test(value)) {
    throw new Error('Provide args.' + name + ' as a non-empty, single line value.');
  }
  return value.trim();
}

function values(value: unknown, name: string) {
  if (!Array.isArray(value) || !value.length) throw new Error('Provide a non-empty args.' + name + ' array.');
  return value;
}

function object(value: unknown, name: string) {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) return value;
  throw new Error('Provide a non-empty args.' + name + ' object.');
}

function offset(value: unknown): number {
  if (value == null) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('Offset must be a non-negative integer.');
  return value;
}

// Only the connector runtime adds secrets, resolves a trusted host and sends HTTP requests.
export function planConnectorAction(
  connector: AppConnectorExtensionId,
  action: string,
  args: Args,
  gmailRaw: (args: Args) => string,
): ConnectorRequest | undefined {
  const text = (name: string) => required(args[name], name);
  const id = (name: string) => encodeURIComponent(text(name));
  const get = (path: string, query?: Args): ConnectorRequest => ({ method: 'GET', path, query });
  const post = (path: string, body: unknown): ConnectorRequest => ({ method: 'POST', path, body });
  const patch = (path: string, body: unknown): ConnectorRequest => ({ method: 'PATCH', path, body });
  const remove = (path: string): ConnectorRequest => ({ method: 'DELETE', path });
  const repo = () => `/repos/${id('owner')}/${id('repo')}`;
  const pull = () => {
    if (!Number.isSafeInteger(args.number) || Number(args.number) < 1)
      throw new Error('Provide a positive pull request number.');
    return repo() + '/pulls/' + args.number;
  };
  const task = () => `/lists/${id('tasklistId')}/tasks/${id('taskId')}`;
  const drive = () => '/files/' + id('fileId');
  const comments = () => '/files/' + id('fileKey') + '/comments';
  switch (connector + ':' + action) {
    case 'slack:list_channels':
      return get('/conversations.list', {
        types: Array.isArray(args.types) ? args.types.join(',') : 'public_channel',
        exclude_archived: true,
        cursor: args.cursor,
        limit: args.limit ?? 20,
      });
    case 'slack:list_messages':
      return get('/conversations.history', {
        channel: text('channel'),
        cursor: args.cursor,
        oldest: args.oldest,
        latest: args.latest,
        limit: args.limit ?? 15,
      });
    case 'slack:list_replies':
      return get('/conversations.replies', {
        channel: text('channel'),
        ts: text('ts'),
        cursor: args.cursor,
        limit: args.limit ?? 15,
      });
    case 'slack:search_messages':
      return get('/search.messages', { query: text('query'), count: args.count ?? 10, page: args.page });
    case 'slack:update_message':
      return post('/chat.update', { channel: text('channel'), ts: text('ts'), text: args.text });
    case 'slack:delete_message':
      return post('/chat.delete', { channel: text('channel'), ts: text('ts') });
    case 'slack:add_reaction':
      return post('/reactions.add', { channel: text('channel'), timestamp: text('ts'), name: text('name') });
    case 'github:list_repositories':
      return get('/user/repos', { sort: 'updated' });
    case 'github:search_repositories':
      return get('/search/repositories', { q: text('query') });
    case 'github:get_file': {
      const file = text('path').split('/').map(encodeURIComponent).join('/');
      return {
        ...get(repo() + '/contents/' + file, { ref: args.ref }),
        headers: { Accept: 'application/vnd.github.raw+json' },
      };
    }
    case 'github:list_branches':
      return get(repo() + '/branches');
    case 'github:create_branch':
      return post(repo() + '/git/refs', { ref: 'refs/heads/' + text('branch'), sha: text('sha') });
    case 'github:list_pull_requests':
      return get(repo() + '/pulls');
    case 'github:get_pull_request':
      return get(pull());
    case 'github:list_pull_files':
      return get(pull() + '/files');
    case 'github:review_pull_request': {
      const event = text('event').toUpperCase();
      if (!['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(event))
        throw new Error('Choose APPROVE, REQUEST_CHANGES or COMMENT.');
      if (event !== 'APPROVE' && !String(args.body ?? '').trim())
        throw new Error('Provide review text in args.body.');
      return post(pull() + '/reviews', { event, body: args.body });
    }
    case 'github:list_workflow_runs':
      return get(repo() + '/actions/runs');
    case 'notion:get_page':
      return get('/pages/' + id('pageId'));
    case 'notion:list_blocks':
      return get('/blocks/' + id('blockId') + '/children', { start_cursor: args.cursor });
    case 'notion:create_page':
      return post('/pages', {
        parent: object(args.parent, 'parent'),
        properties: args.properties,
        children: args.children,
      });
    case 'notion:update_page':
      return patch('/pages/' + id('pageId'), { properties: object(args.properties, 'properties') });
    case 'notion:append_blocks':
      return patch('/blocks/' + id('blockId') + '/children', { children: values(args.children, 'children') });
    case 'notion:query_database':
      return post('/databases/' + id('databaseId') + '/query', { filter: args.filter });
    case 'notion:update_database':
      return patch('/databases/' + id('databaseId'), { properties: object(args.properties, 'properties') });

    case 'google-drive:download_file':
      return { ...get(drive(), { alt: 'media' }), downloadOffset: offset(args.offset) };
    case 'google-drive:export_file':
      return {
        ...get(drive() + '/export', { mimeType: text('mimeType') }),
        downloadOffset: offset(args.offset),
      };
    case 'google-drive:upload_text': {
      if (typeof args.text !== 'string') throw new Error('Provide file contents in args.text.');
      const boundary = 'odm_' + randomUUID();
      const metadata = {
        name: text('name'),
        parents: args.parentId ? [text('parentId')] : undefined,
        mimeType: 'text/plain',
      };
      const body = [
        '--' + boundary,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        '--' + boundary,
        'Content-Type: text/plain; charset=UTF-8',
        '',
        args.text,
        '--' + boundary + '--',
        '',
      ].join('\r\n');
      return {
        ...post('/files', body),
        driveUpload: true,
        query: { uploadType: 'multipart', fields: 'id,name,webViewLink' },
        headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      };
    }
    case 'google-drive:list_permissions':
      return get(drive() + '/permissions');
    case 'google-drive:share_file': {
      const role = text('role');
      if (!['reader', 'commenter', 'writer'].includes(role))
        throw new Error('Choose reader, commenter or writer.');
      return post(drive() + '/permissions', { type: 'user', emailAddress: text('email'), role });
    }
    case 'google-drive:revoke_permission':
      return remove(drive() + '/permissions/' + id('permissionId'));
    case 'gmail:create_draft':
      return post('/users/me/drafts', { message: { raw: gmailRaw(args) } });
    case 'gmail:reply': {
      text('inReplyTo');
      return post('/users/me/messages/send', { raw: gmailRaw(args), threadId: text('threadId') });
    }
    case 'gmail:list_labels':
      return get('/users/me/labels');
    case 'gmail:create_label':
      return post('/users/me/labels', { name: text('name') });
    case 'gmail:modify_labels': {
      if (!args.addLabelIds && !args.removeLabelIds) throw new Error('Specify label IDs to add or remove.');
      return post('/users/me/messages/' + id('messageId') + '/modify', {
        addLabelIds: args.addLabelIds,
        removeLabelIds: args.removeLabelIds,
      });
    }
    case 'gmail:get_attachment':
      return get('/users/me/messages/' + id('messageId') + '/attachments/' + id('attachmentId'));

    case 'google-calendar:update_event':
      return patch(
        '/calendars/' + (args.calendarId ? id('calendarId') : 'primary') + '/events/' + id('eventId'),
        object(args.changes, 'changes'),
      );
    case 'google-calendar:free_busy': {
      const calendars = args.calendarIds ? values(args.calendarIds, 'calendarIds') : ['primary'];
      return post('/freeBusy', {
        timeMin: text('timeMin'),
        timeMax: text('timeMax'),
        items: calendars.map((id) => ({ id })),
      });
    }
    case 'google-sheets:create_spreadsheet':
      return post('/spreadsheets', { properties: { title: text('title') } });
    case 'google-sheets:get_spreadsheet':
      return get('/spreadsheets/' + id('spreadsheetId'));
    case 'google-sheets:batch_update':
      return post('/spreadsheets/' + id('spreadsheetId') + ':batchUpdate', {
        requests: values(args.requests, 'requests'),
      });
    case 'google-tasks:update_task':
      return patch(task(), object(args.changes, 'changes'));
    case 'google-tasks:complete_task':
      return patch(task(), { status: 'completed' });
    case 'google-tasks:delete_task':
      return remove(task());

    case 'figma:export_images':
      return get('/images/' + id('fileKey'), {
        ids: values(args.ids, 'ids').join(','),
        format: args.format ?? 'png',
      });
    case 'figma:list_comments':
      return get(comments());
    case 'figma:add_comment':
      return post(comments(), { message: text('message') });
    case 'figma:delete_comment':
      return remove(comments() + '/' + id('commentId'));
    case 'youtube:list_captions':
      return get('/captions', { part: 'snippet', videoId: text('videoId') });
    case 'youtube:download_caption':
      return get('/captions/' + id('captionId'), { tfmt: 'vtt' });
    case 'youtube:list_playlists':
      return get('/playlists', { part: 'snippet', channelId: text('channelId') });
    case 'youtube:list_playlist_items':
      return get('/playlistItems', { part: 'snippet', playlistId: text('playlistId') });
    case 'youtube:add_to_playlist':
      return {
        ...post('/playlistItems', {
          snippet: {
            playlistId: text('playlistId'),
            resourceId: { kind: 'youtube#video', videoId: text('videoId') },
          },
        }),
        query: { part: 'snippet' },
      };
    case 'canva:list_folders':
      return get('/folders/' + id('folderId') + '/items');
    case 'canva:create_folder':
      return post('/folders', { name: text('name'), parent_folder_id: text('parentId') });
    case 'canva:list_brand_templates':
      return get('/brand-templates');
    case 'canva:get_template_dataset':
      return get('/brand-templates/' + id('templateId') + '/dataset');
    case 'canva:create_autofill_job':
      return post('/autofills', { brand_template_id: text('templateId'), data: object(args.data, 'data') });
    case 'canva:update_design':
      return post('/autofills', {
        type: 'update_design',
        design_id: text('designId'),
        data: object(args.data, 'data'),
      });
    case 'canva:get_autofill_job':
      return get('/autofills/' + id('jobId'));
    default:
      return undefined;
  }
}

// Byte offsets let callers resume without placing entire files in model context.
export function fileChunk(bytes: Buffer, start: unknown, mediaType: string) {
  const position = offset(start);
  if (position > bytes.length) throw new Error('Offset exceeds file size.');
  const chunk = bytes.subarray(position, position + 8192);
  const end = position + chunk.length;
  return {
    mediaType,
    size: bytes.length,
    offset: position,
    nextOffset: end < bytes.length ? end : null,
    base64: chunk.toString('base64'),
  };
}
