import { createHash } from 'node:crypto';
import { getTaskList } from '../../store/taskHistory';
import { listSubagentRuns } from '../../store/subagentRegistry';
import { listMessagingSchedules, cancelMessagingSchedule } from '../messaging-schedules';
import { archiveSubagentRun, closeSubagentSession } from '../subagents/subagent-control';
import { type WebContext, stringField } from './context';

const revision = (record: unknown) => createHash('sha256').update(JSON.stringify(record)).digest('hex');
const closing = new Set<string>();

function messages(ctx: WebContext) {
  ctx.require('trusted', 'chat', 'send');
  // Never send the encrypted message, connector account configuration or provider error.
  return listMessagingSchedules().map((job) => ({
    id: job.id,
    title: job.connectorId + ' · ' + job.targetKind + ' · ' + job.targetId,
    agent: job.agentId,
    time: job.at,
    status: job.status,
    version: revision(job),
  }));
}

function helpers(ctx: WebContext) {
  ctx.require('subagents');
  const parents = new Map(
    getTaskList()
      .filter(
        (t) =>
          t.privacyMode !== 'incognito' &&
          !t.hiddenFromHistory &&
          ctx.visible(t) &&
          ctx.grants.includes(t.buildMode ? 'build' : 'chat')
      )
      .map((t) => [t.id, t])
  );
  return listSubagentRuns(undefined, { includeArchived: true })
    .flatMap((run) => {
      const parent = parents.get(run.parentTaskId);
      if (!parent || run.inheritedContext?.privacyMode === 'incognito' || parent.agentId !== run.parentAgentId)
        return [];
      return [
        {
          id: run.runId,
          title: (run.label || run.childAgentId).slice(0, 180),
          agent: run.childAgentId,
          parent: (parent.summary || parent.prompt).slice(0, 180),
          time: run.updatedAt,
          status: run.status,
          archived: !!run.archivedAt,
          closed: !!run.closedAt,
          version: revision([run.runId, run.childTaskId, run.status, run.updatedAt, run.archivedAt, run.closedAt]),
        },
      ];
    })
    .sort((a, b) => b.time.localeCompare(a.time));
}

export async function queueAction(ctx: WebContext, op: string, input: Record<string, unknown>) {
  ctx.require();
  if (op === 'queue.messages') return messages(ctx);
  if (op === 'queue.helpers') return helpers(ctx);
  if (input.confirm !== true) throw Error('Confirm the action after reviewing the latest status.');
  const id = stringField(input.id);
  if (op === 'queue.cancel') {
    ctx.require('approve');
    const job = messages(ctx).find((row) => row.id === id);
    if (job?.status !== 'pending' || job.version !== input.version || !cancelMessagingSchedule(id))
      throw Error('This message is no longer pending or has changed. Refresh the list.');
    return true;
  }
  ctx.require('history', 'approve');
  const helper = helpers(ctx).find((row) => row.id === id);
  if (!helper || helper.version !== input.version || closing.has(id))
    throw Error('That helper has changed. Refresh the list before continuing.');
  if (op === 'queue.close' && !helper.closed) {
    ctx.require('trusted');
    closing.add(id);
    try {
      await closeSubagentSession(id);
      return true;
    } finally {
      closing.delete(id);
    }
  }
  if (op === 'queue.archive' && typeof input.archived === 'boolean' && helper.archived !== input.archived) {
    if (helper.status === 'accepted' || helper.status === 'running')
      throw Error('Stop this helper or wait for it to finish first.');
    archiveSubagentRun(id, input.archived);
    return true;
  }
  throw Error('Choose an available action.');
}
