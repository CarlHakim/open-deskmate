import { createHash, randomUUID } from 'node:crypto';
import { getAgent } from '../../store/agents';
import { buildSessionsForWeb } from '../../store/buildTaskHistory';
import { getTasks } from '../../store/taskHistory';
import { stringField, type WebContext } from './context';

interface Hit {
  taskId: string;
  buildMode: boolean;
  title: string;
  snippet: string;
  messageId?: string;
}
interface Position {
  scope: string;
  expires: number;
  taskId: string;
  field: number;
  offset: number;
}

// Keep neither an index nor copies of messages or queries. A position is only
// a hint into the current history. Recheck all permissions on every page.
const positions = new Map<string, Position>();
function remember(scope: string, taskId: string, field: number, offset: number) {
  const now = Date.now();
  for (const [id, position] of positions) if (position.expires <= now) positions.delete(id);
  if (positions.size >= 128) positions.delete(positions.keys().next().value!);
  const id = randomUUID();
  positions.set(id, { scope, taskId, field, offset, expires: now + 5 * 60_000 });
  return id;
}

function snippet(text: string, start: number, length: number) {
  const lo = Math.max(0, start - 60);
  const hi = Math.min(text.length, start + length + 80);
  return (lo ? '…' : '') + text.slice(lo, hi).replace(/\s+/g, ' ') + (hi < text.length ? '…' : '');
}

export function search(ctx: WebContext, input: Record<string, unknown>): { results: Hit[]; cursor?: string } {
  ctx.require('chat');
  const agentId = stringField(input.agentId);
  const query = stringField(input.query, 160).trim();
  // Inbox and older Web clients search both modes within their existing grants.
  const mode = input.mode;
  if (mode !== undefined && mode !== 'chat' && mode !== 'build') throw new Error('Invalid conversation mode.');
  if (getAgent(agentId)?.id !== agentId) throw new Error('Choose an active agent.');
  const scope = createHash('sha256')
    .update(JSON.stringify([ctx.deviceId, agentId, query, mode]))
    .digest('hex');
  const position = input.cursor === undefined ? undefined : positions.get(stringField(input.cursor, 64));
  const expired = 'Search has changed or expired. Search again.';
  if (input.cursor !== undefined && (!position || position.scope !== scope || position.expires <= Date.now()))
    throw new Error(expired);

  // Incognito is excluded even on its originating device. Neither an unlisted
  // child nor a project outside this device's scope should produce a snippet.
  const tasks = getTasks(agentId).filter(
    (task) =>
      task.agentId === agentId &&
      !task.hiddenFromHistory &&
      !task.parentTaskId &&
      (!task.privacyMode || task.privacyMode === 'normal') &&
      (mode === undefined || !!task.buildMode === (mode === 'build')) &&
      (!task.buildMode || ctx.grants.includes('build')) &&
      ctx.visible(task)
  );
  const first = position ? tasks.findIndex((t) => t.id === position.taskId) : 0;
  if (first < 0) throw new Error(expired);
  const sessions = tasks.some((t) => t.buildMode) ? buildSessionsForWeb(agentId) : undefined;
  const literal = new RegExp(query.replace(/[.*+?^$|[\]\\(){}]/g, '\\$&'), 'iu');
  const results: Hit[] = [];
  let fieldsLeft = 800;
  let charsLeft = 1024 * 1024;
  let field = position?.field ?? -2;
  let offset = position?.offset ?? 0;
  for (let i = first; i < tasks.length; i++, field = -2, offset = 0) {
    const task = tasks[i];
    if (i - first >= 80 || results.length >= 20)
      return { results, cursor: remember(scope, task.id, field, offset) };
    const title = (task.buildMode && sessions?.get(task.id)?.title) || task.summary || '';
    // Negative fields cover the display title and original prompt. A single
    // hit opens the whole conversation, including further matching messages.
    for (; field < task.messages.length; field++, offset = 0) {
      if (fieldsLeft-- <= 0 || !charsLeft) return { results, cursor: remember(scope, task.id, field, offset) };
      const message = field >= 0 ? task.messages[field] : undefined;
      if (message && message.type !== 'user' && message.type !== 'assistant') continue;
      const text = field === -2 ? title : field === -1 ? task.prompt : message?.content;
      if (typeof text !== 'string' || offset >= text.length) continue;
      const end = Math.min(text.length, offset + charsLeft);
      // Overlap page boundaries so a match can straddle two chunks.
      const match = literal.exec(text.slice(offset, end + query.length - 1));
      charsLeft -= end - offset;
      if (match) {
        results.push({
          taskId: task.id,
          buildMode: !!task.buildMode,
          title: (title || task.prompt).slice(0, 180),
          snippet: snippet(text, offset + match.index, match[0].length),
          ...(message ? { messageId: message.id } : {}),
        });
        break;
      }
      if (end < text.length) return { results, cursor: remember(scope, task.id, field, end) };
    }
  }
  return { results };
}
