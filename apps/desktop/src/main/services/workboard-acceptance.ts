import { randomUUID } from 'crypto';
import type { UsageProjectWorkItem, WorkboardBuildTestResult, WorkItemAcceptanceCriterion, WorkItemEvidence } from '@accomplish/shared';
import { listWorkboardBuildTestResults } from '../store/buildTaskHistory';

function parseEvidence(value: unknown, getResults: () => WorkboardBuildTestResult[], previous?: WorkItemEvidence): WorkItemEvidence | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'object' || !('kind' in value)) throw new Error('Choose a test result or review item.');
  if (value.kind === 'build-test') {
    const sessionId = 'sessionId' in value && value.sessionId;
    const runId = 'runId' in value && value.runId;
    if (previous?.kind === 'build-test' && previous.sessionId === sessionId && previous.runId === runId) return previous;
    const recorded = getResults().find(result => result.sessionId === sessionId && result.runId === runId);
    if (!recorded) throw new Error('Choose a recorded passing Build test from this project.');
    return recorded;
  }
  if (value.kind === 'workboard') {
    const itemId = 'itemId' in value && typeof value.itemId === 'string' && value.itemId.trim();
    if (!itemId || itemId.length > 128) throw new Error('Choose a Workboard review item.');
    return { kind: 'workboard', itemId };
  }
  if (value.kind !== 'test' && value.kind !== 'review') throw new Error('Choose a test result or review item.');
  const url = 'url' in value && typeof value.url === 'string' ? value.url.trim() : '';
  if (url.length > 2048 || !/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    throw new Error('Enter an http or https link to the test result or review.');
  }
  return { kind: value.kind, url };
}

export function parseAcceptanceCriteria(value: unknown, projectId: string, previous: WorkItemAcceptanceCriterion[] = []): WorkItemAcceptanceCriterion[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) throw new Error('Use up to 100 acceptance criteria per item.');
  const ids = new Set<string>();
  let tests: WorkboardBuildTestResult[] | undefined;
  const getResults = () => tests ??= listWorkboardBuildTestResults(projectId);
  return value.map((criterion: unknown) => {
    if (!criterion || typeof criterion !== 'object' || !('text' in criterion) || typeof criterion.text !== 'string'
      || !criterion.text.trim() || criterion.text.trim().length > 500) {
      throw new Error('Give each acceptance criterion a description of 1 to 500 characters.');
    }
    const id = 'id' in criterion ? criterion.id : randomUUID();
    if (typeof id !== 'string' || !id.trim() || id.length > 128 || ids.has(id)) throw new Error('Each acceptance criterion needs a unique ID.');
    ids.add(id);
    const priorEvidence = previous.find(row => row.id === id)?.evidence;
    return { id, text: criterion.text.trim(), evidence: parseEvidence('evidence' in criterion ? criterion.evidence : undefined, getResults, priorEvidence) };
  });
}

export function validateAcceptanceEvidence(item: UsageProjectWorkItem, items: UsageProjectWorkItem[], done: boolean): void {
  for (const criterion of item.acceptanceCriteria ?? []) {
    const evidence = criterion.evidence;
    if (evidence?.kind === 'workboard' && (evidence.itemId === item.id || !items.some(candidate =>
      candidate.id === evidence.itemId && candidate.usageProjectId === item.usageProjectId))) {
      throw new Error(`Choose another item in this project as the review for “${criterion.text}”.`);
    }
    if (done && !evidence) {
      throw new Error(`Link a test result or review to “${criterion.text}” before completing “${item.title}”.`);
    }
  }
}
