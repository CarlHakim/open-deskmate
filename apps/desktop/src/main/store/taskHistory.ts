import Store from 'electron-store';
import { webChanged } from '../services/desk-web/events';
import { closePrivateSessions, forgetPrivateSession } from '../runtime/private-session';
import fs from 'fs';
import type { Task, TaskActivityEvent, TaskMessage, TaskStatus } from '@accomplish/shared';
import { getDefaultAgentId } from './agents';
import { buildAnswerDigest } from '../services/build-mode/task-scope';
import { historySnapshot } from './historySnapshot';

/**
 * Task entry stored in history
 */
export interface StoredTask {
  id: string;
  prompt: string;
  agentId?: string;
  /** AI-generated short summary of the task (displayed in history) */
  summary?: string;
  status: TaskStatus;
  result?: Task['result'];
  messages: TaskMessage[];
  activity?: TaskActivityEvent[];
  sessionId?: string;
  sessionFilePath?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  memoryFlushAt?: string;
  memoryFlushCount?: number;
  sessionMemorySavedAt?: string;
  workingDirectory?: string;
  attachedFiles?: string[];
  privacyMode?: 'normal' | 'incognito';
  usageProjectId?: string | null;
  hiddenFromHistory?: boolean;
  parentTaskId?: string;
  buildMode?: boolean;
  buildBudgetScopeId?: string;
  buildRequestId?: string;
  buildBaselineId?: string;
  buildDeliverables?: Task['buildDeliverables'];
  chatDelivery?: Task['chatDelivery'];
  buildWorkspaceRelativePath?: string;
  miniMaxHistoricalImageSessionResetAt?: string;
}

interface TaskHistorySchema {
  tasks: StoredTask[];
  maxHistoryItems: number;
}

const taskHistoryStore = new Store<TaskHistorySchema>({
  name: 'task-history',
  defaults: {
    tasks: [],
    maxHistoryItems: 100,
  },
});

const PERSIST_DEBOUNCE_MS = 250;
const MAX_TASK_ACTIVITY_EVENTS = 120;
const INCOGNITO_TTL_MS = Number(process.env.OPENDESKMATE_INCOGNITO_TTL_MS || 30 * 60 * 1000);
let pendingTasks: StoredTask[] | null = null;
let persistTimeout: NodeJS.Timeout | null = null;
const incognitoTasks = new Map<string, { task: StoredTask; expiresAt: number; timer?: NodeJS.Timeout }>();

// A Web launch has no Build renderer to maintain its desktop history card.
// Follow that one accepted run until it ends, independent of browser lifetime.
const buildStatusObservers = new Map<string, (task: StoredTask) => void>();
export function observeBuildStatus(taskId: string, receive: (task: StoredTask) => void) {
  buildStatusObservers.set(taskId, receive);
}

function scheduleIncognitoTaskExpiry(taskId: string): void {
  const entry = incognitoTasks.get(taskId);
  if (!entry) return;
  if (entry.timer) {
    clearTimeout(entry.timer);
  }
  const delay = Math.max(5_000, entry.expiresAt - Date.now());
  const timer = setTimeout(() => {
    if (['running', 'queued', 'waiting_permission'].includes(entry.task.status)) {
      touchIncognitoTask(taskId);
      return;
    }
    forgetPrivateSession(taskId);
    incognitoTasks.delete(taskId);
  }, delay);
  timer.unref?.();
  entry.timer = timer;
  incognitoTasks.set(taskId, entry);
}

function pruneIncognitoTasks(now = Date.now()): void {
  for (const [taskId, entry] of incognitoTasks.entries()) {
    if (entry.expiresAt <= now && !['running', 'queued', 'waiting_permission'].includes(entry.task.status)) {
      if (entry.timer) clearTimeout(entry.timer);
      forgetPrivateSession(taskId);
      incognitoTasks.delete(taskId);
    }
  }
}

