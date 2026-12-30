import type {
  BuildTokenBudgetStatus,
  PermissionRequest,
  Task,
  TaskMessage,
  UsageSummary,
} from '@accomplish/shared';

export type Mode = 'chat' | 'build';
export type View = import('@shared/types/desk-web').WebBuildView;
export type Panel =
  | 'history'
  | 'buildHistory'
  | 'projects'
  | 'library'
  | 'activity'
  | 'settings'
  | 'budget'
  | 'inbox'
  | 'workspace';
export type Chat = Task & {
  title?: string;
  lastActivityAt?: string;
  pendingAlerts?: { key: string; kind: 'question' | 'approval' }[];
  pinned?: boolean;
  archived?: boolean;
  projectId?: string;
  useful?: string[];
  model?: string;
};
export type Page = { task: Chat; offset: number; projectId?: string };
export type Draft = { text: string; version: number };
export type Upload = { id: string; name: string };
export type Prompt = {
  id: string;
  title: string;
  text: string;
  version?: string;
  category?: string;
  description?: string;
};
export type Project = import('@shared/types/desk-web').WebProject;
export type ConversationFolder = { id: string; name: string; icon: string; color?: string; version: string };
export type Folders = { folders: ConversationFolder[]; assignments: Record<string, string> };
export type Catalog = {
  agents: {
    id: string;
    name: string;
    model?: string;
    avatar?: string;
    avatarColor?: string;
    avatarImageId?: string;
    chatBackgroundId?: string;
  }[];
  models: { provider: string; model: string; name: string }[];
  projects: Project[];
  prompts: Prompt[];
  promptCategories?: { names: string[]; custom: string[]; version: string };
  schedules: {
    id: string;
    name: string;
    enabled: boolean;
    agentId?: string;
    cron?: string;
    prompt?: string;
    timezone?: string;
  }[];
  connectors: string[];
  boards?: { id: string; name: string }[];
  diskFree: number;
  uptime: number;
  usage?: UsageSummary;
};
export type Pending = {
  canRespond?: boolean;
  restricted?: boolean;
  revision: string;
  running: boolean;
  requests: (PermissionRequest & { alertKey?: string })[];
  budget: (BuildTokenBudgetStatus & { paused?: boolean; nextRequest?: number }) | null;
  subagents: { runId: string; childAgentId: string; status: string; summary?: string; result?: string }[];
  review?: { id: string; kind: string };
};
export type Proposal = { change: string; check: string; files: string[]; inspected: string[] };
export type Alert = 'approval' | 'question' | 'allowance' | 'failure' | 'completion';
export const alerts: Record<Alert, string> = {
  approval: 'Approvals',
  question: 'Questions',
  allowance: 'Allowance paused',
  failure: 'Failures',
  completion: 'Completed tasks',
};
export type Handoff = { messageId: string; language?: string; source?: string; title?: string };
export const MAX_FILES = 20;
export const MAX_FILE_BYTES = 24 * 1024 * 1024;
export const formatTokens = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
});
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'The PC could not complete this action.';
export const active = (task?: Task) =>
  !!task && ['running', 'waiting_permission', 'pending', 'queued'].includes(task.status);
export function pendingRequestLabel(task: Chat) {
  if (
    task.archived ||
    task.privacyMode === 'incognito' ||
    (task.status !== 'running' && task.status !== 'waiting_permission')
  )
    return;
  const question = task.pendingAlerts?.some((alert) => alert.kind === 'question');
  const approval = task.pendingAlerts?.some((alert) => alert.kind === 'approval');
  if (question) return approval ? 'Question and approval pending' : 'Question from agent';
  // Older hosts only have a waiting status. An explicit empty list from
  // the open task overrides that status once its request has been answered.
  if (approval || (!task.pendingAlerts && task.status === 'waiting_permission')) return 'Approval requested';
}
export const needsAttention = (task: Chat) => !!pendingRequestLabel(task);
export const stopped = (task: Chat) => task.status === 'cancelled' || task.status === 'interrupted';
export const label = (task: Chat) =>
  task.title ||
  task.summary ||
  task.prompt?.trim().split('\n')[0]?.slice(0, 100) ||
  (task.buildMode ? 'Build task' : 'Conversation');

