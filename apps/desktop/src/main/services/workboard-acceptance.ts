import { currentExternalProof, refreshExternalProof } from './workboard-external-evidence';
import { createHash, randomUUID } from 'crypto';
import type { UsageProjectWorkItem, WorkboardBuildTestResult, WorkItemAcceptanceCriterion, WorkItemEvidence } from '@accomplish/shared';
import { getBuildTaskSession, listWorkboardBuildTestResults, workboardBuildWorkspaces } from '../store/buildTaskHistory';
import { cleanWorkspaceRevision } from './build-mode/workspace-revision';

type Criterion = WorkItemAcceptanceCriterion;
const version = (review: UsageProjectWorkItem) => createHash('sha256').update(JSON.stringify(review)).digest('hex');
function binding(criterion: Criterion): string {
  const evidence = criterion.evidence;
  const identity = evidence?.kind === 'build-test' ? [evidence.sessionId, evidence.runId, evidence.workspaceRevision]
    : evidence?.kind === 'workboard' ? [evidence.itemId, evidence.reviewVersion] : evidence ? [evidence.url, evidence.verifiedVersion] : undefined;
  return createHash('sha256').update(JSON.stringify([criterion.id, criterion.text, evidence?.kind, identity, criterion.requiredReviewers ?? 1])).digest('hex');
}

function parseEvidence(project: string, value: unknown, getResults: () => WorkboardBuildTestResult[], previous?: WorkItemEvidence): WorkItemEvidence | undefined {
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
  return { kind: value.kind, url, verifiedVersion: currentExternalProof(project, value.kind, url) };
}

export async function refreshWorkboardEvidence(projectId: string, criteria?: Criterion[]) {
  if (!Array.isArray(criteria) || criteria.length > 100) return;
  const links = new Map<string, { kind: 'test' | 'review'; url: string }>();
  for (const criterion of criteria) {
    const evidence = criterion?.evidence;
    if (evidence?.kind === 'test' || evidence?.kind === 'review') links.set(evidence.kind + evidence.url, evidence);
  }
  if (!links.size) return;
  const roots = workboardBuildWorkspaces(projectId);
  const external = [...links.values()];
  for (let i = 0; i < external.length; i += 3) {
    await Promise.all(external.slice(i, i + 3).map(e => refreshExternalProof(projectId, e.kind, e.url, roots)));
  }
}

export function parseAcceptanceCriteria(value: unknown, projectId: string, previous: Criterion[] = [], workspaceUser = false, items: UsageProjectWorkItem[] = []): Criterion[] {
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
    const prior = previous.find(row => row.id === id);
    const current: Criterion = { id, text: criterion.text.trim(),
      evidence: parseEvidence(projectId, 'evidence' in criterion ? criterion.evidence : undefined, getResults, prior?.evidence) };
    if (current.evidence?.kind === 'workboard') {
      const evidence = current.evidence;
      const review = items.find(row => row.id === evidence.itemId && row.usageProjectId === projectId);
      if (review) { evidence.reviewVersion = version(review); evidence.reviewUpdatedAt = review.updatedAt; }
    }
    if ('requiredReviewers' in criterion && criterion.requiredReviewers !== undefined) {
      if (criterion.requiredReviewers !== 1 && criterion.requiredReviewers !== 2) throw new Error('Choose one or two reviewers.');
      current.requiredReviewers = criterion.requiredReviewers;
    }
    if (!workspaceUser && prior?.requiredReviewers === 2 && current.requiredReviewers !== 2) throw new Error('Only the workspace user can change the review requirement.');
    const evidenceHash = binding(current);
    const reviews = prior?.reviews?.filter(review => review.evidenceHash === evidenceHash) ?? [];
    if ('reviewRequest' in criterion && criterion.reviewRequest !== undefined) {
      const request = criterion.reviewRequest;
      if (!workspaceUser || !current.evidence || !request || typeof request !== 'object' ||
        !('reviewer' in request) || typeof request.reviewer !== 'string' || !request.reviewer.trim() || request.reviewer.trim().length > 100 ||
        !('verdict' in request) || (request.verdict !== 'pass' && request.verdict !== 'fail')) throw new Error('A workspace reviewer must record this decision.');
      const reviewer = request.reviewer.trim();
      if (reviews.length >= (current.requiredReviewers ?? 1) || reviews.some(review => review.reviewer.toLowerCase() === reviewer.toLowerCase())) {
        throw new Error('Each named reviewer can record one decision on this version of the criterion.');
      }
      reviews.push({ reviewer, verdict: request.verdict, timestamp: new Date().toISOString(), evidenceHash });
    }
    if (reviews.length) current.reviews = reviews;
    return current;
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
    if (!done || !evidence) continue;
    if (evidence.kind === 'workboard') {
      const review = items.find(candidate => candidate.id === evidence.itemId)!;
      if (!review.completedAt || review.blocked || review.archived) throw new Error('Complete the linked review before accepting “' + criterion.text + '”.');
      if (evidence.reviewVersion !== version(review)) throw new Error('The linked review changed. Assess its current version before completing this item.');
    }
    if (evidence.kind === 'build-test') {
      const latest = getBuildTaskSession(evidence.sessionId);
      const run = latest?.execution.latestQualityCheckRun;
      if (latest?.execution.usageProjectId !== item.usageProjectId || !run || run.id !== evidence.runId || run.status !== 'success'
        || !run.workspaceRevision || run.workspaceRevision !== evidence.workspaceRevision
        || !run.checks.some(check => check.kind === 'test' && check.status === 'success')
        || cleanWorkspaceRevision(run.workspaceRoot) !== run.workspaceRevision) {
        throw new Error('Run the test on the current committed project version before accepting “' + criterion.text + '”.');
      }
    }
    const reviews = criterion.reviews?.filter(review => review.evidenceHash === binding(criterion)) ?? [];
    if (reviews.length !== (criterion.requiredReviewers ?? 1) || reviews.some(review => review.verdict !== 'pass')) {
      throw new Error('Record matching passing reviews for “' + criterion.text + '” before completing this item.');
    }
    if ((evidence.kind === 'test' || evidence.kind === 'review') && (!evidence.verifiedVersion ||
        currentExternalProof(item.usageProjectId, evidence.kind, evidence.url) !== evidence.verifiedVersion)) {
      throw new Error('Verify a successful GitHub Actions run or approved pull request for the clean current Build workspace revision, then review this criterion again.');
    }
  }
}