function touchIncognitoTask(taskId: string): void {
  const entry = incognitoTasks.get(taskId);
  if (!entry) return;
  entry.expiresAt = Date.now() + INCOGNITO_TTL_MS;
  incognitoTasks.set(taskId, entry);
  scheduleIncognitoTaskExpiry(taskId);
}

function mergePersistentAndIncognito(tasks: StoredTask[]): StoredTask[] {
  pruneIncognitoTasks();
  if (incognitoTasks.size === 0) return tasks;
  const incognitoList = Array.from(incognitoTasks.values()).map((entry) => entry.task);
  return [...incognitoList, ...tasks]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function getCurrentTasks(): StoredTask[] {
  if (pendingTasks) {
    return pendingTasks;
  }
  const tasks = taskHistoryStore.get('tasks') ?? [];
  let mutated = false;
  const defaultAgentId = getDefaultAgentId();
  const hydrated = tasks.map((task) => {
    if (!task.agentId) {
      mutated = true;
      return { ...task, agentId: defaultAgentId };
    }
    return task;
  });
  if (mutated) {
    schedulePersist(hydrated);
    flushPendingTasks();
  }
  return hydrated;
}

let writeFailures = 0;

function schedulePersist(tasks: StoredTask[], delay = PERSIST_DEBOUNCE_MS): void {
  taskListSnapshot.clear();
  selectedSnapshot.clear();
  pendingTasks = tasks;
  webChanged();
  if (persistTimeout) return;
  persistTimeout = setTimeout(() => {
    // Release the timer even when Windows refuses the atomic rename.
    persistTimeout = null;
    flushPendingTasks();
  }, delay);
  persistTimeout.unref?.();
}

/** Keep the latest in-memory snapshot readable until its atomic write succeeds. */
export function flushPendingTasks(): boolean {
  if (persistTimeout) clearTimeout(persistTimeout);
  persistTimeout = null;
  if (!pendingTasks) return true;
  try {
    taskHistoryStore.set('tasks', pendingTasks);
    pendingTasks = null;
    writeFailures = 0;
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (writeFailures++ === 0) console.warn('[TaskHistory] Save failed, retrying pending changes.', code);
    const transient = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
    if (pendingTasks) schedulePersist(pendingTasks, transient ? Math.min(30000, 250 * 2 ** Math.min(writeFailures, 7)) : 30000);
    return false;
  }
}

export async function flushTaskHistoryOnExit(): Promise<void> {
  for (const delay of [0, 100, 300, 600]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (flushPendingTasks()) return;
  }
  console.error('[TaskHistory] Could not save pending changes before exit.');
}

/**
 * On startup, if the app previously crashed or was force-closed, tasks may remain
 * persisted as "running"/"queued" even though there is no active OpenCode process.
 *
 * This function reconciles those stale statuses so the UI doesn't get stuck showing
 * an "Agent is working..." state that can't be stopped.
 */
export function reconcileStaleTasksOnStartup(): { interrupted: number; cancelled: number } {
  const tasks = taskHistoryStore.get('tasks') ?? [];
  let interrupted = 0;
  let cancelled = 0;
  let changed = false;

  const next = tasks.map((task) => {
    if (task.status === 'running' || (task.buildMode &&
        (task.status === 'waiting_permission' || task.status === 'pending'))) {
      changed = true;
      interrupted += 1;
      return { ...task, status: 'interrupted' as TaskStatus, completedAt: undefined };
    }
    if (task.status === 'queued') {
      changed = true;
      cancelled += 1;
      // Queued tasks cannot survive restarts; mark as cancelled.
      return { ...task, status: 'cancelled' as TaskStatus, completedAt: new Date().toISOString() };
    }
    return task;
  });

  if (changed) {
    // Write immediately (do not debounce) so the renderer sees the corrected state on first load.
    if (persistTimeout) {
      clearTimeout(persistTimeout);
      persistTimeout = null;
    }
    pendingTasks = next;
    flushPendingTasks();
  }

  return { interrupted, cancelled };
}

/**
 * Get all tasks from history
 */
export function getTasks(agentId?: string): StoredTask[] {
  const tasks = mergePersistentAndIncognito(getCurrentTasks()).filter((task) => !task.hiddenFromHistory);
  if (!agentId) {
    return tasks;
  }
  return tasks.filter((task) => task.agentId === agentId);
}

function compactTaskForList(task: StoredTask): StoredTask {
  return {
    id: task.id,
    prompt: task.prompt,
    agentId: task.agentId,
    summary: task.summary,
    status: task.status,
    messages: [],
    sessionId: task.sessionId,
    sessionFilePath: task.sessionFilePath,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    workingDirectory: task.workingDirectory,
    attachedFiles: task.attachedFiles,
    privacyMode: task.privacyMode,
    usageProjectId: task.usageProjectId,
    hiddenFromHistory: task.hiddenFromHistory,
    parentTaskId: task.parentTaskId,
    buildMode: task.buildMode,
    buildRequestId: task.buildRequestId,
    buildBudgetScopeId: task.buildBudgetScopeId,
    buildBaselineId: task.buildBaselineId,
    buildDeliverables: task.buildDeliverables,
    chatDelivery: task.chatDelivery,
    buildWorkspaceRelativePath: task.buildWorkspaceRelativePath,
  };
}

const taskListSnapshot = historySnapshot(taskHistoryStore, () =>
  getCurrentTasks().filter(task => task.privacyMode !== 'incognito').map(compactTaskForList)
);
const selectedSnapshot = historySnapshot(taskHistoryStore, (id) =>
  getCurrentTasks().find(task => task.id === id && task.privacyMode !== 'incognito')
);

function listSnapshot() {
  pruneIncognitoTasks();
  return pendingTasks ? pendingTasks.map(compactTaskForList) : taskListSnapshot.get();
}

export function getTaskList(agentId?: string): StoredTask[] {
  return listSnapshot().filter(task => !task.hiddenFromHistory && task.privacyMode !== 'incognito' &&
    (!agentId || task.agentId === agentId));
}

// Unlike the public task list a retained desktop Build needs to distinguish a
// missing run from one that exists but must never become a history entry.
export function webTaskIndex(agentId: string): Map<string, StoredTask | null> {
  const index = new Map<string, StoredTask | null>();
  for (const task of listSnapshot()) {
    index.set(task.id, task.agentId === agentId && !task.hiddenFromHistory && !task.parentTaskId &&
      task.privacyMode !== 'incognito' ? task : null);
  }
  for (const id of incognitoTasks.keys()) index.set(id, null);
  return index;
}

export function getLatestTask(agentId?: string): StoredTask | undefined {
  const tasks = getTasks(agentId).filter(task => task.privacyMode !== 'incognito');
  if (tasks.length === 0) return undefined;
  return [...tasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/**
 * Get a specific task by ID
 */
export function getTask(taskId: string, agentId?: string, source?: 'web'): StoredTask | undefined {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId)?.task;
  if (incognito) {
    if (agentId && incognito.agentId !== agentId) return undefined;
    touchIncognitoTask(taskId);
    return incognito;
  }
  const task = source === 'web' && !pendingTasks
    ? selectedSnapshot.get(taskId)
    : getCurrentTasks().find((t) => t.id === taskId);
  if (!task) return undefined;
  if (agentId && task.agentId !== agentId) return undefined;
  return task;
}

/**
 * Save a new task to history
 */
export function saveTask(task: Task): void {
  const privacyMode = task.privacyMode || 'normal';
  if (privacyMode === 'incognito') {
    const storedTask: StoredTask = {
      id: task.id,
      prompt: task.prompt,
      agentId: task.agentId,
      summary: task.summary,
      status: task.status,
      messages: task.messages || [],
      activity: task.activity || [],
      sessionId: task.sessionId,
      sessionFilePath: (task as Task & { sessionFilePath?: string }).sessionFilePath,
      sessionMemorySavedAt: (task as Task & { sessionMemorySavedAt?: string }).sessionMemorySavedAt,
      workingDirectory: task.workingDirectory,
      attachedFiles: task.attachedFiles,
      usageProjectId: task.usageProjectId,
      miniMaxHistoricalImageSessionResetAt: task.miniMaxHistoricalImageSessionResetAt,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      privacyMode,
      hiddenFromHistory: task.hiddenFromHistory,
      parentTaskId: task.parentTaskId,
      buildMode: task.buildMode,
      buildRequestId: task.buildRequestId,
      buildBudgetScopeId: task.buildBudgetScopeId,
      buildBaselineId: task.buildBaselineId,
      buildDeliverables: task.buildDeliverables,
    chatDelivery: task.chatDelivery,
      buildWorkspaceRelativePath: task.buildWorkspaceRelativePath,
    };
    const previous = incognitoTasks.get(task.id)?.task;
    if (previous) {
      const mergedMessages = [...previous.messages];
      for (const msg of storedTask.messages) {
        if (!mergedMessages.some((m) => m.id === msg.id)) {
          mergedMessages.push(msg);
        }
      }
      storedTask.messages = mergedMessages;
      const mergedActivity = [...(previous.activity || [])];
      for (const event of storedTask.activity || []) {
        if (!mergedActivity.some((activity) => activity.id === event.id)) {
          mergedActivity.push(event);
        }
      }
      storedTask.activity = mergedActivity.slice(-MAX_TASK_ACTIVITY_EVENTS);
      storedTask.createdAt = previous.createdAt;
      storedTask.startedAt = previous.startedAt ?? storedTask.startedAt;
      storedTask.buildMode = storedTask.buildMode ?? previous.buildMode;
      storedTask.buildBudgetScopeId ??= previous.buildBudgetScopeId;
      storedTask.buildRequestId ??= previous.buildRequestId;
      storedTask.buildBaselineId ??= previous.buildBaselineId;
      storedTask.buildWorkspaceRelativePath = storedTask.buildWorkspaceRelativePath ?? previous.buildWorkspaceRelativePath;
      storedTask.miniMaxHistoricalImageSessionResetAt =
        storedTask.miniMaxHistoricalImageSessionResetAt ?? previous.miniMaxHistoricalImageSessionResetAt;
    }
    webChanged();
    incognitoTasks.set(task.id, {
      task: storedTask,
      expiresAt: Date.now() + INCOGNITO_TTL_MS,
    });
    scheduleIncognitoTaskExpiry(task.id);
    return;
  }

  const tasks = getCurrentTasks();
  const maxItems = taskHistoryStore.get('maxHistoryItems');

  const storedTask: StoredTask = {
    id: task.id,
    prompt: task.prompt,
    agentId: task.agentId,
    summary: task.summary,
    status: task.status,
    messages: task.messages || [],
    activity: task.activity || [],
    sessionId: task.sessionId,
    sessionFilePath: (task as Task & { sessionFilePath?: string }).sessionFilePath,
    sessionMemorySavedAt: (task as Task & { sessionMemorySavedAt?: string }).sessionMemorySavedAt,
    workingDirectory: task.workingDirectory,
    attachedFiles: task.attachedFiles,
    privacyMode,
    usageProjectId: task.usageProjectId,
    miniMaxHistoricalImageSessionResetAt: task.miniMaxHistoricalImageSessionResetAt,
    hiddenFromHistory: task.hiddenFromHistory,
    parentTaskId: task.parentTaskId,
    buildMode: task.buildMode,
    buildRequestId: task.buildRequestId,
    buildBudgetScopeId: task.buildBudgetScopeId,
    buildBaselineId: task.buildBaselineId,
    buildDeliverables: task.buildDeliverables,
    chatDelivery: task.chatDelivery,
    buildWorkspaceRelativePath: task.buildWorkspaceRelativePath,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
  };

  // Check if task already exists (update it)
  const existingIndex = tasks.findIndex((t) => t.id === task.id);
  if (existingIndex >= 0) {
    const existing = tasks[existingIndex];
    const mergedMessages = [...existing.messages];
    for (const msg of storedTask.messages) {
      if (!mergedMessages.some((m) => m.id === msg.id)) {
        mergedMessages.push(msg);
      }
    }
    tasks[existingIndex] = {
      ...storedTask,
      messages: mergedMessages,
      activity: mergeTaskActivity(existing.activity, storedTask.activity),
      buildMode: storedTask.buildMode ?? existing.buildMode,
      buildBudgetScopeId: storedTask.buildBudgetScopeId ?? existing.buildBudgetScopeId,
      buildRequestId: storedTask.buildRequestId ?? existing.buildRequestId,
      buildBaselineId: storedTask.buildBaselineId ?? existing.buildBaselineId,
      buildWorkspaceRelativePath: storedTask.buildWorkspaceRelativePath ?? existing.buildWorkspaceRelativePath,
      miniMaxHistoricalImageSessionResetAt: storedTask.miniMaxHistoricalImageSessionResetAt ?? existing.miniMaxHistoricalImageSessionResetAt,
      createdAt: existing.createdAt,
      startedAt: existing.startedAt ?? storedTask.startedAt,
      completedAt: storedTask.completedAt,
    };
  } else {
    // Add new task at the beginning
    tasks.unshift(storedTask);
  }

  // Limit history size
  if (tasks.length > maxItems) {
    tasks.splice(maxItems);
  }

  schedulePersist([...tasks]);
}

function mergeTaskActivity(
  existing: TaskActivityEvent[] | undefined,
  incoming: TaskActivityEvent[] | undefined
): TaskActivityEvent[] {
  const merged = [...(existing || [])];
  for (const event of incoming || []) {
    if (!merged.some((activity) => activity.id === event.id)) {
      merged.push(event);
    }
  }
  return merged
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-MAX_TASK_ACTIVITY_EVENTS);
}

export function addTaskActivity(taskId: string, activity: TaskActivityEvent): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    const next = mergeTaskActivity(incognito.task.activity, [activity]);
    incognito.task.activity = next;
    webChanged();
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);
  if (taskIndex >= 0) {
    tasks[taskIndex].activity = mergeTaskActivity(tasks[taskIndex].activity, [activity]);
    schedulePersist([...tasks]);
  }
}

