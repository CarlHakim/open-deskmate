import { beforeEach, expect, it, vi } from 'vitest';
import { finalizeTaskTurnTracking, type ActiveTurnRecord } from '@main/runtime/task-execution-bootstrap';
import { updateTurnUsage } from '@main/store/tokenUsage';

vi.mock('@main/store/tokenUsage', () => ({ updateTurnUsage: vi.fn(), addTurnLog: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

function tracked(turnId: string): ActiveTurnRecord {
  return { turnId, promptTokensEst: 3_600, outputTokensEst: 12, acc: { inputTokens: 0, outputTokens: 0 }, textLensByMessageId: {} };
}

it('replaces only the denied turn estimate with confirmed zero tokens and zero cost', () => {
  const activeTurnByTaskId = new Map([['parent', tracked('paused')], ['child', tracked('running')]]);
  expect(finalizeTaskTurnTracking({ taskId: 'parent', activeTurnByTaskId, buildNoRequestsDispatched: true }))
    .toEqual({ inputTokens: 0, outputTokens: 0 });
  expect(updateTurnUsage).toHaveBeenCalledExactlyOnceWith('paused', {
    inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0, estimated: false,
  });
  expect(activeTurnByTaskId.has('child')).toBe(true);
});

it('keeps already reported usage and cached input when a later call is blocked', () => {
  const turn = tracked('sent');
  turn.acc = { inputTokens: 40, outputTokens: 3, cachedInputTokens: 30 };
  const activeTurnByTaskId = new Map([['parent', turn]]);
  finalizeTaskTurnTracking({ taskId: 'parent', activeTurnByTaskId });
  expect(updateTurnUsage).toHaveBeenCalledWith('sent', expect.objectContaining({
    inputTokens: 40, outputTokens: 3, totalTokens: 43, cachedInputTokens: 30, estimated: false,
  }));
});

it('retains the normal estimate when the CLI cannot confirm that no request was sent', () => {
  const activeTurnByTaskId = new Map([['chat', tracked('estimated')]]);
  finalizeTaskTurnTracking({ taskId: 'chat', activeTurnByTaskId });
  expect(updateTurnUsage).toHaveBeenCalledExactlyOnceWith('estimated', {
    inputTokens: 3_600, outputTokens: 12, totalTokens: 3_612, estimated: true,
  });
});
