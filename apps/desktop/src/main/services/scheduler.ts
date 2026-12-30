import Cron from 'croner';
import { randomUUID } from 'node:crypto';
import type { ScheduledTask, ScheduleConfig, ScheduleRun } from '@accomplish/shared';
import { startAgentEngineTask } from '../runtime/agent-engine';
import { getAgentContext } from './agent-context';
import { automationUsage } from '../store/tokenUsage';
import {
  listSchedules,
  getSchedule,
  updateSchedule,
  createSchedule,
  deleteSchedule,
  setScheduleEnabled,
} from '../store/schedules';

type CronJob = InstanceType<typeof Cron>;

const jobs = new Map<string, CronJob>();

function computeNextRun(job: CronJob | null): string | undefined {
  if (!job) return undefined;
  const next = job.nextRun();
  return next ? next.toISOString() : undefined;
}

function stopJob(scheduleId: string): void {
  const job = jobs.get(scheduleId);
  if (job) {
    job.stop();
    jobs.delete(scheduleId);
  }
}

async function runSchedule(scheduleId: string, reason: 'cron' | 'manual'): Promise<void> {
  const schedule = getSchedule(scheduleId);
  if (!schedule || (!schedule.enabled && reason === 'cron')) return;

  const run: ScheduleRun = {
    id: randomUUID(), agentId: schedule.agentId, trigger: reason, startedAt: new Date().toISOString(), status: 'running',
  };
  updateSchedule(scheduleId, { lastRunAt: run.startedAt, runs: [run, ...(schedule.runs ?? [])].slice(0, 50) });
  let status: ScheduleRun['status'] = 'error';
  let failure: string | undefined;

  try {
    const agentContext = getAgentContext(schedule.agentId);
    const { taskId, completion } = await startAgentEngineTask(
      {
        prompt: schedule.prompt,
        agentId: agentContext.agentId,
        workingDirectory: schedule.workingDirectory,
        sessionId: schedule.reuseSession ? schedule.sessionId : undefined,
        systemPromptAppend: schedule.systemPromptAppend ?? agentContext.systemPromptAppend,
      },
      { source: reason === 'cron' ? 'schedule' : 'manual', internal: { automationRunId: run.id } }
    );

    run.agentId = agentContext.agentId;
    run.taskId = taskId;
    const result = await completion;
    status = result.status;
    if (status === 'error') failure = result.error;
    if (schedule.reuseSession && result.sessionId) {
      updateSchedule(scheduleId, { sessionId: result.sessionId });
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.warn('[Scheduler] Scheduled task failed:', error);
  } finally {
    const job = jobs.get(scheduleId) || null;
    const usage = automationUsage(new Set([run.id])).get(run.id);
    const runs = getSchedule(scheduleId)?.runs?.map(item => item.id === run.id
      ? { ...run, ...usage, status, finishedAt: new Date().toISOString(), error: failure?.slice(0, 500) }
      : item);
    updateSchedule(scheduleId, { runs, nextRunAt: computeNextRun(job) });
  }
}

function scheduleJob(schedule: ScheduledTask): void {
  stopJob(schedule.id);
  if (!schedule.enabled) {
    updateSchedule(schedule.id, { nextRunAt: undefined });
    return;
  }

  const job = new Cron(
    schedule.cron,
    {
      timezone: schedule.timezone,
      protect: true,
    },
    () => runSchedule(schedule.id, 'cron')
  );

  jobs.set(schedule.id, job);
  updateSchedule(schedule.id, { nextRunAt: computeNextRun(job) });
}

export function initScheduler(): void {
  registerSchedules(true);
}

function registerSchedules(startup: boolean): void {
  const schedules = listSchedules();
  const usage = startup ? automationUsage(new Set(schedules.flatMap(schedule =>
    (schedule.runs ?? []).filter(run => run.status === 'running').map(run => run.id)))) : undefined;
  for (const schedule of schedules) {
    if (startup && schedule.runs?.some(run => run.status === 'running')) {
      updateSchedule(schedule.id, { runs: schedule.runs.map(run =>
        run.status === 'running' ? { ...run, ...usage?.get(run.id), status: 'interrupted' } : run) });
    }
    scheduleJob(schedule);
  }
}

export function upsertSchedule(config: ScheduleConfig, scheduleId?: string): ScheduledTask {
  const agentId = config.agentId;
  if (scheduleId) {
    const updated = updateSchedule(scheduleId, config);
    if (!updated) {
      throw new Error('Schedule not found');
    }
    scheduleJob(updated);
    return updated;
  }

  const created = createSchedule({
    ...config,
    agentId,
  });
  scheduleJob(created);
  return created;
}

export function removeSchedule(scheduleId: string): void {
  stopJob(scheduleId);
  deleteSchedule(scheduleId);
}

export function toggleSchedule(scheduleId: string, enabled: boolean): ScheduledTask | null {
  const updated = setScheduleEnabled(scheduleId, enabled);
  if (updated) {
    scheduleJob(updated);
  }
  return updated;
}

export function runScheduleNow(scheduleId: string): void {
  void runSchedule(scheduleId, 'manual');
}

export function resyncSchedules(): void {
  for (const scheduleId of jobs.keys()) {
    stopJob(scheduleId);
  }
  registerSchedules(false);
}