/**
 * Update a task's status
 */
export function updateTaskStatus(
  taskId: string,
  status: StoredTask['status'],
  completedAt?: string,
  result?: Task['result']
): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.status = status;
    if (incognito.task.buildMode && (result || status === 'running' || status === 'queued')) incognito.task.result = result;
    webChanged();
    if (completedAt) {
      incognito.task.completedAt = completedAt;
    }
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);

  if (taskIndex >= 0) {
    const task = tasks[taskIndex];
    task.status = status;
    if (task.buildMode || result?.buildReview || result?.buildDeliverableChecks) {
      if (result?.buildReview?.status === 'pending') {
        task.result = { ...result, buildReview: { ...result.buildReview, answerDigest: buildAnswerDigest(task.messages) } };
      } else if (result || status === 'running' || status === 'queued') {
        task.result = result;
      }
    }
    if (completedAt) {
      tasks[taskIndex].completedAt = completedAt;
    }
    schedulePersist([...tasks]);
    const receive = buildStatusObservers.get(taskId);
    if (receive) {
      if (['completed', 'failed', 'interrupted', 'cancelled'].includes(status)) buildStatusObservers.delete(taskId);
      // Session IDs are attached immediately after the final status.
      queueMicrotask(() => receive(task));
    }
  }
}

