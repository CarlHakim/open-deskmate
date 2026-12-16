import { useCallback, useMemo, useState } from 'react';
import type { TaskMessage } from '@accomplish/shared';
import { projectActivityBubbles } from '@/lib/activity-bubbles';
import { useActivityBubbleVisibility, type ConversationMode } from '@/stores/activityBubbleStore';

export function useActivityBubbleView({
  mode, agentId, conversationId, messages, working, isAlwaysVisible,
}: {
  mode: ConversationMode;
  agentId?: string | null;
  conversationId?: string | null;
  messages: TaskMessage[];
  working: boolean;
  isAlwaysVisible?: (message: TaskMessage) => boolean;
}) {
  const visibility = useActivityBubbleVisibility(mode, agentId);
  const scope = JSON.stringify([agentId, conversationId]);
  const [expansion, setExpansion] = useState<{ scope: string; turns: ReadonlySet<string> }>();
  const view = useMemo(() => projectActivityBubbles(
    messages, visibility, working,
    expansion?.scope === scope ? expansion.turns : new Set(),
    isAlwaysVisible,
  ), [messages, visibility, working, expansion, scope, isAlwaysVisible]);

  const toggleTurn = useCallback((turnId: string) => {
    setExpansion(previous => {
      const turns = new Set(previous?.scope === scope ? previous.turns : []);
      if (turns.has(turnId)) turns.delete(turnId);
      else turns.add(turnId);
      return { scope, turns };
    });
  }, [scope]);

  const findMessageIndex = useCallback((id: string) => {
    const anchor = view.hiddenMessages.get(id) ?? id;
    return view.messages.findIndex(message => message.id === anchor);
  }, [view]);

  return { ...view, visibility, toggleTurn, findMessageIndex };
}
