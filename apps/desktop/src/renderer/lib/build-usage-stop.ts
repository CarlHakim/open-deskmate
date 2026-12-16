import type { Task } from '@accomplish/shared';

function usageMessage(detail: unknown): string | null {
  return typeof detail === 'string' && (/^(?:Build paused[ .]|The model provider reported an exhausted usage quota)/.test(detail) || !!buildStopKind(detail))
    ? detail : null;
}

export function requestBound(message?: string | null) {
  const match = message?.match(/next request needs up to ([\d,]+) tokens/i);
  const number = Number(match?.[1].replace(/,/g, ''));
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

export function buildStopKind(message?: string | null) {
  if (!message || /shell recovery guard|approved task scope|failed (?:bash|shell) action/i.test(message)) return;
  if (/^Build paused(?: before sending a model request\.)?(?: Build paused)?\.?(?: The next request needs up to | The remaining allowance is too small| after [\d,]+ (?:reported )?tokens\b)/i.test(message)) return 'budget';
  if (/exhausted usage quota|usage_limit_reached|insufficient_quota|token plan usage limit|exceeded your current quota|insufficient (credits|balance)|payment required|resource_exhausted.*quota/i.test(message)) return 'quota';
  if (/context_length_exceeded|context (?:window|length).*(?:full|exceed|limit)|maximum context length|prompt is too long|too many input tokens/i.test(message)) return 'context';
  if (/rate.limit|\b429\b|too many requests|temporary provider failure|provider did not respond successfully/i.test(message)) return 'rate';
  if (/provider rejected|provider credentials|invalid.api.key|authentication.error|model.not.found/i.test(message)) return 'provider';
  if (/^Build paused before sending a model request\.|Build token ledger unavailable|task allowance could not be verified/i.test(message)) return 'tracking';
}

export function isBuildBudgetPause(message: string | null): boolean {
  return buildStopKind(message) === 'budget';
}

function isAbort(detail: unknown): boolean {
  return detail === 'Aborted' || (typeof detail === 'object' && detail !== null
    && 'name' in detail && detail.name === 'MessageAbortedError');
}

export function getBuildUsageStop(task: Pick<Task, 'status' | 'activity' | 'result'> | null): string | null {
  if (!task || (task.status !== 'failed' && task.status !== 'interrupted')) return null;
  const error = task.result?.error;
  if (task.result?.buildRecoveryReview?.kind === 'action-effects' && typeof error === 'string') {
    return error.replace(/Review the failed (?:shell )?action and its observed effects before continuing\.(?: Part of the action may already have taken effect\.)?/,
      'This saved Build stopped after a failed action. Resume agent recovery to inspect it and continue.');
  }
  if (task.result?.buildRecoveryReview && error) return error;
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