/**
 * Add a message to a task
 */
export function addTaskMessage(
  taskId: string,
  message: TaskMessage,
  options?: { skipSessionLog?: boolean; sessionLogContent?: string }
): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.messages.push(message);
    webChanged();
    const sessionFilePath = incognito.task.sessionFilePath;
    if (sessionFilePath && (message.type === 'user' || message.type === 'assistant')) {
      if (!options?.skipSessionLog) {
        const content = (options?.sessionLogContent ?? message.content ?? '').trimEnd();
        if (content.trim() && !content.trim().startsWith('/')) {
          const payload = {
            type: 'message',
            message: {
              role: message.type,
              content,
            },
          };
          try {
            fs.appendFileSync(sessionFilePath, `${JSON.stringify(payload)}\n`, 'utf-8');
          } catch (error) {
            console.warn('[TaskHistory] Failed to append incognito session log:', error);
          }
        }
      }
    }
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);

  if (taskIndex >= 0) {
    tasks[taskIndex].messages.push(message);
    const sessionFilePath = tasks[taskIndex].sessionFilePath;
    if (sessionFilePath && (message.type === 'user' || message.type === 'assistant')) {
      if (!options?.skipSessionLog) {
        const content = (options?.sessionLogContent ?? message.content ?? '').trimEnd();
        if (content.trim() && !content.trim().startsWith('/')) {
          const payload = {
            type: 'message',
            message: {
              role: message.type,
              content,
            },
          };
          try {
            fs.appendFileSync(sessionFilePath, `${JSON.stringify(payload)}\n`, 'utf-8');
          } catch (error) {
            console.warn('[TaskHistory] Failed to append session log:', error);
          }
        }
      }
    }
    schedulePersist([...tasks]);
  }
}

