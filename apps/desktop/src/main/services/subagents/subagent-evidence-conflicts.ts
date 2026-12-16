import path from 'node:path';
import type { SubagentRunRecord } from '@accomplish/shared';

type Observation = { fingerprint: string; id: string; path?: string; sharedCriterion: boolean };
function observations(run: SubagentRunRecord) {
  const found = new Map<string, Observation[]>();
  if (run.resultBundle?.evidenceVersion !== 1) return found;
  for (const item of run.resultBundle.items) {
    const meta = item.metadata;
    if (meta?.verified !== true || meta.runId !== run.runId) continue;
    const fingerprint = meta.sha256 === null ? 'deleted' : meta.sha256;
    if (typeof fingerprint !== 'string') continue;
    const criterion = run.expectedOutputs?.find(expected => item.id === expected.id)?.criterionId;
    const root = run.worktree?.sourcePath || run.inheritedContext?.workingDirectory;
    const normalizedPath = item.path && path.normalize(item.path);
    const relative = process.platform === 'win32' ? normalizedPath?.toLowerCase() : normalizedPath;
    const workspace = process.platform === 'win32' ? root?.toLowerCase() : root;
    const key = criterion ? 'criterion ' + criterion : relative && workspace ? path.join(workspace, relative) : undefined;
    if (key) {
      const group = found.get(key) ?? [];
      group.push({ fingerprint, id: item.id, path: relative, sharedCriterion: !!criterion });
      found.set(key, group);
    }
  }
  return found;
}

function disagreements(left: Observation[], right: Observation[]): [Observation, Observation][] {
  const sameOutput = (a: Observation, b: Observation) => a.id === b.id || (!!a.path && a.path === b.path);
  const pairs: [Observation, Observation][] = [];
  for (const a of left) {
    for (const b of right) if (sameOutput(a,b) && a.fingerprint !== b.fingerprint) pairs.push([a,b]);
  }
  // Different children can give one logical criterion different output IDs. Compare the
  // unmatched value sets in both directions so an additional contradictory witness survives.
  const unboundLeft = left.filter(a => !right.some(b => sameOutput(a,b)));
  const unboundRight = right.filter(b => !left.some(a => sameOutput(a,b)));
  const leftValues = new Set(unboundLeft.map(a => a.fingerprint));
  const rightValues = new Set(unboundRight.map(b => b.fingerprint));
  for (const a of unboundLeft) {
    for (const b of unboundRight) {
      if (!leftValues.has(b.fingerprint) || !rightValues.has(a.fingerprint)) pairs.push([a,b]);
    }
  }
  return pairs;
}

export function findSiblingEvidenceConflicts(current: SubagentRunRecord, siblings: SubagentRunRecord[]): { runId: string; detail: string }[] {
  const conflicts: { runId: string; detail: string }[] = [];
  const own = observations(current);
  if (!own.size) return conflicts;
  for (const sibling of siblings) {
    if (sibling.runId === current.runId || sibling.parentTaskId !== current.parentTaskId || sibling.replacedByRunId
      || sibling.closedAt || sibling.resultStatus !== 'success') continue;
    const other = observations(sibling);
    for (const [key, left] of own) {
      const right = other.get(key);
      if (!right) continue;
      const concurrent = (sibling.completedAt || sibling.updatedAt) >= (current.lastResumedAt || current.createdAt)
        && (current.completedAt || current.updatedAt) >= (sibling.lastResumedAt || sibling.createdAt);
      if (!left[0].sharedCriterion && !concurrent) continue;
      for (const [a,b] of disagreements(left, right)) {
        conflicts.push({ runId: sibling.runId,
          detail: 'Conflicting results for ' + key + ': ' + current.runId + '/' + a.id + ' (' + a.fingerprint.slice(0, 12) + ') and '
            + sibling.runId + '/' + b.id + ' (' + b.fingerprint.slice(0, 12) + '). Review both before integrating.' });
      }
    }
  }
  return conflicts;
}
