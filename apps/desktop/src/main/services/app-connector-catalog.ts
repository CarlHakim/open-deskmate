import type { AppConnectorExtensionId } from '@accomplish/shared';
import { z } from 'zod';

export type AppConnectorRisk = 'read' | 'write' | 'send' | 'delete';
export interface AppConnectorActionSpec {
  connector: AppConnectorExtensionId;
  action: string;
  description: string;
  risk: AppConnectorRisk;
  result: string;
  recovery: string;
  inputSchema: Record<string, unknown> & {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    anyOf?: { required: string[] }[];
  };
}

type Fields = Record<string, z.ZodType>;
function action(risk: AppConnectorRisk) {
  return <T extends Fields>(
    description: string,
    fields: T,
    result: string,
    alternatives?: (keyof T & string)[][],
  ) => ({
    risk,
    description,
    fields,
    result,
    alternatives,
  });
}
const read = action('read');
const write = action('write');
const send = action('send');
const remove = action('delete');

const text = (max = 512) => z.string().max(max).regex(/\S/, 'Use non-empty text.');
const id = text(256);
const bool = z.boolean().optional();
const int = z.number().int().positive();
const offset = z
  .number()
  .int()
  .nonnegative()
  .optional()
  .describe('Byte offset. Use the previous nextOffset for another chunk.');
const record = z.record(z.string(), z.unknown());
const changes = record.refine((value) => Object.keys(value).length > 0, 'Specify at least one field.');
const objects = z.array(record).min(1);
const strings = z.array(id).min(1);
const ids = z.union([strings, text(4000)]).describe('IDs as a list or comma-separated text.');
const pageToken = text().optional();
const page = { maxResults: int.optional(), pageToken };
const graph = { top: int.optional(), select: text(2000).optional(), orderBy: id.optional() };
const outlook = { ...graph, filter: text(2000).optional() };
const header = z
  .string()
  .min(1)
  .max(998)
  .regex(/^[^\r\n\0]+$/);
const recipients = z.union([header, z.array(header).min(1)]).describe('Email address or list of addresses.');
const addresses = { to: recipients, subject: header, cc: recipients.optional(), bcc: recipients.optional() };
const gmailBody = { text: text(200000).optional(), html: text(200000).optional() };
const userId = text(128).optional().describe('Gmail user ID. Defaults to me.');
const range = {
  spreadsheetId: id,
  range: text(1024).describe('A1 notation such as Sheet1!A1:C10.'),
  majorDimension: z.enum(['ROWS', 'COLUMNS']).optional(),
};
const values = {
  ...range,
  valueInputOption: z.enum(['RAW', 'USER_ENTERED']).optional(),
  values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).min(1),
};
const event = {
  event: changes.optional().describe('Complete provider event object instead of the simple fields.'),
  startDateTime: text(128).optional(),
  endDateTime: text(128).optional(),
  timeZone: text(64).optional().describe('Defaults to UTC.'),
  location: text().optional(),
};
const calendarId = id.optional().describe('Defaults to primary.');
const time = text(128).describe('RFC 3339 timestamp with offset.');
const directory = { fileId: text() };
const repo = { owner: text(128), repo: text(128) };
const pull = { ...repo, number: int };
const photoPage = { pageToken, pageSize: int.optional() };
const places = { language: text(32).optional(), region: text(8).optional() };
const requests = objects.describe('Provider batchUpdate request objects, in order.');
const task = { tasklistId: id, taskId: id };
const file = { fileKey: id };
const design = { designId: id };
const notePath = text().regex(/\.md$/i).describe('Markdown file path relative to the vault root.');
const vaultPage = {
  folder: text().optional().describe('Folder relative to the vault root. Omit for the root folder.'),
  offset: z.number().int().min(0).max(9999).optional(),
  limit: int.max(100).optional(),
};
const slackPage = { cursor: text(2048).optional(), limit: int.max(100).optional() };
const slackChannel = text(128).describe('Slack channel ID.');
const slackMessage = { channel: slackChannel, ts: text(64).describe('Message timestamp returned by Slack.') };