/**
 * Update task's session ID
 */
export function updateTaskSessionId(taskId: string, sessionId: string): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.sessionId = sessionId;
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);

  if (taskIndex >= 0) {
    tasks[taskIndex].sessionId = sessionId;
    schedulePersist([...tasks]);
  }
}

export function updateBuildTaskScope(taskId: string, scope?: string, baseline?: string, attachedFiles?: string[], deliverables?: Task['buildDeliverables'], requestId?: string): void {
  if (!scope && !baseline && !requestId) return;
  const privateTask = incognitoTasks.get(taskId)?.task;
  const tasks = getCurrentTasks();
  const task = privateTask ?? tasks.find(entry => entry.id === taskId);
  if (!task) return;
  task.buildBudgetScopeId ??= scope;
  task.buildRequestId = requestId;
  task.buildMode = true;
  task.attachedFiles = attachedFiles;
  task.buildDeliverables = deliverables;
  task.buildBaselineId = baseline;
  if (!privateTask) schedulePersist([...tasks]);
}

export function updateChatDelivery(taskId: string, delivery: Task['chatDelivery'], folder: string | undefined): void {
  const privateTask = incognitoTasks.get(taskId)?.task;
  const tasks = privateTask ? [] : getCurrentTasks();
  const task = privateTask ?? tasks.find(entry => entry.id === taskId);
  if (!task || !delivery && !task.chatDelivery) return;
  task.chatDelivery = delivery;
  if (delivery?.files?.length && folder) task.workingDirectory = folder;
  if (!privateTask) schedulePersist([...tasks]);
}

