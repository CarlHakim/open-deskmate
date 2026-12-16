import type { Task } from '@accomplish/shared';

export function chatActivityTime(task: Task & { updatedAt?: string }): number {
  const last = task.messages?.at(-1)?.timestamp;
  return Math.max(
    ...[task.createdAt, task.startedAt, task.completedAt, task.updatedAt, last].map((time) =>
      time ? Date.parse(time) || 0 : 0,
    ),
  );
}

export function visibleChat(task: Task, agentId: string): boolean {
  return (
    !task.hiddenFromHistory &&
    !task.buildMode &&
    task.privacyMode !== 'incognito' &&
    (!task.agentId || task.agentId === agentId)
  );
}

export function recentChats(tasks: Task[], agentId: string): Task[] {
  return tasks
    .filter((task) => visibleChat(task, agentId))
    .map((task) => ({ task, time: chatActivityTime(task) }))
    .sort((a, b) => b.time - a.time)
    .map(({ task }) => task);
}
