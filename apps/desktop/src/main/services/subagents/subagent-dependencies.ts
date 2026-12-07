import type { SubagentRunRecord } from '@accomplish/shared';

export type DependencyReadiness = { state: 'ready' | 'waiting' | 'blocked'; reason?: string };

export function normalizePrerequisites(input: unknown): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 32 || input.some(id => typeof id !== 'string' || !id.trim() || id.length > 128)) {
    throw new Error('Prerequisites must be a list of up to 32 sibling run IDs.');
  }
  return [...new Set(input.map(id => id.trim()))];
}

/** Parentage alone does not establish that a sibling's outputs are usable. */
export function checkRunPrerequisites(ids: readonly string[], parentTaskId: string, runs: SubagentRunRecord[], ownRunId?: string): DependencyReadiness {
  if (!ids.length) return { state: 'ready' };
  const siblings = new Map(runs.filter(run => run.parentTaskId === parentTaskId).map(run => [run.runId, run]));
  const checked = new Set<string>();
  const visiting = new Set(ownRunId ? [ownRunId] : []);
  const pending = new Set<string>();
  function visit(id: string): string | undefined {
    if (visiting.has(id)) return 'Circular subagent prerequisites.';
    if (checked.has(id)) return;
    const run = siblings.get(id);
    if (!run) return 'Missing sibling prerequisite: ' + id;
    visiting.add(id);
    for (const prior of run.dependsOnRunIds ?? []) {
      const error = visit(prior);
      if (error) return error;
    }
    visiting.delete(id);
    checked.add(id);
    if (run.status === 'accepted' || run.status === 'running') {
      if (run.closedAt || run.archivedAt) return 'Prerequisite was stopped: ' + id;
      pending.add(id);
    } else if (run.resultStatus !== 'success' || (run.resultDelivery?.reviewRequested && run.resultDelivery.error) ||
        run.resultBundle?.missingExpectedOutputIds?.length ||
        (run.expectedOutputs?.some(output => output.required) && run.resultBundle?.evidenceVersion !== 1) ||
        run.status !== 'done' || run.limitReached && run.executionPolicy?.limitAction === 'stop') {
      return 'Prerequisite did not deliver its required outputs: ' + id;
    }
    return;
  }
  for (const id of ids) {
    const error = visit(id);
    if (error) return { state: 'blocked', reason: error };
  }
  return pending.size ? { state: 'waiting', reason: 'Waiting for ' + [...pending].join(', ') } : { state: 'ready' };
}
