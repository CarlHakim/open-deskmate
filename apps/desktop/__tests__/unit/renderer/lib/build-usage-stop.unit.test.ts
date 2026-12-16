import { expect, it } from 'vitest';
import type { TaskActivityEvent } from '@accomplish/shared';
import { buildStopKind, getBuildUsageStop, isBuildBudgetPause } from '@/lib/build-usage-stop';

const pause = 'Build paused after 292,944 reported tokens including cache.';
const finished: TaskActivityEvent = {
  id: 'event', taskId: 'task', timestamp: '', kind: 'task_finished', title: 'Task failed', detail: pause,
};
// Older builds persisted a structured OpenCode error in a string field.
const aborted = { ...finished, detail: JSON.parse('{"name":"MessageAbortedError","data":{"message":"Aborted"}}') };

it('recovers a stored pause hidden by a second abort and shows live quota failures', () => {
  expect(getBuildUsageStop({ status: 'failed', activity: [finished, aborted] })).toBe(pause);
  const error = 'The model provider reported an exhausted usage quota.';
  expect(getBuildUsageStop({ status: 'failed', result: { status: 'error', error } })).toBe(error);
});

it('does not carry a pause into another turn or replace other errors', () => {
  const started: TaskActivityEvent = { ...finished, kind: 'task_started' };
  expect(getBuildUsageStop({ status: 'failed', activity: [finished, started, aborted] })).toBeNull();
  expect(getBuildUsageStop({ status: 'failed', activity: [finished, started] })).toBeNull();
  expect(getBuildUsageStop({ status: 'failed', activity: [finished, { ...finished, detail: 'Network error' }] })).toBeNull();
  expect(getBuildUsageStop({ status: 'completed', activity: [finished] })).toBeNull();
});

it('offers a budget resume for an interrupted pre-dispatch pause only', () => {
  const error = 'Build paused before sending a model request. The remaining allowance is too small.';
  expect(getBuildUsageStop({ status: 'interrupted', result: { status: 'error', error } })).toBe(error);
  expect(getBuildUsageStop({ status: 'interrupted', result: { status: 'error', error: 'Stopped by user' } })).toBeNull();
  expect(isBuildBudgetPause(error)).toBe(true);
  expect(isBuildBudgetPause('Build paused after a failed bash action.')).toBe(false);
  expect(isBuildBudgetPause('Build paused before sending a model request. The shell recovery guard did not load. Restart Build Mode to restore it.')).toBe(false);
  const ledgerPause = 'Build paused. The next request needs up to 200 tokens, with 10 available. Raise the task limit to resume.';
  expect(getBuildUsageStop({ status: 'interrupted', result: { status: 'interrupted', error: ledgerPause } })).toBe(ledgerPause);
  expect(isBuildBudgetPause(ledgerPause)).toBe(true);
  const review = 'Review the failed shell action and its observed effects before continuing.';
  const message = getBuildUsageStop({ status: 'interrupted', result: { status: 'interrupted', error: review,
    buildRecoveryReview: { kind: 'action-effects', id: 'a'.repeat(64) } } });
  expect(message).toContain('Resume agent recovery');
  expect(isBuildBudgetPause(message)).toBe(false);
});

it.each([
  ['Build paused before sending a model request. Build paused. The next request needs up to 650,000 tokens, with 50 available.', 'budget'],
  ['Build paused before sending a model request. The token limit could not be verified.', 'tracking'],
  ['Build paused before sending a model request. The model provider reported an exhausted usage quota.', 'quota'],
  ['HTTP 429 Too many requests', 'rate'],
  ['context_length_exceeded', 'context'],
  ['Build paused. Check the selected model and provider credentials before continuing.', 'provider'],
])('offers the correct action for %s', (message, kind) => {
  expect(buildStopKind(message)).toBe(kind);
  expect(isBuildBudgetPause(message)).toBe(kind === 'budget');
});
