import { randomUUID } from 'node:crypto';
import { getGatewayConfig } from '../store/gatewayConfig';
import type { MessagingContact, MessagingTargetKind } from '@accomplish/shared';
import { getGatewayConnectorDiscovery } from '../store/gatewayConnectorDiscovery';
import { allowedMessagingTarget } from './messaging-policy';
import {
  bridgeSupports,
  decodeMedia,
  hasDirectMessagingProvider,
  localMessagingBridge,
  nativeBridgeActions,
} from './messaging-catalog';
import {
  assertMessagingTarget,
  record,
  rows,
  segment,
  string,
  type Fields,
  type MessagingHttp,
  type ProviderRequest,
} from './messaging-http';

// Do not expose provider headers, signed URLs, tokens or arbitrary event metadata to the model.
function requireReceipt(ok: unknown) {
  if (!ok)
    throw Error(
      'A matching provider receipt was not returned. Check the conversation before repeating a change.',
    );
}
function receipt(id: unknown, expected?: string, thread?: unknown) {
  const messageId = string(id);
  const threadId = string(thread);
  requireReceipt(messageId && (!expected || messageId === expected));
  return { messageId, ...(threadId && { threadId }) };
}
function lastPart(value: unknown) {
  return string(value).split('/').pop() || '';
}
function normalizeMessage(row: Fields) {
  const content = record(row.content);
  const event = record(row.event);
  const attachments = Array.isArray(row.files)
    ? row.files
    : Array.isArray(row.attachments)
      ? row.attachments
      : row.attachment;
  return {
    messageId: string(
      row.ts || row.event_id || row.guid || row.messageId || row.id || lastPart(row.name) || row.message_id,
    ),
    author: string(
      record(row.author).username ||
        record(row.sender).displayName ||
        record(record(row.from).user).displayName ||
        row.actorDisplayName ||
        row.user ||
        row.user_id ||
        row.sender ||
        row.author,
    ),
    text: string(
      row.text ||
        content.body ||
        row.message ||
        (row.content && typeof row.content === 'string' && row.content) ||
        record(row.body).content ||
        event.text,
    ).slice(0, 2000),
    at:
      string(
        row.ts ||
          row.dateCreated ||
          row.timestamp ||
          row.origin_server_ts ||
          row.create_at ||
          row.createdDateTime ||
          row.createTime,
      ) || undefined,
    threadId: string(row.thread_ts || row.root_id || record(row.thread).name) || undefined,
    attachmentIds: Array.isArray(attachments)
      ? attachments.map((a) => string(record(a).id || record(a).name)).filter(Boolean)
      : Array.isArray(row.file_ids)
        ? row.file_ids.map(string).filter(Boolean)
        : content.url
          ? [string(row.event_id)]
          : undefined,
  };
}
function messageList(list: Fields[], args: Fields) {
  const query = string(args.query).toLowerCase();
  const scanned = list.slice(0, Number(args.limit ?? 15)).map(normalizeMessage);
  return {
    scanned: scanned.length,
    messages: scanned.filter((m) => !query || m.text.toLowerCase().includes(query)),
  };
}
function confirmedMessage(row: Fields, expected: string) {
  const data = normalizeMessage(row);
  requireReceipt(data.messageId === expected);
  return data;
}
function mediaFor({ args }: ProviderRequest) {
  if (typeof args.base64 !== 'string' || args.filePath !== undefined)
    throw Error('The task must authorize the attachment before sending.');
  const bytes = decodeMedia(args.base64);
  const mimeType = string(args.mimeType) || 'application/octet-stream';
  const name = string(args.name) || 'attachment';
  return {
    bytes,
    mimeType,
    name,
    caption: string(args.caption),
    blob: new Blob([new Uint8Array(bytes)], { type: mimeType }),
  };
}
function contacts(input: ProviderRequest, items: MessagingContact[]) {
  const q = string(input.args.query).toLowerCase();
  const unique = new Map<string, MessagingContact>();
  for (const item of items) {
    if (
      !item.id ||
      !allowedMessagingTarget(input.config, item.kind, item.id) ||
      (q && !item.name.toLowerCase().includes(q) && !item.id.toLowerCase().includes(q))
    )
      continue;
    const k = item.kind + ':' + item.id;
    if (!unique.has(k)) unique.set(k, { id: item.id, kind: item.kind, name: item.name.slice(0, 160) });
  }
  return { contacts: [...unique.values()].slice(0, Number(input.args.limit ?? 15)) };
}
export function localMessagingContacts(input: ProviderRequest) {
  const { config, action } = input;
  const entries: MessagingContact[] = [...(config.contacts ?? [])];
  function add(kind: MessagingTargetKind, ids: { id: string }[]) {
    for (const { id } of ids) entries.push({ name: id, id, kind });
  }
  if (config.recordObservedIds !== false && getGatewayConfig().recordConnectorDiscovery !== false) {
    const observed = getGatewayConnectorDiscovery(config.id, config.instanceId);
    add('dm', observed.userIds);
    if (action === 'list_conversations') {
      add('group', observed.groupIds);
      add('channel', observed.channelIds);
    }
  }
  return contacts(input, entries);
}

