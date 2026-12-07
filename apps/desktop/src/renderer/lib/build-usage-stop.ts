import type { Task } from '@accomplish/shared';

function usageMessage(detail: unknown): string | null {
  return typeof detail === 'string' && /^(Build paused |The model provider reported an exhausted usage quota)/.test(detail)
    ? detail : null;
}

function isAbort(detail: unknown): boolean {
  return detail === 'Aborted' || (typeof detail === 'object' && detail !== null
    && 'name' in detail && detail.name === 'MessageAbortedError');
}

export function getBuildUsageStop(task: Pick<Task, 'status' | 'activity' | 'result'> | null): string | null {
  if (!task || (task.status !== 'failed' && task.status !== 'interrupted')) return null;
  const error = task.result?.error;
  if (error && !isAbort(error)) return usageMessage(error);

  // Saved tasks store completion details in activity. In v0.6.0 a second,
  // generic abort could immediately follow the pause. Stay within this turn.
  const activity = task.activity ?? [];
  for (let i = activity.length - 1; i >= 0; i--) {
    const event = activity[i];
    if (event.kind === 'task_started') break;
    if (event.kind !== 'task_finished') continue;
    if (isAbort(event.detail) && activity[i - 1]?.kind === 'task_finished') {
      return usageMessage(activity[i - 1].detail);
    }
    return usageMessage(event.detail);
  }
  return null;
}
