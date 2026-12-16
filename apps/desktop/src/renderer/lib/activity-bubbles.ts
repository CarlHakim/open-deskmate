import type { TaskMessage } from '@accomplish/shared';
import type { ActivityBubbleVisibility } from '@/stores/activityBubbleStore';
import { splitAssistantReasoningContent } from './assistant-reasoning';

export type ActivityDisclosure = {
  turnId: string;
  count: number;
  expanded: boolean;
};

// Keep one real message ID as the disclosure's anchor so a virtualized row
// keeps its identity and keyboard focus when activity is opened or closed.
export function projectActivityBubbles(
  messages: TaskMessage[],
  visibility: ActivityBubbleVisibility,
  working: boolean,
  expandedTurns: ReadonlySet<string>,
  isAlwaysVisible?: (message: TaskMessage) => boolean,
) {
  const disclosures = new Map<string, ActivityDisclosure>();
  const hiddenMessages = new Map<string, string>();
  const hiddenReasoning = new Set<string>();
  if (visibility === 'always') return { messages, disclosures, hiddenMessages, hiddenReasoning };
  if (visibility === 'never') {
    const visible = messages.filter(message => {
      if (message.type === 'user' || isAlwaysVisible?.(message)) return true;
      if (message.type !== 'assistant') return false;
      const { hasReasoning, answer } = splitAssistantReasoningContent(message.content);
      if (!hasReasoning) return true;
      if (!answer) return false;
      hiddenReasoning.add(message.id);
      return true;
    });
    return { messages: visible, disclosures, hiddenMessages, hiddenReasoning };
  }

  const visible: TaskMessage[] = [];
  function addTurn(start: number, end: number, live: boolean) {
    if (start >= end) return;
    const turnId = messages[start].id;
    const expanded = expandedTurns.has(turnId);
    let anchor: string | undefined;
    let count = 0;
    for (let index = start; index < end; index++) {
      const message = messages[index];
      if (live || message.type === 'user' || isAlwaysVisible?.(message)) {
        visible.push(message);
        continue;
      }

      const assistant = message.type === 'assistant';
      const parts = assistant ? splitAssistantReasoningContent(message.content) : null;
      if (assistant && !parts?.hasReasoning) {
        visible.push(message);
        continue;
      }

      const firstActivity = !anchor;
      anchor ??= message.id;
      count++;
      const hasAnswer = Boolean(parts?.answer);
      if (!expanded) {
        if (hasAnswer) hiddenReasoning.add(message.id);
        else hiddenMessages.set(message.id, anchor);
      }
      if (firstActivity || expanded || hasAnswer) visible.push(message);
    }
    if (anchor) disclosures.set(anchor, { turnId, count, expanded });
  }

  let start = 0;
  let hasPrompt = messages[0]?.type === 'user';
  for (let index = 1; index < messages.length; index++) {
    if (messages[index].type !== 'user') continue;
    // Activity before the first prompt belongs to that first turn.
    if (!hasPrompt) {
      hasPrompt = true;
      continue;
    }
    addTurn(start, index, false);
    start = index;
  }
  addTurn(start, messages.length, working);
  return { messages: visible, disclosures, hiddenMessages, hiddenReasoning };
}
