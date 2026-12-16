import { expect, it, vi } from 'vitest';
import type { ScheduledTask } from '@accomplish/shared';
import { runScheduleNow, initScheduler, resyncSchedules } from '@main/services/scheduler';

const task: ScheduledTask = {id:'abc',name:'Check',createdAt:'',updatedAt:'',enabled:false,cron:'0 9 * * *',prompt:'Check'};
const start = vi.fn();
vi.mock('@main/runtime/agent-engine', () => ({startAgentEngineTask: (...args: unknown[]) => start(...args)}));
vi.mock('@main/services/agent-context', () => ({getAgentContext: () => ({agentId:'main'})}));
vi.mock('@main/store/schedules', () => ({
  listSchedules: () => [task], getSchedule: () => task,
  updateSchedule: (_: string, patch: Partial<ScheduledTask>) => Object.assign(task, patch),
}));

it('tracks manual runs on a paused schedule through resync, completion and restart', async () => {
  start.mockResolvedValueOnce({completion:Promise.resolve({status:'error',error:'Check failed'})});
  runScheduleNow(task.id);
  expect(task.runs?.[0].status).toBe('running');
  resyncSchedules();
  expect(task.runs?.[0].status).toBe('running');
  await vi.waitFor(() => expect(task.runs?.[0]).toMatchObject({status:'error',trigger:'manual',error:'Check failed'}));
  expect(task.enabled).toBe(false);
  start.mockResolvedValueOnce({completion:Promise.resolve({status:'success'})});
  runScheduleNow(task.id);
  await vi.waitFor(() => expect(task.runs?.[0].status).toBe('success'));
  expect(task.runs?.[1].status).toBe('error');
  task.runs![0].status = 'running';
  initScheduler();
  expect(task.runs?.[0].status).toBe('interrupted');
});
