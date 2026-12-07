// Drafts stay on the regular side of the privacy boundary, only in renderer memory.
const regularDrafts = new Map<string, string>();
export const CHAT_PRIVACY_HELP = 'Incognito opens an empty, temporary chat. Regular chat titles are generated locally on this device.';

export function preparePrivateChatDraft(originTaskId: string | undefined, agentId: string | undefined, text: string) {
  const key = originTaskId ?? 'home';
  if (text) regularDrafts.set(key, text);
  else regularDrafts.delete(key);
  return { originTaskId, agentId };
}

export function readRegularChatDraft(originTaskId?: string): string {
  return regularDrafts.get(originTaskId ?? 'home') ?? '';
}

export function forgetRegularChatDraft(originTaskId?: string): void {
  regularDrafts.delete(originTaskId ?? 'home');
}

export function regularChatPath(originTaskId?: string): string {
  return originTaskId ? `/execution/${encodeURIComponent(originTaskId)}` : '/';
}
