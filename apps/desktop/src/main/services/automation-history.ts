import { randomUUID } from 'node:crypto';
import Store from 'electron-store';
import type { AutomationRun, ScheduledTask, TaskResult } from '@accomplish/shared';
import { automationUsage } from '../store/tokenUsage';

const WEBHOOK_LIMIT = 500;
type WebhookHistory = { runs: AutomationRun[] };
let history: Store<WebhookHistory> | undefined;

function webhookStore() {
  if (!history) {
    const store = new Store<WebhookHistory>({ name: 'automation-webhooks', defaults: { runs: [] } });
    // At first open only, any unfinished dispatch belongs to a previous process.
    // Do not invent a finish time for it or retry a task that may have had effects.
    const runs = store.get('runs');
    const pending = runs.filter(run => run.status === 'running');
    if (pending.length) {
      const usage = automationUsage(new Set(pending.map(run => run.id)));
      store.set('runs', runs.map(run => run.status === 'running'
        ? { ...run, ...usage.get(run.id), status: 'interrupted' }
        : run));
    }
    history = store;
  }
  return history;
}

function saveWebhookRun(run: AutomationRun) {
  try {
    const store = webhookStore();
    const rows = store.get('runs');
    const index = rows.findIndex(row => row.id === run.id);
    if (index >= 0) rows[index] = run;
    else {
      // The completion of a long-running, already evicted task must not
      // displace any of the 500 more recent dispatches.
      rows.unshift(run);
      if (run.finishedAt) rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    }
    store.set('runs', rows.slice(0, WEBHOOK_LIMIT));
  } catch {
    // Logging must not reject an accepted request or cause a caller to retry it.
    console.warn('[Automations] Could not record webhook history.');
  }
}

interface WebhookContext {
  agentId: string;
  channel: string;
  webChat: boolean;
  privateChat: boolean;
  followUp?: boolean;
}

/** Observe the existing completion without delaying the HTTP response or changing task routing. */
export async function dispatchWebhook<T extends { taskId: string; completion: Promise<TaskResult> }>(
  context: WebhookContext,
  dispatch: (internal?: { automationRunId: string }) => Promise<T>
): Promise<T> {
  if (context.webChat || context.privateChat || context.channel !== 'webhook') return dispatch();

  const run: AutomationRun = {
    id: randomUUID(),
    name: context.followUp ? 'Webhook follow-up' : 'Incoming webhook',
    trigger: 'webhook',
    agentId: context.agentId,
    startedAt: new Date().toISOString(),
    status: 'running',
  };
  // Never persist request parameters, secrets, session keys or provider errors
  // (which may echo the body). Only record the stage at which a failure occurred.
  saveWebhookRun(run);
  const finish = (status: TaskResult['status']) => {
    const usage = automationUsage(new Set([run.id])).get(run.id);
    saveWebhookRun({
      ...run, ...usage, status, finishedAt: new Date().toISOString(),
      ...(status === 'error' && { error: run.taskId
        ? 'The agent could not complete the webhook task.'
        : 'The webhook task could not start.' }),
    });
  };
  try {
    const started = await dispatch({ automationRunId: run.id });
    run.taskId = started.taskId;
    void started.completion.then(result => finish(result.status), () => finish('error'));
    return started;
  } catch (error) {
    finish('error');
    throw error;
  }
}

export function listAutomationRuns(schedules: ScheduledTask[], defaultAgentId: string): AutomationRun[] {
  // Keep the existing schedules as the source of truth, including pre-upgrade
  // rows and deletion semantics. Historical usage without a run ID is unknown.
  const rows: AutomationRun[] = schedules.flatMap(schedule =>
    (schedule.runs ?? []).map(run => ({
      ...run,
      scheduleId: schedule.id,
      name: schedule.name,
      agentId: run.agentId ?? schedule.agentId ?? defaultAgentId,
    }))
  );
  rows.push(...webhookStore().get('runs'));
  const live = automationUsage(new Set(rows.filter(run => run.status === 'running').map(run => run.id)));
  return rows.map(run => live.has(run.id) ? { ...run, ...live.get(run.id) } : run)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
