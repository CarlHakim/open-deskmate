import { useEffect, useRef } from 'react';
import type { Task } from '@accomplish/shared';
import { getAccomplish } from '../lib/accomplish';

export function isBuildTaskActive(task: Pick<Task, 'status'>): boolean {
  return !['completed', 'failed', 'cancelled', 'interrupted'].includes(task.status);
}

/** Stop can arrive either side of the IPC call that assigns the task ID. */
export function createBuildSubmission(onAttach: (task: Task) => void, interrupt: (id: string) => void) {
  let stopped = false;
  let attached = false;
  return {
    get stopped() { return stopped; },
    get attached() { return attached; },
    stop() { stopped = true; },
    attach(task: Task) {
      attached = true;
      onAttach(task);
      if (stopped && isBuildTaskActive(task)) interrupt(task.id);
    },
  };
}

/** Keep following the parent when supervision resumes it after a completed turn. */
export function useBuildTaskActivity(
  taskId: string | null,
  agentId: string | null,
  onActive: (task?: Task) => void,
  pollingActiveTask = false,
) {
  const callback = useRef(onActive);
  callback.current = onActive;
  useEffect(() => {
    // Build already polls the live task. A second poll can race its final status.
    if (!taskId || pollingActiveTask) return;
    const api = getAccomplish();
    let cancelled = false;
    let pendingRead: object | undefined;
    const reconcile = async () => {
      if (cancelled || pendingRead || document.hidden) return;
      const read = {};
      pendingRead = read;
      try {
        const task = await api.getTask(taskId, agentId || undefined);
        if (!cancelled && pendingRead === read && task?.id === taskId && isBuildTaskActive(task)) {
          callback.current(task);
        }
      } catch {
        // A later event or reconciliation will retry after an IPC failure.
      } finally {
        if (pendingRead === read) pendingRead = undefined;
      }
    };
    // Buffered progress often arrives after the final answer. Only a live task
    // can reactivate an idle operator. Coalesce progress bursts into one read.
    let wake: ReturnType<typeof setTimeout> | undefined;
    const scheduleRead = (id: string) => {
      if (id !== taskId || wake || cancelled) return;
      wake = setTimeout(() => { wake = undefined; void reconcile(); }, 500);
    };
    const invalidate = () => {
      pendingRead = undefined;
      clearTimeout(wake);
      wake = undefined;
    };
    const offProgress = api.onTaskProgress(event => scheduleRead(event.taskId));
    const offUpdate = api.onTaskUpdate(event => {
      if (event.taskId === taskId && (event.type === 'complete' || event.type === 'error')) invalidate();
    });
    const offStatus = api.onTaskStatusChange?.(event => {
      if (event.taskId !== taskId) return;
      if (isBuildTaskActive(event)) scheduleRead(event.taskId);
      else invalidate();
    });
    const onVisible = () => { void reconcile(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(onVisible, 10000);
    void reconcile();
    return () => {
      cancelled = true;
      invalidate();
      offProgress();
      offUpdate();
      offStatus?.();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [taskId, agentId, pollingActiveTask]);
}
