import type { Task, TaskResult } from '@accomplish/shared';
import { getTask, updateTaskStatus } from '../../store/taskHistory';
import { getBuildTaskSession, updateBuildTaskSession } from '../../store/buildTaskHistory';
import { buildAnswerDigest } from './task-scope';
import { finishRecordedBuild } from '../harness-lab/recorded-builds';
import { prepareBuildDeliverables, verifyBuildDeliverables } from './deliverable-contract';
import { inspectEditBoundary, prepareEditBoundary } from './scope-drift';

const pending = new Set<string>();

export async function decideBuildReview(agentId: string, taskId: string, reviewId: string,
  accept: boolean, feedback: string, reauthorize?: () => void): Promise<Task> {
  const task = getTask(taskId, agentId);
  const prior = task?.result;
  const review = prior?.buildReview;
  if (!task || task.agentId !== agentId || task.id !== taskId || !prior || !review || review.status !== 'pending' || review.id !== reviewId
      || task.status !== 'interrupted' || task.privacyMode === 'incognito' || !task.buildMode
      || task.buildBaselineId !== review.checkpoint || !task.buildBudgetScopeId || pending.has(taskId)) {
    throw new Error('This review is no longer pending. Reopen the current Build task.');
  }
  pending.add(taskId);
  try {
    if (accept) {
      const boundary = await prepareEditBoundary(task, true);
      if ((boundary && (await inspectEditBoundary(boundary))?.fingerprint) !== review.scopeChangeFingerprint) {
        throw new Error('Project changes outside the approved edit list changed during review. Request a fresh review.');
      }
      if (buildAnswerDigest(task.messages) !== review.answerDigest) throw new Error('The answer changed during review. Request a fresh review.');
      if (!review.answerDigest && !task.buildDeliverables?.length) throw new Error('No current answer is available to approve. Request changes.');
      if (task.buildDeliverables?.length) {
        const contract = await prepareBuildDeliverables(task);
        if (!contract) throw new Error('The output contract is unavailable.');
        const checked = await verifyBuildDeliverables(contract, { ...prior, status: 'success' }, { recheckReceipt: true });
        const saved = prior.buildDeliverableChecks ?? [];
        if (checked.status !== 'success' || saved.length !== checked.buildDeliverableChecks?.length ||
            saved.some((entry, index) => !entry.sha256 || entry.sha256 !== checked.buildDeliverableChecks?.[index]?.sha256)) {
          throw new Error('An output changed after review began. Request changes and recheck the current files.');
        }
      }
    }
    reauthorize?.();
    const live = getTask(taskId, agentId);
    if (live?.status !== 'interrupted' || live.result?.buildReview?.id !== reviewId || live.result.buildReview.status !== 'pending'
        || (accept && buildAnswerDigest(live.messages) !== review.answerDigest)) {
      throw new Error('A newer Build turn has started.');
    }
    const now = new Date().toISOString();
    const reason = feedback.trim().slice(0, 2000);
    const result: TaskResult = { ...prior, status: accept ? 'success' : 'interrupted',
      error: accept ? undefined : 'Changes requested. ' + (reason || review.criterion),
      buildReview: { ...review, status: accept ? 'accepted' : 'changes_requested', feedback: reason || undefined, decidedAt: now } };
    const status = accept ? 'completed' : 'interrupted';
    const history = getBuildTaskSession(task.buildBudgetScopeId);
    const run = history?.runs.find(entry => entry.id === history.activeRunId && entry.taskId === task.id);
    if (history && run && history.agentId === agentId) {
      updateBuildTaskSession({ sessionId: history.id, lifecycleStatus: status, activeRun: { ...run, status, error: result.error, completedAt: now } });
    }
    updateTaskStatus(taskId, status, now, result);
    finishRecordedBuild(taskId, result);
    return { ...task, status, result, completedAt: now };
  } finally { pending.delete(taskId); }
}
