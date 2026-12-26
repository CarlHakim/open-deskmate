import type { SubagentRunRecord, SubagentSpawnRequest, TaskResult } from '@accomplish/shared';
import { pathsOverlap } from './subagent-ownership';

import { parentWork, parentRecovery } from '../../opencode/tool-outcome';
export { parentWork, parentRecovery };

/** Match repeated assignments even if the agent renames the child. */
export function buildRoutingReason(request: SubagentSpawnRequest, paths: string[], siblings: SubagentRunRecord[]) {
  const task = request.task.trim();
  const whole = /\b(?:take over|taking over|complete|finish|implement|rebuild|build|upgrade)\s+(?:the\s+)?(?:whole|entire|full)\s+(?:app|project|build|task|upgrade|rebuild|implementation)\b/i;
  const coding = request.assignment?.requiredToolsets?.includes('coding') ||
    /^(?:please\s+)?(?:implement|edit|rebuild|upgrade|refactor|write|modify|fix|create|build)\b/i.test(task);
  const inspection = /^(?:please\s+)?(?:read[- ]only|inspect|review|audit|research|analy[sz]e|check|verify|test|investigate)\b/i.test(task);
  if (/\byou (?:are taking|will take) over\b/i.test(task) || whole.test(task) || (!paths.length && coding && !inspection && request.isolation !== 'worktree')) return parentWork;
  const prior = siblings.find(run => run.runId === request.replacesRunId);
  if (prior && (prior.replacesRunId || prior.parentTakeover || prior.stoppedBy || prior.closedAt ||
      prior.limitReached && prior.executionPolicy?.limitAction === 'stop')) return parentRecovery;
  const key = (s: string) => s.toLowerCase().replace(/\b(?:retry|continuation|continue|replacement|attempt\s*\d+)\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const similar = siblings.filter(run => (key(run.task) === key(task) ||
    (request.label && run.label && key(request.label) === key(run.label)) ||
    paths.some(file => run.ownedPaths?.some(other => pathsOverlap(file, other)))));
  if (similar.some(run => run.parentTakeover || run.stoppedBy || run.closedAt && run.resultStatus === 'interrupted' ||
      run.limitReached && run.executionPolicy?.limitAction === 'stop')) return parentRecovery;
  if (!prior && similar.some(run => run.status === 'error' || run.resultStatus === 'interrupted')) return parentRecovery;
}

export function requiresUserDecision(result?: TaskResult) {
  return Boolean(result?.buildRecoveryReview || result?.recoveryHold || result?.buildMissingInputs?.length ||
    result?.buildReview?.status === 'pending' || result?.buildNoRequestsDispatched ||
    /\b(?:budget|token limit|allowance|permission|approval|cancelled|canceled|aborted|quota|rate limit|user stop)\b/i.test(result?.error || ''));
}

export function childEvidence(run: SubagentRunRecord) {
  return {
    runId: run.runId, goal: run.task?.slice(0, 900), outcome: run.resultStatus,
    reason: (run.error || run.supervisor?.stalledReason || run.limitReached)?.slice(0, 500),
    files: run.buildHandoff?.changedFiles?.slice(0, 30).map(file => file.relativePath),
    worktree: run.worktree?.path, missing: run.resultBundle?.missingExpectedOutputIds,
    partial: (run.resultBundle?.partialReport || run.finalReport)?.slice(0, 1500),
    recent: run.progressEvents?.filter(event => event.type === 'tool').slice(-4)
      .map(event => ({ tool: event.toolName, status: event.status, result: event.detail?.slice(0, 240) })),
  };
}