const request = write(
  'Call this service using a relative API path. Requires approval.',
  {
    path: text(1024)
      .refine(
        (p) => !/^[a-z][a-z0-9+.-]*:|^\/\/|[\\?#\x00-\x1f]/i.test(p.trim()),
        'Use a provider-relative path without a query string.',
      )
      .describe('Relative endpoint only. Use query for URL parameters.'),
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
    query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    headers: z
      .record(z.string(), header)
      .optional()
      .describe('Non-sensitive headers only. Authentication is added by the app.'),
    body: z.unknown().optional(),
  },
  'HTTP status and provider response',
);

// The renderer and tool bridge both consume projections of these definitions. Keep credentials
// and account selection out of the action schemas. They are resolved by the main process.
const catalog = {
  obsidian: {
    read_note: read('Read a note relative to the vault.', { path: notePath }, 'Note path and content'),
    list_notes: read(
      'List Markdown notes and subfolders in one vault folder.',
      vaultPage,
      'Entries and next offset',
    ),
    search_notes: read(
      'Find notes by filename substring in one vault folder.',
      { ...vaultPage, query: text() },
      'Matching notes and next offset',
    ),
    append_note: write(
      'Append text to an existing Markdown note.',
      { path: notePath, content: text(1000000) },
      'Updated note path',
    ),
    write_note: write(
      'Create or replace a note relative to the vault.',
      { path: notePath, content: text(1000000) },
      'Written note path',
    ),
  },
  slack: {
    list_channels: read(
      'List accessible, unarchived channels. Defaults to public channels.',
      {
        ...slackPage,
        types: z
          .array(z.enum(['public_channel', 'private_channel', 'im', 'mpim']))
          .min(1)
          .optional(),
      },
      'Channels and next cursor',
    ),
    list_messages: read(
      'Read recent channel history with the appropriate history scope.',
      { ...slackPage, channel: slackChannel, oldest: text(64).optional(), latest: text(64).optional() },
      'Messages and next cursor',
    ),
    list_replies: read(
      'Read a message thread.',
      { ...slackMessage, ...slackPage },
      'Thread replies and next cursor',
    ),
    search_messages: read(
      'Search Slack with a user token that has search:read.',
      { query: text(2000), page: int.optional(), count: int.max(100).optional() },
      'Matching messages',
    ),
    update_message: write(
      'Edit a message posted by this identity.',
      { ...slackMessage, text: text(6000) },
      'Edited message',
    ),
    delete_message: remove(
      'Delete a message posted by this identity.',
      slackMessage,
      'Deleted message timestamp',
    ),
    add_reaction: write(
      'React to a message with an emoji name without colons.',
      { ...slackMessage, name: text(128) },
      'Reaction acknowledgment',
    ),
    send_message: send(
      'Send a Slack message or thread reply.',
      { channel: text(128), text: text(6000), thread_ts: text(128).optional() },
      'Posted message and timestamp',
    ),
  },
  github: {
    list_repositories: read('List repositories accessible to this account.', {}, 'Repository list'),
    search_repositories: read(
      'Find repositories using a GitHub search query.',
      { query: text(1024) },
      'Matching repositories',
    ),
    get_file: read(
      'Read a repository file at a branch, tag or commit.',
      { ...repo, path: text(1024), ref: id.optional() },
      'Repository content',
    ),
    list_branches: read('List repository branches.', repo, 'Branch names and commit SHAs'),
    create_branch: write(
      'Create a branch at a commit.',
      { ...repo, branch: id, sha: id },
      'Branch reference',
    ),
    list_pull_requests: read('List pull requests.', repo, 'Pull request summaries'),
    get_pull_request: read('Inspect a pull request.', pull, 'Pull request details'),
    list_pull_files: read(
      'Inspect files changed in a pull request.',
      pull,
      'Changed files and available patches',
    ),
    review_pull_request: send(
      'Submit a pull request review.',
      { ...pull, event: z.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']), body: text(65000).optional() },
      'Review record',
    ),
    list_workflow_runs: read('Check GitHub Actions runs.', repo, 'Workflow run status and conclusions'),
    create_issue: write(
      'Open a repository issue.',
      { ...repo, title: id, body: text(65000).optional() },
      'Issue number and link',
    ),
  },
  notion: {
    search: read(
      'Search accessible Notion pages and databases.',
      { query: text().optional() },
      'Matching objects',
    ),
    get_page: read('Read page properties. Use list_blocks for content.', { pageId: id }, 'Page properties'),
    list_blocks: read(
      'Read page or block children.',
      { blockId: id, cursor: text().optional() },
      'Child blocks and cursor',
    ),
    create_page: write(
      'Create a page with properties and optional content.',
      { parent: changes, properties: record, children: objects.optional() },
      'New page',
    ),
    update_page: write('Update page properties.', { pageId: id, properties: changes }, 'Updated page'),
    append_blocks: write(
      'Add child blocks to a page or block.',
      { blockId: id, children: objects },
      'New blocks',
    ),
    query_database: read(
      'Find database pages by filter.',
      { databaseId: id, filter: record.optional() },
      'Matching pages',
    ),
    update_database: write(
      'Change database properties.',
      { databaseId: id, properties: changes },
      'Updated database',
    ),
  },
  trello: {
    list_boards: read('List account boards.', { fields: text(1024).optional() }, 'Board records'),
    list_cards: read(
      'List cards on a board.',
      { boardId: id, fields: text(1024).optional() },
      'Card records',
    ),
    create_card: write(
      'Add a card to a Trello list.',
      {
        idList: id,
        name: text(),
        desc: text(8000).optional(),
        pos: text(32).optional(),
        due: text(128).optional(),
        idMembers: ids.optional(),
        idLabels: ids.optional(),
      },
      'New card',
    ),
  },
  onedrive: {
    list_root_children: read('Browse the root of OneDrive.', graph, 'Root items'),
    list_children: read(
      'Browse a folder by ID.',
      { itemId: id, top: graph.top, select: graph.select },
      'Folder items',
    ),
    create_folder: write(
      'Create a folder under the root or a parent folder.',
      {
        name: id,
        parentId: id.optional(),
        conflictBehavior: z.enum(['rename', 'fail', 'replace']).optional(),
      },
      'New folder',
    ),
  },
  supabase: {
    select_rows: read(
      'Read rows using PostgREST query parameters.',
      { table: id, select: text(2000).optional(), query: record.optional() },
      'Matching rows',
    ),
    insert_rows: write(
      'Insert one row or a list of rows.',
      { table: id, row: record.optional(), rows: objects.optional(), returning: text(32).optional() },
      'Insert result',
      [['row'], ['rows']],
    ),
    update_rows: write(
      'Update rows matching explicit filters.',
      {
        table: id,
        changes,
        filters: changes.describe('Column names mapped to filters, e.g. {"id":"eq.42"}.'),
        query: record.optional(),
      },
      'Update result',
    ),
  },
  'google-slides': {
    get_presentation: read('Read slides and their elements.', { presentationId: id }, 'Presentation'),
    create_presentation: write(
      'Start a Google presentation.',
      { title: text().optional() },
      'New presentation ID',
    ),
    batch_update: write(
      'Add or change slides and elements.',
      { presentationId: id, requests },
      'Batch replies',
    ),
  },
  'google-tasks': {
    list_tasklists: read('List Google Tasks lists.', page, 'Task lists'),
    list_tasks: read(
      'Retrieve tasks from a list.',
      { tasklistId: id, ...page, showCompleted: bool, showHidden: bool },
      'Tasks',
    ),
    create_task: write(
      'Add a task using a task object or title.',
      {
        tasklistId: id,
        task: changes.optional(),
        title: text().optional(),
        notes: text(8000).optional(),
        due: text(128).optional(),
      },
      'Created task',
      [['task'], ['title']],
    ),
    update_task: write('Modify a task.', { ...task, changes }, 'Updated task'),
    complete_task: write('Mark a task complete.', task, 'Completed task'),
    delete_task: remove('Delete a task.', task, 'Deletion acknowledgment'),
  },
  'google-sheets': {
    create_spreadsheet: write('Create a spreadsheet.', { title: text() }, 'Spreadsheet ID'),
    get_spreadsheet: read(
      'Inspect a spreadsheet and its worksheets.',
      { spreadsheetId: id },
      'Spreadsheet metadata',
    ),
    batch_update: write(
      'Modify worksheets, cells or formatting.',
      { spreadsheetId: id, requests },
      'Batch replies',
    ),
    get_values: read(
      'Read a range of cells.',
      { ...range, valueRenderOption: text(64).optional() },
      'Cell values',
    ),
    update_values: write('Replace values in a range.', values, 'Updated range and cell count'),
    append_values: write(
      'Append rows to a table.',
      { ...values, insertDataOption: z.enum(['INSERT_ROWS', 'OVERWRITE']).optional() },
      'Appended range',
    ),
  },
  'google-docs': {
    get_document: read('Retrieve document content and structure.', { documentId: id }, 'Document'),
    create_document: write('Create a blank Google document.', { title: text().optional() }, 'Document ID'),
    batch_update: write(
      'Insert text or edit formatting and document structure.',
      { documentId: id, requests },
      'Batch replies',
    ),
  },
  'google-photos': {
    list_media_items: read('List available photos and videos.', photoPage, 'Media items'),
    search_media_items: read(
      'Find available items by album or filter.',
      { ...photoPage, albumId: id.optional(), filters: record.optional() },
      'Matching media',
    ),
    create_album: write('Create an album.', { title: text() }, 'Album ID'),
  },
  'google-maps': {
    geocode: read(
      'Find coordinates for an address.',
      { address: text(1024), ...places },
      'Geocoding matches',
    ),
    reverse_geocode: read(
      'Find addresses for coordinates.',
      {
        latlng: text(128).optional(),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        language: places.language,
      },
      'Matching addresses',
      [['latlng'], ['lat', 'lng']],
    ),
    place_text_search: read(
      'Search for places by name or location.',
      { queryText: text(1024).optional(), query: text(1024).optional(), ...places },
      'Matching places',
      [['queryText'], ['query']],
    ),
  },
  youtube: {
    search_videos: read(
      'Search YouTube.',
      {
        ...page,
        q: text(1024).optional(),
        query: text(1024).optional(),
        part: id.optional(),
        type: text(64).optional(),
        order: text(64).optional(),
      },
      'Search results',
      [['q'], ['query']],
    ),
    list_videos: read(
      'Inspect videos by ID or chart.',
      {
        ids: ids.optional(),
        part: id.optional(),
        chart: text(64).optional(),
        regionCode: text(8).optional(),
        maxResults: int.optional(),
      },
      'Video details',
      [['ids'], ['chart']],
    ),
    list_channels: read(
      'Inspect channels by handle, IDs or ownership.',
      {
        ids: ids.optional(),
        mine: z.literal(true).optional(),
        forHandle: id.optional(),
        part: id.optional(),
      },
      'Channel details',
      [['ids'], ['mine'], ['forHandle']],
    ),
    list_captions: read(
      'List caption tracks available to this account.',
      { videoId: id },
      'Caption track IDs',
    ),
    download_caption: read('Read captions when authorized for the video.', { captionId: id }, 'Caption text'),
    list_playlists: read('Find playlists for a channel.', { channelId: id }, 'Playlists'),
    list_playlist_items: read('Inspect playlist videos.', { playlistId: id }, 'Playlist entries'),
    add_to_playlist: write('Add a video to a playlist.', { playlistId: id, videoId: id }, 'New entry'),
  },
  figma: {
    get_file: read('Read the Figma file tree.', { ...file, depth: int.optional() }, 'File tree'),
    get_file_nodes: read(
      'Retrieve selected nodes in a file.',
      { ...file, nodeIds: ids, depth: int.optional() },
      'Node map',
    ),
    list_team_projects: read('Find projects for a team.', { teamId: id }, 'Project list'),
    export_images: read(
      'Render selected nodes as images.',
      { ...file, ids: strings, format: text(16).optional() },
      'Rendered image URLs',
    ),
    list_comments: read('List comments on a design.', file, 'Comments'),
    add_comment: send('Post a design comment.', { ...file, message: text(8000) }, 'Posted comment'),
    delete_comment: remove('Delete a design comment.', { ...file, commentId: id }, 'Deletion acknowledgment'),
  },
  'email-triggers': {
    get_config: read('Check whether email triggers are configured.', {}, 'Configuration status'),
    send_test_event: send(
      'Send a test event to the configured webhook.',
      { payload: record.optional(), subject: text().optional() },
      'Webhook acknowledgment',
    ),
  },
  'google-calendar': {
    list_events: read(
      'Retrieve events from a calendar.',
      {
        ...page,
        calendarId,
        timeMin: time.optional(),
        timeMax: time.optional(),
        q: text(1024).optional(),
        orderBy: text(64).optional(),
        singleEvents: bool,
      },
      'Calendar events',
    ),
    create_event: write(
      'Create an event from simple fields or an event object.',
      { calendarId, ...event, summary: text().optional(), description: text(8000).optional() },
      'Created event',
      [['event'], ['summary', 'startDateTime', 'endDateTime']],
    ),
    delete_event: remove('Delete a calendar event.', { calendarId, eventId: id }, 'Deletion acknowledgment'),
    update_event: write(
      'Change calendar event fields.',
      { calendarId, eventId: id, changes },
      'Updated event',
    ),
    free_busy: read(
      'Check calendar availability.',
      { timeMin: time, timeMax: time, calendarIds: strings.optional() },
      'Busy periods by calendar',
    ),
  },
  'google-drive': {
    list_files: read(
      'Search for files and folders using Drive query syntax.',
      {
        ...photoPage,
        query: record.optional(),
        q: text(2000).optional(),
        orderBy: id.optional(),
        fields: text(2000).optional(),
        spaces: text(128).optional(),
      },
      'Files and next page token',
    ),
    get_file: read(
      'Read metadata for a Drive file.',
      { ...directory, fields: text(2000).optional(), supportsAllDrives: bool },
      'File metadata',
    ),
    create_folder: write(
      'Create a Drive folder.',
      { name: id, parents: ids.optional(), fields: text(2000).optional(), supportsAllDrives: bool },
      'New folder ID',
    ),
    delete_file: remove('Permanently remove a file.', directory, 'Deletion acknowledgment'),
    download_file: read(
      'Read a stored file. For Google-native files use export_file.',
      { ...directory, offset },
      'Base64 data and nextOffset, null at end',
    ),
    export_file: read(
      'Export a Google-native file in the requested format.',
      { ...directory, mimeType: id, offset },
      'Base64 data and nextOffset, null at end',
    ),
    upload_text: write(
      'Upload a text file.',
      { name: id, text: text(1000000), parentId: id.optional() },
      'Uploaded file metadata',
    ),
    list_permissions: read('Inspect file sharing.', directory, 'File permissions'),
    share_file: send(
      'Grant another account access to a file.',
      { ...directory, email: header, role: z.enum(['reader', 'commenter', 'writer']) },
      'New permission',
    ),
    revoke_permission: remove(
      'Revoke access to a file.',
      { ...directory, permissionId: id },
      'Revocation acknowledgment',
    ),
  },
  gmail: {
    list_messages: read(
      'Search mail using Gmail query syntax.',
      { userId, q: text(2000).optional(), includeSpamTrash: bool, ...page },
      'Message and thread IDs',
    ),
    get_message: read(
      'Read an email or its metadata.',
      { userId, messageId: text(), format: z.enum(['full', 'metadata', 'minimal', 'raw']).optional() },
      'Message details',
    ),
    send_message: send(
      'Send an email using one body format. Raw MIME alone requires preauthorized send access.',
      {
        userId,
        ...addresses,
        ...gmailBody,
        to: recipients.optional(),
        subject: header.optional(),
        raw: text(200000).optional(),
        threadId: id.optional(),
      },
      'Sent message ID',
      [['raw'], ['to', 'subject', 'text'], ['to', 'subject', 'html']],
    ),
    create_draft: write('Save an unsent draft.', { ...addresses, ...gmailBody }, 'Draft ID', [
      ['text'],
      ['html'],
    ]),
    reply: send(
      'Reply to a thread using the original Message-ID header.',
      { to: recipients, subject: header, text: text(200000), threadId: id, inReplyTo: header },
      'Reply ID',
    ),
    list_labels: read('List Gmail labels.', {}, 'Label names and IDs'),
    create_label: write('Create a mailbox label.', { name: id }, 'Label ID'),
    modify_labels: write(
      'Apply or remove message labels.',
      { messageId: text(), addLabelIds: strings.optional(), removeLabelIds: strings.optional() },
      'Updated message labels',
      [['addLabelIds'], ['removeLabelIds']],
    ),
    get_attachment: read(
      'Read attachment bytes using the message and attachment IDs.',
      { messageId: text(), attachmentId: text(4096), offset },
      'Base64 data and nextOffset, null at end',
    ),
  },
  'microsoft-outlook': {
    list_messages: read('Find Outlook mail using Graph filters.', outlook, 'Messages'),
    send_message: send(
      'Send an Outlook email.',
      {
        ...addresses,
        body: text(40000).optional(),
        text: text(40000).optional(),
        html: bool,
        saveToSentItems: bool,
      },
      'Submission acknowledgment',
      [['body'], ['text']],
    ),
    list_events: read('List Outlook calendar events.', outlook, 'Calendar events'),
    create_event: write(
      'Create an Outlook event with optional attendees.',
      {
        ...event,
        subject: text().optional(),
        html: bool,
        body: text(40000).optional(),
        attendees: recipients.optional(),
      },
      'Created event',
      [['event'], ['subject', 'startDateTime', 'endDateTime']],
    ),
  },
  dropbox: {
    list_folder: read(
      'Browse Dropbox. Omit the path for the root.',
      { path: z.string().max(1024).optional(), recursive: bool },
      'Folder entries',
    ),
    create_folder: write(
      'Create a Dropbox folder.',
      { path: text(1024), autorename: bool },
      'New folder metadata',
    ),
    delete_path: remove('Delete a file or folder.', { path: text(1024) }, 'Deleted item metadata'),
    upload_text: write(
      'Upload text to Dropbox.',
      {
        path: text(1024),
        content: text(1000000),
        mode: text(32).optional(),
        autorename: bool,
        mute: bool,
        strict_conflict: bool,
      },
      'Uploaded file metadata',
    ),
  },
  miro: {
    list_boards: read(
      'Browse accessible boards.',
      { limit: int.optional(), cursor: id.optional() },
      'Boards and pagination',
    ),
    create_board: write(
      'Create a Miro board.',
      { name: id, description: text(1000).optional() },
      'Created board',
    ),
  },
  canva: {
    list_designs: read(
      'Search available designs.',
      {
        query: record.optional(),
        cursor: id.optional(),
        ownership: text(64).optional(),
        search: text().optional(),
        sort_by: text(128).optional(),
        limit: int.optional(),
      },
      'Design results',
    ),
    get_design: read('Read a design.', design, 'Design metadata'),
    get_design_pages: read('Inspect the pages of a design.', design, 'Design pages'),
    get_export_formats: read('Check supported formats for a design.', design, 'Supported formats'),
    create_design: write(
      'Create a design using a preset, size or asset.',
      {
        title: id.optional(),
        assetId: id.optional(),
        designType: changes.optional(),
        presetName: text(128).optional(),
        width: int.optional(),
        height: int.optional(),
      },
      'New design',
    ),
    create_export_job: write(
      'Start an export using a format object or formatType.',
      {
        ...design,
        format: changes.optional(),
        formatType: text(64).optional(),
        pages: z.array(int).optional(),
        exportQuality: id.optional(),
      },
      'Export job ID',
      [['format'], ['formatType']],
    ),
    get_export_job: read(
      'Check the status of an export.',
      { exportId: id },
      'Job status and available links',
    ),
    poll_export_job: read(
      'Wait for a design export to finish.',
      { exportId: id, intervalMs: int.optional(), timeoutMs: int.optional() },
      'Latest job status and available links',
    ),
    list_folders: read('Browse folder contents.', { folderId: id }, 'Folder items'),
    create_folder: write('Create a Canva folder.', { name: id, parentId: id }, 'Created folder'),
    list_brand_templates: read('Find available brand templates.', {}, 'Brand templates'),
    get_template_dataset: read(
      'Inspect fields available for autofill.',
      { templateId: id },
      'Template fields',
    ),
    create_autofill_job: write(
      'Create a design from template field data.',
      { templateId: id, data: changes },
      'Autofill job ID',
    ),
    get_autofill_job: read('Check design autofill progress.', { jobId: id }, 'Autofill job status'),
    update_design: write(
      'Start an autofill update for an eligible Canva design.',
      { ...design, data: changes },
      'Autofill job ID',
    ),
  },
} satisfies Record<AppConnectorExtensionId, Record<string, ReturnType<typeof read>>>;

const recovery: Record<AppConnectorRisk, string> = {
  read: 'Verify the account, permissions, filters and object IDs before retrying.',
  write: 'Read the affected object first. Correct the request only if the change was not already applied.',
  send: 'Check the destination and delivery state. Do not send again if delivery is uncertain.',
  delete: 'Verify the target and current state. Do not retry if already removed.',
};

// Generate JSON Schema only for requested connectors. Runtime validation and discovery must agree.
const cache = new Map<
  string,
  { spec: AppConnectorActionSpec; validator: z.ZodType<Record<string, unknown>> }
>();
function definitions(connector: string): Record<string, ReturnType<typeof read>> {
  if (!Object.hasOwn(catalog, connector)) return {};
  const dedicated = catalog[connector as AppConnectorExtensionId];
  return connector === 'obsidian' || connector === 'email-triggers' ? dedicated : { ...dedicated, request };
}

function resolve(connector: string, action: string) {
  const key = connector + ':' + action;
  const cached = cache.get(key);
  if (cached) return cached;
  const actions = definitions(connector);
  if (!Object.hasOwn(actions, action)) return;
  const { fields, risk, result, description, alternatives } = actions[action];
  const validator = z.strictObject(fields);
  const { $schema: _draft, ...schema } = z.toJSONSchema(validator, { target: 'draft-7' });
  const inputSchema = schema as AppConnectorActionSpec['inputSchema'];
  if (alternatives) inputSchema.anyOf = alternatives.map((required) => ({ required }));
  const spec: AppConnectorActionSpec = {
    connector: connector as AppConnectorExtensionId,
    action,
    risk,
    result,
    description,
    inputSchema,
    recovery: recovery[risk],
  };
  cache.set(key, { spec, validator });
  return { spec, validator };
}

export function listAppConnectorActions(connector: string): AppConnectorActionSpec[] {
  return Object.keys(definitions(connector)).map((name) => resolve(connector, name)!.spec);
}

export function getAppConnectorAction(connector: string, action: string) {
  return resolve(connector, action)?.spec;
}

export function validateAppConnectorArgs(
  connector: string,
  action: string,
  args: unknown,
): Record<string, unknown> {
  const entry = resolve(connector, action);
  if (!entry)
    throw new Error('Unknown connector action. Use app_connector_discover to check available actions.');
  const checked = entry.validator.safeParse(args === undefined ? {} : args);
  if (!checked.success) {
    const problems = checked.error.issues
      .slice(0, 4)
      .map((issue) => (issue.path.length ? 'args.' + issue.path.join('.') : 'args') + ' ' + issue.message);
    throw new Error(
      'Invalid connector arguments. ' +
        problems.join('. ') +
        '. Check the action schema with app_connector_discover.',
    );
  }
  const choices = entry.spec.inputSchema.anyOf;
  if (
    choices &&
    !choices.some(({ required }) => required.every((field) => checked.data[field] !== undefined))
  ) {
    throw new Error(
      'Supply ' + choices.map(({ required }) => required.join(' + ')).join(' or ') + ' in args.',
    );
  }
  if (connector === 'gmail' && (action === 'send_message' || action === 'create_draft')) {
    if (
      checked.data.raw !== undefined &&
      Object.keys(checked.data).some((k) => !['raw', 'userId', 'threadId'].includes(k))
    ) {
      throw new Error('Provide either raw MIME or individual message fields. Do not mix them.');
    }
    if (checked.data.text !== undefined && checked.data.html !== undefined) {
      throw new Error('Choose a single email body format, text or html.');
    }
  }
  return checked.data;
}
