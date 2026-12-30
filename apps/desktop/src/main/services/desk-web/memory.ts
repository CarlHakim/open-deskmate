import { createHash } from 'node:crypto';
import path from 'node:path';
import { getAgentContext } from '../agent-context';
import { applyStagedMemoryFileWrite, listMemoryChangeHistory, rollbackMemoryFileChange } from '../memory';
import type { MemoryChangeRecord } from '../../store/memoryChangeHistory';
import { getTask } from '../../store/taskHistory';
import { projectPath } from './project-path';
import { stringField, type WebContext } from './context';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const maxReviewBytes = 512 * 1024;
const reviewRequired = 'This memory change is unavailable or has changed. Refresh and review it on the PC.';

function authorisedRoot(ctx: WebContext, agentId: string) {
  const agent = getAgentContext(agentId);
  if (!agent.workspaceRoot || agent.agentId !== agentId || !path.isAbsolute(agent.workspaceRoot)) {
    throw Error('Review memory for this agent on the PC.');
  }
  // Approval for one nested Build project does not cover the agent's general memory.
  for (const project of ctx.projects()) {
    if (project.agentId !== agentId) continue;
    try {
      const current = ctx.project(project.id);
      if (current.agentId === agentId && !path.relative(current.root, agent.workspaceRoot)) return current.root;
    } catch {
      /* A project may no longer be on this PC. */
    }
  }
  throw Error('Memory review needs access to this agent’s workspace. Review it in Settings on the PC.');
}

function target(root: string, record: MemoryChangeRecord) {
  if (!path.isAbsolute(record.filePath) || path.normalize(record.filePath) !== record.filePath) return;
  const file = path.relative(root, record.filePath).split(path.sep).join('/');
  const daily = /^memory\/\d{4}-\d{2}-\d{2}\.md$/i.test(file);
  const known =
    record.kind === 'user'
      ? /^USER\.md$/i.test(file)
      : record.kind === 'long-term'
        ? /^MEMORY\.md$/i.test(file)
        : record.kind === 'daily'
          ? daily
          : record.kind === 'snapshot' && !daily && /^memory\/[^/]+\.md$/i.test(file) && !file.includes('..');
  if (!known || !['staged', 'applied', 'automatic', 'reverted'].includes(record.status)) return;
  try {
    const checked = projectPath(root, file, true);
    if (!path.relative(checked, record.filePath)) return file;
  } catch {
    /* Never follow changed folder links or aliases into another workspace. */
  }
}

function review(record: MemoryChangeRecord, file: string, canChange: boolean) {
  const { before, after } = record;
  if (Buffer.byteLength(before.content) + Buffer.byteLength(after.content) > maxReviewBytes) {
    throw Error('This change is too large to review here. Review both versions in Settings on the PC.');
  }
  if ([before, after].some((snapshot) => digest(snapshot.exists ? snapshot.content : '') !== snapshot.sha256)) {
    throw Error(reviewRequired);
  }
  const version = digest(
    JSON.stringify([
      record.agentId,
      file,
      record.id,
      record.status,
      record.appliedAt,
      record.revertedAt,
      before.exists,
      before.sha256,
      after.exists,
      after.sha256,
    ])
  );
  return {
    id: record.id,
    file,
    status: record.status,
    version,
    canChange,
    before: before.exists ? before.content : null,
    after: after.exists ? after.content : null,
  };
}

export async function memory(ctx: WebContext, op: string, input: Record<string, unknown>) {
  ctx.require('trusted', 'history', 'files');
  if (op !== 'list' && op !== 'apply' && op !== 'rollback') throw Error('Unsupported memory action.');
  if (op !== 'list') {
    ctx.require('approve', 'edit');
    if (input.confirm !== op) throw Error('Confirm the memory change before continuing.');
  }
  const agentId = stringField(input.agentId, 64);
  const root = authorisedRoot(ctx, agentId);
  const records = listMemoryChangeHistory({ agentId, includeReverted: true, limit: 200 });
  const rows = records.flatMap((record) => {
    if (record.agentId !== agentId || (input.changeId !== undefined && record.id !== input.changeId)) return [];
    if (record.taskId) {
      const task = getTask(record.taskId);
      if (!task || task.agentId !== agentId || task.privacyMode === 'incognito' || !ctx.visible(task)) return [];
    }
    const file = target(root, record);
    return file ? [{ file, record }] : [];
  });
  if (op === 'list' && input.changeId === undefined) {
    return {
      changes: rows.map(({ file, record }) => ({
        id: record.id,
        file,
        status: record.status,
        kind: record.kind,
        createdAt: record.createdAt,
        beforeBytes: record.preview.beforeBytes,
        afterBytes: record.preview.afterBytes,
      })),
    };
  }
  if (rows.length !== 1 || !input.changeId) throw Error(reviewRequired);
  const { file, record } = rows[0];
  const details = review(record, file, ctx.grants.includes('edit') && ctx.grants.includes('approve'));
  if (op === 'list') return details;
  if (
    input.version !== details.version ||
    record.status === 'reverted' ||
    (op === 'apply' && record.status !== 'staged')
  )
    throw Error(reviewRequired);
  ctx.require('trusted', 'history', 'files', 'approve', 'edit');
  if (!ctx.active() || target(root, record) !== file) throw Error(reviewRequired);
  try {
    // The native service compares current file bytes with the reviewed snapshot.
    // Never opt into its allowDirty override, even on a trusted device.
    const changed = op === 'apply' ? applyStagedMemoryFileWrite(record.id) : rollbackMemoryFileChange(record.id);
    return { id: changed.id, status: changed.status };
  } catch {
    // Native errors may include a full local path.
    throw Error(
      'The PC could not safely complete this change. Refresh memory and check for more recent edits on the PC.'
    );
  }
}
