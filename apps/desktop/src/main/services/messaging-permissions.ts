import { randomBytes } from 'node:crypto';
import type { PermissionRequest, PermissionResponse } from '@accomplish/shared';

export interface MessagingReplyContext {
  session: string;
  sender: string;
  // Only an explicitly trusted user in an authenticated, one-to-one conversation.
  trustedDm: boolean;
  current: () => boolean;
  reply: (text: string) => Promise<void>;
}

type Active = MessagingReplyContext & { taskId: string };
type Challenge = { owner: Active; request: PermissionRequest; expires: number };
const active = new Map<string, Active>();
const challenges = new Map<string, Challenge>();

export function forgetMessagingRequest(requestId: string, taskId: string) {
  for (const [code, challenge] of challenges) {
    if (challenge.owner.taskId === taskId && challenge.request.id === requestId) challenges.delete(code);
  }
}

export function registerMessagingRecipient(taskId: string, context: MessagingReplyContext) {
  const owner = { ...context, taskId };
  active.set(taskId, owner);
  return () => {
    if (active.get(taskId) === owner) active.delete(taskId);
    for (const [code, challenge] of challenges) {
      if (challenge.owner === owner) challenges.delete(code);
    }
  };
}

export function hasMessagingRecipient(taskId: string) {
  return active.has(taskId);
}

function label(value: string | undefined, max = 150) {
  return (value || '')
    .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, max);
}

// Called from both the OpenCode and the file-permission queues. The response is
// sent by the same runtime and destination that received the inbound message.
export async function publishMessagingRequest(request: PermissionRequest): Promise<void> {
  const owner = active.get(request.taskId);
  if (!owner || !owner.current()) return;
  for (const [code, item] of challenges) {
    if (item.expires <= Date.now()) challenges.delete(code);
    else if (item.owner === owner && item.request.id === request.id) return;
  }
  const fallback = 'This task needs a decision. Please review it in OpenDeskMate on the PC.';
  if (!owner.trustedDm || !owner.sender || challenges.size >= 128) {
    await owner.reply(fallback);
    return;
  }
  const code = randomBytes(10).toString('hex');
  let prompt: string;
  if (request.type === 'question') {
    const options = request.options ?? [];
    if (!request.question || options.length > 10 || options.some((o) => o.label.length > 90)) {
      await owner.reply(fallback);
      return;
    }
    prompt = [
      label(request.question, 400),
      ...options.map((opt, i) => i + 1 + '. ' + label(opt.label)),
      'Reply /answer ' +
        code +
        (options.length
          ? request.multiSelect
            ? ' followed by choice numbers, e.g. 1,2'
            : ' followed by a choice number'
          : ' followed by your answer'),
    ].join('\n');
  } else {
    const action =
      request.type === 'file'
        ? [request.fileOperation, request.filePath, request.targetPath].filter(Boolean).join(' ')
        : [request.toolName, request.question].filter(Boolean).join(' ');
    // Never reveal operation contents, secrets or file previews. Ambiguous
    // descriptions require local inspection instead of a misleading preview.
    if (!action || action.length > 400 || (request.type === 'tool' && !request.question)) {
      await owner.reply(fallback);
      return;
    }
    prompt = 'Allow once? ' + label(action, 400) + '\n/approve ' + code + '\n/deny ' + code;
  }
  const expires = Date.now() + Math.min(request.timeoutMs ?? 300000, 300000);
  challenges.set(code, { owner, request, expires });
  try {
    await owner.reply(prompt + '\nOnly this request, for up to five minutes.');
  } catch (error) {
    challenges.delete(code);
    throw error;
  }
}

export function isMessagingDecision(text: string) {
  return /^\/(?:approve|deny|answer)(?:\s|$)/i.test(text.trim());
}

export async function applyMessagingDecision(
  text: string,
  context: MessagingReplyContext,
  decide: (response: PermissionResponse) => Promise<{ ok: boolean }>,
): Promise<void> {
  const match = /^\/(approve|deny|answer)\s+([0-9a-f]{20})(?:\s+([\s\S]+))?$/i.exec(text.trim());
  const code = match?.[2].toLowerCase();
  const challenge = code ? challenges.get(code) : undefined;
  const rejected = 'No matching active request for this conversation. Check OpenDeskMate on the PC.';
  if (!match || !code || !challenge || !context.trustedDm || !context.current())
    return context.reply(rejected);
  const { request, owner, expires } = challenge;
  if (
    expires <= Date.now() ||
    active.get(request.taskId) !== owner ||
    !owner.current() ||
    !owner.trustedDm ||
    !owner.sender ||
    owner.sender !== context.sender ||
    owner.session !== context.session
  ) {
    return context.reply(rejected);
  }
  const command = match[1].toLowerCase();
  const value = match[3]?.trim();
  const response: PermissionResponse = {
    requestId: request.id,
    taskId: request.taskId,
    decision: command === 'deny' ? 'deny' : 'allow',
  };
  if (command === 'answer') {
    if (request.type !== 'question' || !value || value.length > 1000) return context.reply(rejected);
    if (request.options?.length) {
      const options = request.options;
      const indexes = Array.from(new Set(value.split(',').map((s) => Number(s.trim()))));
      if (
        (!request.multiSelect && indexes.length !== 1) ||
        indexes.some((i) => !Number.isInteger(i) || i < 1 || i > options.length)
      ) {
        return context.reply('Choose a number from the options in the request.');
      }
      response.selectedOptions = indexes.map((i) => options[i - 1].label);
    } else response.message = value;
  } else if (value || request.type === 'question') return context.reply(rejected);

  // Consume before awaiting a provider response. A concurrent duplicate cannot win.
  challenges.delete(code);
  const result = await decide(response);
  await context.reply(result.ok ? 'Decision received for this request.' : rejected);
}
