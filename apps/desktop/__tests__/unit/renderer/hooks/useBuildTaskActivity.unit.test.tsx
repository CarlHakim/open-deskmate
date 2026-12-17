// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({
  getTask: vi.fn(),
  progress: undefined as ((event: { taskId: string }) => void) | undefined,
  status: undefined as ((event: { taskId: string; status: string }) => void) | undefined,
  update: undefined as ((event: { taskId: string; type: string }) => void) | undefined,
  offProgress: vi.fn(), offStatus: vi.fn(), offUpdate: vi.fn(),
}));
vi.mock('../../../../src/renderer/lib/accomplish', () => ({ getAccomplish: () => ({
  getTask: api.getTask,
  onTaskProgress: (cb: typeof api.progress) => { api.progress = cb; return api.offProgress; },
  onTaskStatusChange: (cb: typeof api.status) => { api.status = cb; return api.offStatus; },
  onTaskUpdate: (cb: typeof api.update) => { api.update = cb; return api.offUpdate; },
}) }));
import { createBuildSubmission, useBuildTaskActivity } from '../../../../src/renderer/hooks/useBuildTaskActivity';
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  api.progress = api.update = api.status = undefined;
  api.getTask.mockReset().mockResolvedValue({ id: 'parent', status: 'completed' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps Stop pending until the in-flight submission has a task ID', () => {
  const attach = vi.fn();
  const interrupt = vi.fn();
  const request = createBuildSubmission(attach, interrupt);
  request.stop();
  expect(request.stopped).toBe(true);
  expect(request.attached).toBe(false);
  expect(interrupt).not.toHaveBeenCalled();
  request.attach({ id: 'new-run', status: 'running', prompt: 'Chart', messages: [], createdAt: new Date().toISOString() });
  expect(request.attached).toBe(true);
  expect(attach).toHaveBeenCalledBefore(interrupt);
  expect(interrupt).toHaveBeenCalledExactlyOnceWith('new-run');
});

it('does not interrupt a finished run or carry Stop over to a fresh submission', () => {
  const interrupt = vi.fn();
  const previous = createBuildSubmission(vi.fn(), interrupt);
  previous.stop();
  const task = { id: 'same-chat', prompt: 'Chart', messages: [], createdAt: new Date().toISOString() };
  previous.attach({ ...task, status: 'completed' });
  const next = createBuildSubmission(vi.fn(), interrupt);
  next.attach({ ...task, status: 'running' });
  expect(next.stopped).toBe(false);
  expect(interrupt).not.toHaveBeenCalled();
});

it('follows a resumed parent after completion and ignores other tasks', async () => {
  const active = vi.fn();
  renderHook(() => useBuildTaskActivity('parent', 'main', active));
  await act(async () => {});
  expect(active).not.toHaveBeenCalled();
  act(() => { api.progress?.({ taskId: 'child' }); api.status?.({ taskId: 'other', status: 'running' }); });
  expect(active).not.toHaveBeenCalled();
  act(() => api.progress?.({ taskId: 'parent' }));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(active).not.toHaveBeenCalled();
  api.getTask.mockResolvedValueOnce({ id: 'parent', status: 'running' });
  act(() => api.progress?.({ taskId: 'parent' }));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(active).toHaveBeenCalledOnce();
  act(() => api.status?.({ taskId: 'parent', status: 'completed' }));
  expect(active).toHaveBeenCalledOnce();
  api.getTask.mockResolvedValueOnce({ id: 'parent', status: 'queued' });
  act(() => api.status?.({ taskId: 'parent', status: 'queued' }));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(active).toHaveBeenCalledTimes(2);
});

it('confirms a burst of late progress and status notifications with one read after Stop', async () => {
  api.getTask.mockResolvedValue({ id: 'parent', status: 'interrupted' });
  const active = vi.fn();
  renderHook(() => useBuildTaskActivity('parent', 'main', active));
  await act(async () => {});
  act(() => {
    api.status?.({ taskId: 'parent', status: 'running' });
    api.progress?.({ taskId: 'parent' });
    api.status?.({ taskId: 'parent', status: 'queued' });
  });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(api.getTask).toHaveBeenCalledTimes(2);
  expect(active).not.toHaveBeenCalled();
});

it.each(['complete', 'error', 'interrupted'])('discards outstanding reads and queued wakeups on %s and follows a real resume', async type => {
  let resolve!: (task: unknown) => void;
  api.getTask.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const active = vi.fn();
  renderHook(() => useBuildTaskActivity('parent', 'main', active));
  act(() => {
    api.progress?.({ taskId: 'parent' });
    if (type === 'interrupted') api.status?.({ taskId: 'parent', status: type });
    else api.update?.({ taskId: 'parent', type });
  });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(api.getTask).toHaveBeenCalledOnce();
  const resumed = { id: 'parent', status: 'running', sessionId: 'new' };
  api.getTask.mockResolvedValueOnce(resumed);
  act(() => api.status?.({ taskId: 'parent', status: 'running' }));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  await act(async () => resolve({ id: 'parent', status: 'running', sessionId: 'old' }));
  expect(active).toHaveBeenCalledExactlyOnceWith(resumed);
});

it('stands down while Build polls the active task, then rechecks when it becomes idle', async () => {
  let resolve!: (task: unknown) => void;
  api.getTask.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const active = vi.fn();
  const { rerender } = renderHook(({ busy }) => useBuildTaskActivity('parent', 'main', active, busy), { initialProps: { busy: false } });
  rerender({ busy: true });
  await act(async () => resolve({ id: 'parent', status: 'running' }));
  await act(async () => vi.advanceTimersByTimeAsync(20000));
  expect(active).not.toHaveBeenCalled();
  expect(api.getTask).toHaveBeenCalledOnce();
  expect(api.offUpdate).toHaveBeenCalledOnce();
  rerender({ busy: false });
  await act(async () => {});
  expect(api.getTask).toHaveBeenCalledTimes(2);
});

it('restores live task state and catches missed wake-up events', async () => {
  const task = { id: 'parent', status: 'running', sessionId: 'fresh' };
  api.getTask.mockResolvedValueOnce(task);
  const active = vi.fn();
  renderHook(() => useBuildTaskActivity('parent', 'main', active));
  await act(async () => {});
  expect(active).toHaveBeenCalledWith(task);
  api.getTask.mockResolvedValue(task);
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(active).toHaveBeenCalledTimes(2);
});

it('discards an old task read after switching tasks and removes subscriptions', async () => {
  let resolve!: (task: unknown) => void;
  api.getTask.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const active = vi.fn();
  const { rerender, unmount } = renderHook(({ id }) => useBuildTaskActivity(id, 'main', active), { initialProps: { id: 'parent' } });
  rerender({ id: 'other' });
  await act(async () => resolve({ id: 'parent', status: 'running' }));
  expect(active).not.toHaveBeenCalled();
  unmount();
  expect(api.offProgress).toHaveBeenCalledTimes(2);
  expect(api.offStatus).toHaveBeenCalledTimes(2);
  expect(api.offUpdate).toHaveBeenCalledTimes(2);
});