async function telegram(input: ProviderRequest, http: MessagingHttp, onForwardText?: (text: string) => void) {
  const { args: a, targetId: chat_id, action } = input;
  const message_id = Number(a.messageId);
  if (
    a.messageId !== undefined &&
    (!Number.isSafeInteger(message_id) || message_id <= 0 || String(message_id) !== a.messageId)
  )
    throw Error('Provide a Telegram numeric message ID.');
  const ref = { chat_id, message_id };
  function sent(data: Fields, expected?: string) {
    const destination = string(record(data.chat).id);
    if (destination && !string(chat_id).startsWith('@')) requireReceipt(destination === chat_id);
    // Ordinary replies can also carry a thread ID. Only forum topics form
    // separate conversations on the inbound Telegram path.
    return receipt(data.message_id, expected, data.is_topic_message ? data.message_thread_id : undefined);
  }
  switch (action) {
    case 'reply': {
      const data = await http.json('/sendMessage', {
        body: { chat_id, text: a.text, reply_parameters: { message_id } },
      });
      return sent(data);
    }
    case 'react':
      requireReceipt(
        (await http.call('/setMessageReaction', {
          body: { ...ref, reaction: [{ type: 'emoji', emoji: a.emoji }] },
        })) === true,
      );
      return receipt(message_id);
    case 'delete':
      requireReceipt((await http.call('/deleteMessage', { body: ref })) === true);
      return receipt(message_id);
    case 'edit': {
      const data = await http.json('/editMessageText', { body: { ...ref, text: a.text } });
      return sent(data, string(a.messageId));
    }
    case 'forward': {
      const data = await http.json('/forwardMessage', { body: { ...ref, from_chat_id: a.sourceId } });
      const result = sent(data);
      // The forward's content belongs only in the destination's reply context.
      // Keep it out of the action result and delivery log.
      onForwardText?.(string(data.text) || string(data.caption));
      return result;
    }
    case 'send_file':
    case 'send_image':
    case 'send_voice': {
      const media = mediaFor(input);
      const [method, field] =
        action === 'send_file'
          ? ['sendDocument', 'document']
          : action === 'send_image'
            ? ['sendPhoto', 'photo']
            : ['sendVoice', 'voice'];
      const form = new FormData();
      form.set('chat_id', string(chat_id));
      form.set(field, media.blob, media.name);
      if (media.caption) form.set('caption', media.caption);
      return sent(await http.json('/' + method, { body: form }));
    }
  }
}

async function discord(input: ProviderRequest, http: MessagingHttp) {
  const { args: a, action } = input;
  async function channelId(kind: unknown, id: unknown) {
    if (kind !== 'dm') return segment(id);
    return segment((await http.json('/users/@me/channels', { body: { recipient_id: id } })).id);
  }
  const channel = await channelId(input.targetKind, input.targetId);
  const path = '/channels/' + channel + '/messages';
  const msg = string(a.messageId);
  const item = msg ? path + '/' + segment(msg) : '';
  const mentions = { parse: [], replied_user: false };
  switch (action) {
    case 'get_history':
    case 'search_messages':
      return messageList(rows(await http.call(path, { query: { limit: a.limit ?? 15 } })), a);
    case 'get_message':
      return confirmedMessage(await http.json(item), msg);
    case 'download_attachment': {
      const data = await http.json(item);
      confirmedMessage(data, msg);
      const attachment = rows(data.attachments).find((row) => row.id === a.attachmentId);
      if (!attachment) throw Error('That attachment does not belong to this message.');
      return http.download(string(attachment.url), string(attachment.filename), 'discord');
    }
    case 'send_file':
    case 'send_image': {
      const media = mediaFor(input);
      const form = new FormData();
      form.set('files[0]', media.blob, media.name);
      form.set(
        'payload_json',
        JSON.stringify({ content: media.caption || undefined, allowed_mentions: mentions }),
      );
      return receipt((await http.json(path, { body: form })).id);
    }
    case 'edit':
      return receipt(
        (await http.json(item, { method: 'PATCH', body: { content: a.text, allowed_mentions: mentions } }))
          .id,
        msg,
      );
    case 'delete':
      requireReceipt((await http.call(item, { method: 'DELETE' })) === null);
      return receipt(msg);
    case 'react':
      requireReceipt(
        (await http.call(item + '/reactions/' + segment(a.emoji) + '/@me', { method: 'PUT' })) === null,
      );
      return receipt(msg);
    case 'reply':
    case 'forward': {
      const forward = action === 'forward';
      const source = forward ? await channelId(a.sourceKind, a.sourceId) : undefined;
      const data = await http.json(path, {
        body: {
          content: forward ? undefined : a.text,
          allowed_mentions: mentions,
          message_reference: {
            type: forward ? 1 : 0,
            channel_id: source,
            message_id: msg,
            fail_if_not_exists: true,
          },
        },
      });
      return receipt(data.id);
    }
  }
}

