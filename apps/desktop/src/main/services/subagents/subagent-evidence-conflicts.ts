import type { SubagentRunRecord } from '@accomplish/shared';

function observations(run: SubagentRunRecord) {
  const found = new Map<string, { fingerprint: string; id: string; sharedCriterion: boolean }>();
  if (run.resultBundle?.evidenceVersion !== 1) return found;
  for (const item of run.resultBundle.items) {
    const meta = item.metadata;
    if (meta?.verified !== true || meta.runId !== run.runId) continue;
    const fingerprint = meta.sha256 === null ? 'deleted' : meta.sha256;
    if (typeof fingerprint !== 'string') continue;
    const criterion = run.expectedOutputs?.find(expected => item.id === expected.id)?.criterionId;
    const root = run.worktree?.sourcePath || run.inheritedContext?.workingDirectory;
    const key = criterion ? 'criterion ' + criterion : item.path && root ? [root, item.path].join('/') : undefined;
    if (key) found.set(key, { fingerprint, id: item.id, sharedCriterion: !!criterion });
  }
  return found;
}

export function findSiblingEvidenceConflicts(current: SubagentRunRecord, siblings: SubagentRunRecord[]): { runId: string; detail: string }[] {
  const conflicts: { runId: string; detail: string }[] = [];
  const own = observations(current);
  if (!own.size) return conflicts;
  for (const sibling of siblings) {
    if (sibling.runId === current.runId || sibling.parentTaskId !== current.parentTaskId || sibling.replacedByRunId
      || sibling.closedAt || sibling.resultStatus !== 'success') continue;
    const other = observations(sibling);
    for (const [key, a] of own) {
      const b = other.get(key);
      if (!b || b.fingerprint === a.fingerprint) continue;
      const concurrent = (sibling.completedAt || sibling.updatedAt) >= (current.lastResumedAt || current.createdAt)
        && (current.completedAt || current.updatedAt) >= (sibling.lastResumedAt || sibling.createdAt);
      if (!a.sharedCriterion && !concurrent) continue;
      conflicts.push({ runId: sibling.runId,
        detail: 'Conflicting results for ' + key + ': ' + current.runId + '/' + a.id + ' (' + a.fingerprint.slice(0, 12) + ') and '
          + sibling.runId + '/' + b.id + ' (' + b.fingerprint.slice(0, 12) + '). Review both before integrating.' });
    }
  }
  return conflicts;
}
