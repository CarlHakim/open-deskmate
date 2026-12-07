import { expect, it } from 'vitest';
import type { TaskActivityEvent } from '@accomplish/shared';
import { getBuildUsageStop } from '@/lib/build-usage-stop';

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
});