async function slack(input: ProviderRequest, http: MessagingHttp) {
  const { args: a, action } = input;
  let channel = input.targetId;
  if (input.targetKind === 'dm' && channel && /^[UW][A-Z0-9]+$/.test(channel) && action !== 'send') {
    // Read operations never open a new Slack DM. Resolve IDs only within existing conversations.
    const conversations = await http.json('/users.conversations', { query: { types: 'im', limit: 200 } });
    const match = rows(conversations.channels).find((c) => c.user === channel && c.is_im === true);
    channel = string(match?.id);
    if (!channel) throw Error('No existing Slack DM found for this contact. Choose the exact conversation.');
  }
  const ts = string(a.messageId);
  const limit = a.limit ?? 15;
  const history = async (query: Fields = {}) =>
    rows((await http.json('/conversations.history', { query: { channel, limit, ...query } })).messages);
  switch (action) {
    case 'list_contacts':
    case 'search_contacts': {
      const people = await http.json('/users.list', { query: { limit: 200 } });
      const members = rows(people.members)
        .filter((m) => !m.deleted && !m.is_bot)
        .map((m) => ({ id: string(m.id), kind: 'dm' as const, name: string(m.real_name || m.name || m.id) }));
      return contacts(input, members);
    }
    case 'list_channels': {
      const data = await http.json('/conversations.list', {
        query: { exclude_archived: true, types: 'public_channel,private_channel', limit: 200 },
      });
      return contacts(
        input,
        rows(data.channels).map((c) => ({ id: string(c.id), name: string(c.name || c.id), kind: 'channel' })),
      );
    }
    case 'get_history':
    case 'search_messages':
      return messageList(await history(), a);
    case 'get_thread':
      return messageList(
        rows((await http.json('/conversations.replies', { query: { channel, ts, limit } })).messages),
        a,
      );
    case 'get_message':
    case 'download_attachment': {
      const [data] = await history({ oldest: ts, latest: ts, inclusive: true, limit: 1 });
      if (!data) throw Error('No matching message in this channel.');
      const message = confirmedMessage(data, ts);
      if (action === 'get_message') return message;
      const file = rows(data.files).find((row) => row.id === a.attachmentId);
      if (!file) throw Error('That attachment does not belong to this message.');
      return http.download(string(file.url_private_download || file.url_private), string(file.name), 'slack');
    }
    case 'get_unread': {
      const info = await http.json('/conversations.info', { query: { channel } });
      const oldest = string(record(info.channel).last_read);
      if (!oldest) throw Error('This token cannot read the channel read marker.');
      return messageList(await history({ oldest }), a);
    }
    case 'mark_read':
      await http.json('/conversations.mark', { body: { channel, ts } });
      return receipt(ts);
    case 'react':
      await http.json('/reactions.add', {
        body: { channel, timestamp: ts, name: string(a.emoji).replace(/^:|:$/g, '') },
      });
      return receipt(ts);
    case 'edit':
      return receipt((await http.json('/chat.update', { body: { channel, ts, text: a.text } })).ts, ts);
    case 'delete':
      return receipt((await http.json('/chat.delete', { body: { channel, ts } })).ts, ts);
    case 'send':
    case 'reply': {
      const data = await http.json('/chat.postMessage', {
        body: { channel, text: a.text, thread_ts: ts || undefined },
      });
      return receipt(data.ts, undefined, record(data.message).thread_ts || data.thread_ts || ts);
    }
    case 'send_file':
    case 'send_image': {
      const f = mediaFor(input);
      const ticket = await http.json('/files.getUploadURLExternal', {
        body: new URLSearchParams({ filename: f.name, length: String(f.bytes.length) }),
      });
      if (!ticket.file_id || !ticket.upload_url) throw Error('Missing Slack upload information.');
      await http.uploadSlack(string(ticket.upload_url), f.bytes);
      const result = await http.json('/files.completeUploadExternal', {
        body: {
          channel_id: channel,
          files: [{ id: ticket.file_id, title: f.name }],
          initial_comment: f.caption || undefined,
        },
      });
      requireReceipt(rows(result.files).some((file) => file.id === ticket.file_id));
      return { fileId: ticket.file_id };
    }
  }
}