export function updateTaskSessionFilePath(taskId: string, sessionFilePath: string): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.sessionFilePath = sessionFilePath;
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);
  if (taskIndex >= 0) {
    tasks[taskIndex].sessionFilePath = sessionFilePath;
    schedulePersist([...tasks]);
  }
}

/**
 * Update task's AI-generated summary
 */
export function updateTaskSummary(taskId: string, summary: string): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.summary = summary;
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);

  if (taskIndex >= 0) {
    tasks[taskIndex].summary = summary;
    schedulePersist([...tasks]);
  }
}

export function updateTaskSessionMemorySaved(taskId: string, timestamp: string): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.sessionMemorySavedAt = timestamp;
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);
  if (taskIndex >= 0) {
    tasks[taskIndex].sessionMemorySavedAt = timestamp;
    schedulePersist([...tasks]);
  }
}

export function markTaskMiniMaxHistoricalImageSessionReset(taskId: string, timestamp: string): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.miniMaxHistoricalImageSessionResetAt = timestamp;
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);
  if (taskIndex >= 0) {
    tasks[taskIndex].miniMaxHistoricalImageSessionResetAt = timestamp;
    schedulePersist([...tasks]);
  }
}

export function updateTaskMemoryFlush(taskId: string, payload: { memoryFlushAt: string; memoryFlushCount: number }): void {
  pruneIncognitoTasks();
  const incognito = incognitoTasks.get(taskId);
  if (incognito) {
    incognito.task.memoryFlushAt = payload.memoryFlushAt;
    incognito.task.memoryFlushCount = payload.memoryFlushCount;
    touchIncognitoTask(taskId);
    return;
  }

  const tasks = getCurrentTasks();
  const taskIndex = tasks.findIndex((t) => t.id === taskId);
  if (taskIndex >= 0) {
    tasks[taskIndex].memoryFlushAt = payload.memoryFlushAt;
    tasks[taskIndex].memoryFlushCount = payload.memoryFlushCount;
    schedulePersist([...tasks]);
  }
}

