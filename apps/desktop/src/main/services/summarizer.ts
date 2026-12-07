/** Generate titles locally so a chat never sends a second copy of its prompt to a provider. */
export async function generateTaskSummary(prompt: string, _agentId?: string, buildMode = false): Promise<string> {
  const title = buildMode
    ? prompt.replace(/^Build Mode goal:\s*/, '').split(/\r?\n\r?\nWorkspace: /, 1)[0]
    : prompt;
  const text = title.replace(/\s+/g, ' ').trim();
  if (!text) return buildMode ? 'Build task' : 'Chat';
  return text.length <= 60 ? text : text.slice(0, 57).trimEnd() + '...';
}