export function time(value?: string) {
  const date = value && new Date(value);
  if (!date || isNaN(date.getTime())) return '';
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function preference(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
export function remember(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* Storage is optional in private browsers. */
  }
}

// Old WebChat keys are read only after pairing. Only apply them to records
// returned by the host for the current agent, never as authority to fetch one.
export function restoreTitle(task: Chat): Chat {
  if (task.privacyMode === 'incognito' || task.title) return task;
  const title = preference('odm_webchat_title_' + task.id)
    .trim()
    .slice(0, 160);
  return title ? { ...task, title } : task;
}
export function restoreChat(entries: Chat[], saved: string, now = Date.now()) {
  const allowed = entries.filter((t) => t.privacyMode !== 'incognito' && !t.archived);
  if (saved) return allowed.find((t) => t.id === saved);
  try {
    const { taskId, timestamp } = JSON.parse(preference('odm_webchat_last_chat_state'));
    const age = now - timestamp;
    if (age >= 0 && age <= 60000) return allowed.find((t) => t.id === taskId);
  } catch {
    /* No recent classic chat. */
  }
}

export function promptTransfer(raw: string, current: Prompt[]): Prompt[] {
  const list: unknown = JSON.parse(raw || '[]');
  if (!Array.isArray(list)) throw Error('Choose a saved prompts JSON list.');
  const pending: Prompt[] = [];
  const seen = new Set(current.map((item) => JSON.stringify([item.title, item.text])));
  for (const item of list) {
    const text = item?.content ?? item?.text;
    if (!item || typeof text !== 'string' || typeof item.title !== 'string' || !text.trim() || !item.title.trim())
      continue;
    const key = JSON.stringify([item.title, text]);
    if (seen.has(key)) continue;
    seen.add(key);
    pending.push({
      id: typeof item.id === 'string' ? item.id.trim() : '',
      title: item.title,
      text,
      ...(typeof item.category === 'string' && item.category.trim() ? { category: item.category } : {}),
      ...(typeof item.description === 'string' ? { description: item.description } : {}),
    });
  }
  return pending;
}

// Keep previously loaded pages when live tail snapshots change. A gap on
// reconnect means we must reset to the latest page and offer 'Load earlier'.
export function mergePage(previous: Page | undefined, incoming: Page): Page {
  if (!previous || previous.task.id !== incoming.task.id || incoming.offset <= previous.offset) return incoming;
  const count = incoming.offset - previous.offset;
  if (count > previous.task.messages.length) return incoming;
  const overlap = previous.task.messages[count];
  if (overlap && overlap.id !== incoming.task.messages[0]?.id) return incoming;
  return {
    ...incoming,
    offset: previous.offset,
    task: {
      ...incoming.task,
      messages: [...previous.task.messages.slice(0, count), ...incoming.task.messages],
    },
  };
}
export function important(message: TaskMessage, running: boolean) {
  if (message.type === 'user' || message.type === 'assistant') return true;
  if (/edited\s+\d+\s+files?|\d+\s+files?\s+(?:changed|edited)|changed files|^files edited/i.test(message.content))
    return true;
  return (
    running &&
    /plan|todo|question|permission|approval|budget|progress|checklist|steps?|subagent/i.test(
      message.toolName || message.content.slice(0, 80)
    )
  );
}

// Only report edits with a recorded successful result. Tool starts and plans
// are not evidence of a write. Count each path once within this turn.
export function editedPaths(messages: TaskMessage[]) {
  return editSummary(messages).paths;
}

export function editSummary(messages: TaskMessage[]) {
  const calls = new Map<string, string[]>();
  const paths = new Set<string>();
  let latest = '';
  for (const message of messages) {
    if (message.type === 'user') {
      calls.clear();
      paths.clear();
      latest = '';
      continue;
    }
    if (message.type !== 'tool' || !message.toolExecution) continue;
    const { callId, status } = message.toolExecution;
    const input = message.toolInput as Record<string, unknown> | undefined;
    if (/^(write|edit|multiedit|apply_patch|write_file|edit_file)$/i.test(message.toolName || '') && input) {
      const path = input.filePath ?? input.path ?? input.file_path;
      const patch = typeof input.patchText === 'string' ? input.patchText : '';
      const names =
        typeof path === 'string'
          ? [path]
          : [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map((m) => m[1]);
      if (names.length) calls.set(callId || message.id, names);
    }
    if (status === 'completed')
      for (const name of calls.get(callId || message.id) || []) {
        paths.add(name);
        latest = message.id;
      }
  }
  return { paths: [...paths], latest };
}

export function fileBase64(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES)
    return Promise.reject(Error(file.name + ' exceeds 24 MiB. Choose a smaller file.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(Error('Unable to read ' + file.name));
    reader.readAsDataURL(file);
  });
}
export function download(data: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(data);
  link.download = name.replace(/[\\/:*?"<>|]/g, '_');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export function bytes(data: string) {
  return Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
}