export function updateTasksUsageProject(taskIds: string[], usageProjectId: string | null): number {
  const ids = new Set(taskIds.map((taskId) => String(taskId || '').trim()).filter(Boolean));
  if (ids.size === 0) return 0;

  pruneIncognitoTasks();
  let changed = 0;
  for (const taskId of ids) {
    const incognito = incognitoTasks.get(taskId);
    if (incognito && (incognito.task.usageProjectId ?? null) !== usageProjectId) {
      incognito.task.usageProjectId = usageProjectId;
      touchIncognitoTask(taskId);
      changed += 1;
    }
  }

  const tasks = getCurrentTasks();
  let persistentChanged = false;
  const next = tasks.map((task) => {
    if (!ids.has(task.id) || (task.usageProjectId ?? null) === usageProjectId) {
      return task;
    }
    persistentChanged = true;
    changed += 1;
    return { ...task, usageProjectId };
  });

  if (persistentChanged) {
    schedulePersist(next);
  }
  return changed;
}

/**
 * Delete a task from history
 */
export function deleteTask(taskId: string): void {
  buildStatusObservers.delete(taskId);
  const entry = incognitoTasks.get(taskId);
  if (entry?.timer) {
    clearTimeout(entry.timer);
  }
  forgetPrivateSession(taskId);
  incognitoTasks.delete(taskId);
  const tasks = getCurrentTasks();
  const filteredTasks = tasks.filter((t) => t.id !== taskId);
  schedulePersist(filteredTasks);
}

/**
 * Clear all task history
 */
export function clearHistory(agentId?: string): void {
  if (!agentId) buildStatusObservers.clear();
  else for (const task of getCurrentTasks()) {
    if (task.agentId === agentId) buildStatusObservers.delete(task.id);
  }
  if (!agentId) {
    for (const entry of incognitoTasks.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    closePrivateSessions();
    incognitoTasks.clear();
  } else {
    for (const [taskId, entry] of incognitoTasks.entries()) {
      if (entry.task.agentId === agentId) {
        if (entry.timer) clearTimeout(entry.timer);
        forgetPrivateSession(taskId);
        incognitoTasks.delete(taskId);
      }
    }
  }
  if (!agentId) {
    schedulePersist([]);
    return;
  }
  const tasks = getCurrentTasks();
  schedulePersist(tasks.filter((task) => task.agentId !== agentId));
}

/**
 * Set maximum history items
 */
export function setMaxHistoryItems(max: number): void {
  taskHistoryStore.set('maxHistoryItems', max);

  // Trim existing history if needed
  const tasks = getCurrentTasks();
  if (tasks.length > max) {
    tasks.splice(max);
    schedulePersist([...tasks]);
  }
}

/**
 * Clear all task history data (reset store to defaults)
 * Used during fresh install cleanup
 */
export function clearTaskHistoryStore(): void {
  taskListSnapshot.clear();
  selectedSnapshot.clear();
  // Clear any pending writes
  if (persistTimeout) {
    clearTimeout(persistTimeout);
    persistTimeout = null;
  }
  pendingTasks = null;

  writeFailures = 0;
  // Clear the store (resets to defaults)
  taskHistoryStore.clear();
  for (const entry of incognitoTasks.values()) {
    if (entry.timer) clearTimeout(entry.timer);
  }
  closePrivateSessions();
  incognitoTasks.clear();
}
