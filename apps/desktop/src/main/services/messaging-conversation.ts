import type { TaskMessage } from '@accomplish/shared';
import { getGatewaySession } from '../store/gatewaySessions';
import { getTask } from '../store/taskHistory';
import type { ResolvedGatewayRoute } from './gateway-routing';

export interface MessagingTurn {
  taskId: string;
  sessionId?: string;
  continuing: boolean;
}

// Resolve after earlier turns in this lane have committed, not at poll time.
// The event ID remains the dedupe key even when several events share a task.
export function resolveMessagingTurn(
  route: ResolvedGatewayRoute,
  eventTaskId: string,
): MessagingTurn | undefined {
  if (getTask(eventTaskId)) return;
  const fresh = { taskId: eventTaskId, continuing: false };
  const saved = getGatewaySession(route.sessionKey);
  if (
    !saved?.taskId ||
    saved.agentId !== route.agentId ||
    saved.channel !== route.channel ||
    saved.accountId !== route.accountId ||
    !saved.taskId.startsWith(route.channel + '_')
  )
    return fresh;

  const task = getTask(saved.taskId, route.agentId);
  if (
    !task ||
    task.privacyMode === 'incognito' ||
    task.buildMode ||
    task.chatDelivery ||
    (task.sessionId && saved.sessionId && task.sessionId !== saved.sessionId)
  )
    return fresh;
  // A local turn may have taken over this task. Never mix that conversation
  // with incoming messages, even when the runner kept the same session ID.
  for (let i = (task.messages?.length ?? 0) - 1; i >= 0; i--) {
    const message = task.messages[i];
    if (message.type !== 'user') continue;
    if (message.content !== saved.lastPrompt) return fresh;
    break;
  }
  return { taskId: task.id, sessionId: saved.sessionId, continuing: true };
}

// Do not send an answer from a previous turn if this one failed or returned no text.
export function latestMessagingAnswer(messages?: TaskMessage[]): string | undefined {
  if (!messages) return;
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i];
    if (item.type === 'user') break;
    if (item.type === 'assistant') return item.content;
  }
}
