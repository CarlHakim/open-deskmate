// Only opaque identifiers go in the fragment. The paired window still has to
// obtain an authorized catalog and history before it can request any messages.
export function conversationWindowUrl(agentId: string, taskId: string) {
  return '/web/#chat?' + new URLSearchParams({ agent: agentId, task: taskId });
}

// An invalid link must not fall through to the device's last conversation.
export function readConversationWindow() {
  const { hash } = window.location;
  if (hash !== '#chat' && !hash.startsWith('#chat?')) return undefined;
  const params = new URLSearchParams(hash.slice('#chat?'.length));
  const agentId = params.get('agent');
  const taskId = params.get('task');
  if (
    params.size !== 2 ||
    !agentId?.trim() ||
    !taskId?.trim() ||
    agentId.length > 256 ||
    taskId.length > 256 ||
    agentId.includes('\0') ||
    taskId.includes('\0')
  )
    return null;
  return { agentId, taskId };
}

export function clearConversationWindow() {
  const { history, location } = window;
  if (readConversationWindow() !== undefined)
    history.replaceState(history.state, '', location.pathname + location.search);
}
