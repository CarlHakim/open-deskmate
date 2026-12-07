// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BuildWorkspaceBaselineCaptureResult } from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';
import { useBuildCheckpoints } from '@/hooks/useBuildCheckpoints';

vi.mock('@/lib/accomplish', () => ({ getAccomplish: vi.fn() }));
afterEach(cleanup);

it('retains a partial undo when a new run starts and reloads the review after restart', async () => {
  const first: BuildWorkspaceBaselineCaptureResult = { baselineId: 'original', fileCount: 2, totalBytes: 120, capturedAt: '2026-01-03T08:12:00Z' };
  const later = { ...first, baselineId: 'later', capturedAt: '2026-01-03T09:00:00Z' };
  let persisted = [first];
  const listBuildWorkspaceBaselines = vi.fn(async ({ scopeId }) => scopeId === 'same-task' ? persisted : []);
  const captureBuildWorkspaceBaseline = vi.fn(async () => { persisted = [later, ...persisted]; return later; });
  vi.mocked(getAccomplish).mockReturnValue({ listBuildWorkspaceBaselines, captureBuildWorkspaceBaseline } as unknown as ReturnType<typeof getAccomplish>);
  const useTask = (scope: string) => useBuildCheckpoints('peter', 'calculator', scope);
  const firstWindow = renderHook(useTask, { initialProps: 'same-task' });
  await waitFor(() => expect(firstWindow.result.current.pendingDiffBaselineId).toBe('original'));
  persisted = [{ ...first, reviewFiles: ['button.tsx'] }];
  act(() => firstWindow.result.current.applyResolution({ baselineId: 'original', ok: true, decision: 'reject', restoredFiles: 1, reviewFiles: ['button.tsx'] }));
  expect(firstWindow.result.current.checkpoints[0].reviewFiles).toEqual(['button.tsx']);
  await act(async () => { await firstWindow.result.current.capture('same-task'); });
  expect(firstWindow.result.current.checkpoints).toEqual([later, ...persisted.slice(1)]);
  expect(firstWindow.result.current.pendingDiffBaselineId).toBe('later');
  firstWindow.unmount();
  const restored = renderHook(useTask, { initialProps: 'same-task' });
  await waitFor(() => expect(restored.result.current.checkpoints).toHaveLength(2));
  act(() => restored.result.current.select('original'));
  expect(restored.result.current.pendingDiffBaselineId).toBe('original');
  expect(restored.result.current.checkpoints[1].reviewFiles).toEqual(['button.tsx']);
  restored.rerender('other-task');
  expect(restored.result.current.pendingDiffBaselineId).toBeNull();
  await waitFor(() => expect(restored.result.current.checkpoints).toEqual([]));
});