async function matrix(input: ProviderRequest, http: MessagingHttp) {
  const { args: a, targetId, action } = input;
  const root = '/_matrix/client/v3';
  if (action === 'list_channels') {
    const rooms = await http.json(root + '/joined_rooms');
    if (!Array.isArray(rooms.joined_rooms)) throw Error('Missing Matrix rooms.');
    return contacts(
      input,
      rooms.joined_rooms.map((id) => ({ id: string(id), name: string(id), kind: 'channel' })),
    );
  }
  const room = root + '/rooms/' + segment(targetId);
  const event = string(a.messageId);
  const query = { limit: a.limit ?? 15, dir: 'b' };
  async function send(content: Fields, type = 'm.room.message') {
    const data = await http.json(room + '/send/' + type + '/' + randomUUID(), {
      method: 'PUT',
      body: content,
    });
    return receipt(data.event_id);
  }
  const reference = { event_id: event };
  const text = { msgtype: 'm.text', body: a.text };
  switch (action) {
    case 'get_history':
    case 'search_messages': {
      const data = await http.json(room + '/messages', {
        query: { ...query, filter: JSON.stringify({ types: ['m.room.message'] }) },
      });
      return messageList(rows(data.chunk), a);
    }
    case 'get_message':
    case 'download_attachment': {
      const data = await http.json(room + '/event/' + segment(event));
      requireReceipt(data.room_id === targetId);
      const message = confirmedMessage(data, event);
      if (action === 'get_message') return message;
      if (a.attachmentId !== event) throw Error('Select the attachment from this event.');
      const content = record(data.content);
      const mxc = /^mxc:\/\/([^/?#]+)\/([^/?#]+)$/.exec(string(content.url));
      if (!mxc) throw Error('Expected unencrypted Matrix media for the selected event.');
      return http.download(
        '/_matrix/client/v1/media/download/' + segment(mxc[1]) + '/' + segment(mxc[2]),
        string(content.body),
      );
    }
    case 'get_thread': {
      const data = await http.json(
        '/_matrix/client/v1/rooms/' + segment(targetId) + '/relations/' + segment(event) + '/m.thread',
        { query },
      );
      return messageList(rows(data.chunk), a);
    }
    case 'send':
      return send(text);
    case 'reply':
      return send({ ...text, 'm.relates_to': { 'm.in_reply_to': reference } });
    case 'edit':
      return send({
        ...text,
        body: '* ' + string(a.text),
        'm.new_content': text,
        'm.relates_to': { ...reference, rel_type: 'm.replace' },
      });
    case 'react':
      return send({ 'm.relates_to': { ...reference, rel_type: 'm.annotation', key: a.emoji } }, 'm.reaction');
    case 'delete':
      return receipt(
        (
          await http.json(room + '/redact/' + segment(event) + '/' + randomUUID(), {
            method: 'PUT',
            body: {},
          })
        ).event_id,
      );
    case 'mark_read':
      await http.json(room + '/receipt/m.read/' + segment(event), { body: {} });
      return receipt(event);
    case 'send_file':
    case 'send_image': {
      const file = mediaFor(input);
      const data = await http.json('/_matrix/media/v3/upload', {
        query: { filename: file.name },
        body: file.bytes,
        mimeType: file.mimeType,
      });
      requireReceipt(string(data.content_uri).startsWith('mxc://'));
      return send({
        msgtype: action === 'send_image' ? 'm.image' : 'm.file',
        body: file.caption || file.name,
        filename: file.name,
        url: data.content_uri,
        info: { mimetype: file.mimeType, size: file.bytes.length },
      });
    }
  }
}

async function teams(input: ProviderRequest, http: MessagingHttp) {
  const { args: a, targetId, action } = input;
  if (action === 'list_channels') {
    const data = await http.json('/me/chats', { query: { $top: 50 } });
    return contacts(
      input,
      rows(data.value).map((c) => ({ id: string(c.id), name: string(c.topic || c.id), kind: 'channel' })),
    );
  }
  const chat = '/chats/' + segment(targetId),
    path = chat + '/messages';
  const id = string(a.messageId),
    item = id ? path + '/' + segment(id) : '';
  const payload = { body: { contentType: 'text', content: a.text } };
  switch (action) {
    case 'get_message':
      return confirmedMessage(await http.json(item), id);
    case 'get_history':
    case 'search_messages':
    case 'get_unread': {
      const query: Fields = { $top: a.limit ?? 15 };
      if (action === 'get_unread') {
        const data = await http.json(chat, { query: { $select: 'id,viewpoint' } });
        const readAt = Date.parse(string(record(data.viewpoint).lastMessageReadDateTime));
        if (!Number.isFinite(readAt)) throw Error('This token cannot read the Teams read marker.');
        query.$orderby = 'createdDateTime desc';
        // Graph allows only lt for createdDateTime. Compare the latest bounded page locally.
        const values = rows((await http.json(path, { query })).value);
        return messageList(
          values.filter((row) => Date.parse(string(row.createdDateTime)) > readAt),
          a,
        );
      }
      return messageList(rows((await http.json(path, { query })).value), a);
    }
    case 'send':
      return receipt((await http.json(path, { body: payload })).id);
    case 'edit':
      requireReceipt((await http.call(item, { method: 'PATCH', body: payload })) === null);
      return receipt(id);
    case 'delete':
      requireReceipt((await http.call('/me' + item + '/softDelete', { method: 'POST' })) === null);
      return receipt(id);
    case 'react':
      requireReceipt((await http.call(item + '/setReaction', { body: { reactionType: a.emoji } })) === null);
      return receipt(id);
  }
}

async function mattermost(input: ProviderRequest, http: MessagingHttp) {
  const { args: a, targetId: channel, action } = input;
  const root = '/api/v4';
  if (action === 'list_channels') {
    const data = await http.call(root + '/users/me/channels');
    return contacts(
      input,
      rows(data).map((c) => ({
        id: string(c.id),
        name: string(c.display_name || c.name || c.id),
        kind: 'channel',
      })),
    );
  }
  const path = root + '/posts',
    id = string(a.messageId),
    item = id ? path + '/' + segment(id) : '';
  const currentUser = async () => segment((await http.json(root + '/users/me')).id);
  const limit = a.limit ?? 15;
  function posts(data: Fields) {
    const map = record(data.posts);
    const order = Array.isArray(data.order) ? data.order : Object.keys(map);
    return messageList(
      order.map((key) => record(map[string(key)])).filter((p) => p.channel_id === channel),
      a,
    );
  }
  async function post(extra: Fields = {}) {
    const data = await http.json(path, {
      body: { channel_id: channel, message: string(a.text || a.caption), ...extra },
    });
    requireReceipt(data.channel_id === channel);
    return receipt(data.id, undefined, data.root_id || extra.root_id);
  }
  switch (action) {
    case 'get_history':
    case 'search_messages':
      return posts(
        await http.json(root + '/channels/' + segment(channel) + '/posts', { query: { per_page: limit } }),
      );
    case 'get_unread': {
      const result = await http.json(
        root + '/users/' + (await currentUser()) + '/channels/' + segment(channel) + '/unread',
      );
      requireReceipt(result.channel_id === channel && typeof result.msg_count === 'number');
      return { unread: result.msg_count, mentions: result.mention_count };
    }
    case 'send':
      return post();
    case 'send_file':
    case 'send_image': {
      const media = mediaFor(input);
      const form = new FormData();
      form.set('channel_id', string(channel));
      form.set('files', media.blob, media.name);
      const file = rows((await http.json(root + '/files', { body: form })).file_infos)[0];
      requireReceipt(file?.id);
      return post({ file_ids: [file.id] });
    }
  }
  // Mattermost post endpoints are global. Verify channel ownership before operating on the ID.
  const data = await http.json(item);
  requireReceipt(data.channel_id === channel && data.id === id);
  switch (action) {
    case 'get_message':
      return confirmedMessage(data, id);
    case 'get_thread':
      return posts(await http.json(item + '/thread'));
    case 'reply':
      return post({ root_id: data.root_id || id });
    case 'delete':
      requireReceipt((await http.json(item, { method: 'DELETE' })).status === 'OK');
      return receipt(id);
    case 'edit':
      return receipt((await http.json(item + '/patch', { method: 'PUT', body: { message: a.text } })).id, id);
    case 'react': {
      const result = await http.json(root + '/reactions', {
        body: {
          post_id: id,
          user_id: await currentUser(),
          emoji_name: string(a.emoji).replace(/^:|:$/g, ''),
        },
      });
      return receipt(result.post_id, id);
    }
    case 'download_attachment': {
      if (!Array.isArray(data.file_ids) || !data.file_ids.includes(a.attachmentId))
        throw Error('That attachment does not belong to this message.');
      const file = root + '/files/' + segment(a.attachmentId);
      const info = await http.json(file + '/info');
      requireReceipt(info.post_id === id);
      return http.download(file, string(info.name));
    }
  }
}

async function googleChat(input: ProviderRequest, http: MessagingHttp) {
  const { args: a, targetId, action } = input;
  if (action === 'list_channels') {
    const data = await http.json('/spaces', { query: { pageSize: a.limit ?? 15 } });
    return contacts(
      input,
      rows(data.spaces ?? []).map((c) => ({
        id: string(c.name),
        name: string(c.displayName || c.name),
        kind: 'channel',
      })),
    );
  }
  const space = '/spaces/' + segment(string(targetId).replace(/^spaces\//, ''));
  const path = space + '/messages';
  const id = string(a.messageId),
    item = id ? path + '/' + segment(id) : '';
  const query: Fields = { pageSize: a.limit ?? 15, orderBy: 'createTime DESC' };
  async function getThread() {
    const parent = await http.json(item);
    const thread = string(record(parent.thread).name);
    requireReceipt(
      parent.name === item.slice(1) &&
        thread.startsWith(space.slice(1) + '/threads/') &&
        /^[\w./-]+$/.test(thread),
    );
    return thread;
  }
  switch (action) {
    case 'get_message':
      return confirmedMessage(await http.json(item), id);
    case 'get_history':
    case 'search_messages':
    case 'get_unread':
    case 'get_thread': {
      if (action === 'get_thread') query.filter = 'thread.name = "' + (await getThread()) + '"';
      if (action === 'get_unread') {
        const state = await http.json('/users/me' + space + '/spaceReadState');
        const readAt = Date.parse(string(state.lastReadTime));
        if (!Number.isFinite(readAt)) throw Error('No read marker returned for this space.');
        query.filter = 'createTime > "' + new Date(readAt).toISOString() + '"';
      }
      const data = await http.json(path, { query });
      return messageList(rows(data.messages ?? []), a);
    }
    case 'send':
    case 'reply': {
      const parent = action === 'reply' ? await getThread() : undefined;
      const data = await http.json(path, {
        body: { text: a.text, thread: parent ? { name: parent } : undefined },
        query: parent ? { messageReplyOption: 'REPLY_MESSAGE_OR_FAIL' } : undefined,
      });
      requireReceipt(string(data.name).startsWith(path.slice(1) + '/'));
      const thread = string(record(data.thread).name) || parent;
      if (thread) {
        requireReceipt(thread.startsWith(space.slice(1) + '/threads/') && /^[\w./-]+$/.test(thread));
        if (parent) requireReceipt(thread === parent);
      }
      return receipt(lastPart(data.name), undefined, thread);
    }
    case 'edit': {
      const data = await http.json(item, {
        method: 'PATCH',
        query: { updateMask: 'text' },
        body: { name: item.slice(1), text: a.text },
      });
      return receipt(lastPart(data.name), id);
    }
    case 'delete':
      await http.json(item, { method: 'DELETE' });
      return receipt(id);
    case 'react': {
      const data = await http.json(item + '/reactions', { body: { emoji: { unicode: a.emoji } } });
      requireReceipt(string(data.name).startsWith(item.slice(1) + '/reactions/'));
      return receipt(id);
    }
  }
}

async function bridge(input: ProviderRequest, http: MessagingHttp) {
  const { config, action, args, targetId: peerId, targetKind: peerKind } = input;
  if (nativeBridgeActions(config).some((key) => key === action)) return builtInBridge(input, http);
  const accountId =
    config.accountId || (localMessagingBridge(config) ? config.instanceId : config.id) || config.id;
  const identity = { connector: config.id, accountId, peerKind, peerId };
  if (action === 'send') {
    const endpoint = config.metadata?.send_endpoint || '/connector/v1/send';
    const result = await http.json(endpoint, {
      body: { ...identity, text: args.text, threadId: args.messageId },
    });
    const local = localMessagingBridge(config);
    requireReceipt(
      result.ok === true &&
        ((!local && result.connector === undefined) || result.connector === config.id) &&
        (result.accountId === undefined || result.accountId === accountId) &&
        ((!local && result.peerId === undefined) || result.peerId === peerId),
    );
    return { accepted: true, messageId: string(result.messageId) || undefined };
  }
  if (!bridgeSupports(config, action)) throw Error('This bridge has not enabled the requested operation.');
  // Never proxy arbitrary URLs, methods, headers or opaque operations through provider credentials.
  const result = await http.json('/connector/v1/action', { body: { ...identity, action, args } });
  requireReceipt(
    result.ok === true &&
      result.connector === config.id &&
      result.action === action &&
      result.accountId === accountId &&
      result.peerId === peerId,
  );
  const data = record(result.data);
  if (action === 'get_contact') {
    requireReceipt(data.id === peerId && data.kind === peerKind);
    return { id: peerId, kind: peerKind, name: string(data.name).slice(0, 160) };
  }
  if (['list_contacts', 'search_contacts', 'list_channels', 'list_conversations'].includes(action)) {
    return contacts(
      input,
      rows(data.contacts)
        .filter((c) => ['dm', 'group', 'channel'].includes(string(c.kind)))
        .map((c) => ({
          name: string(c.name || c.id),
          id: string(c.id),
          kind: c.kind as MessagingTargetKind,
        })),
    );
  }
  if (action === 'download_attachment') {
    const bytes = decodeMedia(string(data.base64));
    return {
      name:
        string(data.name)
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
          .replace(/^\.+/, '')
          .slice(0, 180) || 'attachment',
      mimeType: string(data.mimeType) || 'application/octet-stream',
      base64: bytes.toString('base64'),
      size: bytes.length,
    };
  }
  if (['search_messages', 'get_history', 'get_thread', 'get_unread'].includes(action))
    return messageList(rows(data.messages), args);
  if (action === 'get_message') return confirmedMessage(data, string(args.messageId));
  return { accepted: true, messageId: string(data.messageId) || undefined };
}

export async function runMessagingProvider(
  input: ProviderRequest,
  http: MessagingHttp,
  onForwardText?: (text: string) => void,
) {
  const { config, args, action } = input;
  if (action === 'forward') assertMessagingTarget(config, args.sourceKind, args.sourceId);
  if (action === 'list_channels' && (config.id === 'telegram' || config.id === 'discord')) {
    const { discoverGatewayConnectorRuntimeTargets } = await import('./gateway-connector-runtimes');
    const items = await discoverGatewayConnectorRuntimeTargets(config.id, config.instanceId);
    return contacts(
      input,
      items
        .filter((c) => c.kind === 'channel' || c.kind === 'group')
        .map((c) => ({ id: c.id, name: c.name, kind: c.kind === 'channel' ? 'channel' : 'group' })),
    );
  }
  let result: unknown;
  switch (config.id) {
    case 'telegram':
      result = await telegram(input, http, onForwardText);
      break;
    case 'discord':
      result = await discord(input, http);
      break;
    case 'slack':
      result = await slack(input, http);
      break;
    case 'matrix':
      result = await matrix(input, http);
      break;
    case 'mattermost':
      result = await mattermost(input, http);
      break;
    case 'msteams':
      result = await teams(input, http);
      break;
    case 'googlechat':
      result = await googleChat(input, http);
      break;
    default:
      result = await bridge(input, http);
  }
  if (result === undefined) throw Error('This provider cannot perform that messaging action.');
  return result;
}

export function usesLocalContacts(input: ProviderRequest) {
  if (!['list_conversations', 'list_contacts', 'search_contacts'].includes(input.action)) return false;
  if (input.config.id === 'slack' && input.action !== 'list_conversations') return false;
  return hasDirectMessagingProvider(input.config.id) || !bridgeSupports(input.config, input.action);
}

async function builtInBridge(input: ProviderRequest, http: MessagingHttp) {
  const { config, action, args: a, targetId: target } = input;
  const meta = config.metadata ?? {};
  switch (config.id) {
    case 'line': {
      const group = input.targetKind === 'group';
      if (!group && input.targetKind !== 'dm') throw Error('Choose a LINE group or direct contact.');
      const profile = await http.json(
        group ? '/group/' + segment(target) + '/summary' : '/profile/' + segment(target),
      );
      requireReceipt((group ? profile.groupId : profile.userId) === target);
      return {
        id: target,
        name: string(group ? profile.groupName : profile.displayName),
        kind: input.targetKind,
      };
    }
    case 'whatsapp': {
      if (input.targetKind !== 'dm') throw Error('Select one WhatsApp Cloud contact.');
      const version = (meta.whatsapp_api_version || 'v22.0').replace(/^v/, '');
      if (!/^\d{1,3}\.\d+$/.test(version)) throw Error('Check the WhatsApp Graph API version.');
      const prefix = '/v' + version + '/' + segment(meta.whatsapp_phone_number_id);
      const body: Fields = { messaging_product: 'whatsapp', recipient_type: 'individual', to: target };
      if (action === 'react') {
        body.type = 'reaction';
        body.reaction = { message_id: a.messageId, emoji: a.emoji };
      } else if (action === 'reply') {
        body.type = 'text';
        body.context = { message_id: a.messageId };
        body.text = { body: a.text };
      } else {
        const file = mediaFor(input);
        const type = action === 'send_image' ? 'image' : action === 'send_file' ? 'document' : 'audio';
        if (type === 'audio' && file.caption) throw Error('WhatsApp voice notes do not support captions.');
        if (type === 'audio' && file.mimeType !== 'audio/ogg')
          throw Error('Use an Ogg Opus recording for WhatsApp voice notes.');
        const form = new FormData();
        form.set('messaging_product', 'whatsapp');
        form.set('type', file.mimeType);
        form.set('file', file.blob, file.name);
        const ticket = await http.json(prefix + '/media', { body: form });
        requireReceipt(ticket.id);
        body.type = type;
        body[type] = {
          id: ticket.id,
          caption: file.caption || undefined,
          filename: type === 'document' ? file.name : undefined,
          voice: type === 'audio' ? true : undefined,
        };
      }
      const result = await http.json(prefix + '/messages', { body });
      return receipt(rows(result.messages)[0]?.id);
    }
    case 'signal': {
      const number = meta.signal_sender || config.accountId;
      const body: Fields = { number, recipients: [target], message: a.text || a.caption || '' };
      if (action === 'reply') {
        if (input.targetKind !== 'dm')
          throw Error('Use a direct Signal conversation when replying by timestamp.');
        const timestamp = Number(a.messageId);
        if (!Number.isSafeInteger(timestamp) || timestamp <= 0)
          throw Error('Enter the original Signal message timestamp.');
        body.quote_timestamp = timestamp;
        body.quote_author = target;
      } else {
        const file = mediaFor(input);
        const name = file.name.replace(/[,;]/g, '_');
        body.base64_attachments = [
          'data:' + file.mimeType + ';filename=' + name + ';base64,' + string(a.base64),
        ];
      }
      return receipt((await http.json(meta.signal_send_endpoint || '/v2/send', { body })).timestamp);
    }
    case 'bluebubbles':
    case 'imessage': {
      const data = await http.json('/api/v1/chat/' + segment(target) + '/message', {
        query: { limit: a.limit ?? 15, sort: 'DESC' },
      });
      requireReceipt(data.status === 200);
      return messageList(rows(data.data), a);
    }
    case 'nextcloud-talk': {
      const room = '/ocs/v2.php/apps/spreed/api/v1/chat/' + segment(target);
      const messageId = Number(a.messageId);
      const response = (payload: Fields) => {
        const ocs = record(payload.ocs);
        requireReceipt(record(ocs.meta).status === 'ok');
        return ocs.data;
      };
      if (action === 'get_history' || action === 'search_messages') {
        const data = await http.call(room, {
          query: { lookIntoFuture: 0, limit: a.limit ?? 15, setReadMarker: 0 },
        });
        return messageList(data === null ? [] : rows(response(record(data))), a);
      }
      if (!Number.isSafeInteger(messageId) || messageId <= 0)
        throw Error('Use the numeric Nextcloud message ID.');
      if (action === 'reply') {
        const result = response(await http.json(room, { body: { message: a.text, replyTo: messageId } }));
        return receipt(record(result).id);
      }
      if (action === 'mark_read')
        response(await http.json(room + '/read', { body: { lastReadMessage: messageId } }));
      else
        response(
          await http.json(
            room + '/' + messageId,
            action === 'edit' ? { method: 'PUT', body: { message: a.text } } : { method: 'DELETE' },
          ),
        );
      return receipt(messageId);
    }
    default:
      throw Error('This messaging bridge does not support this action.');
  }
}
