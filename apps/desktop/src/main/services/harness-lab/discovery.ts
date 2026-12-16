import { createHash } from 'node:crypto';
import type { HarnessCandidateKind, HarnessProposal, HarnessRunObservation } from '@accomplish/shared';
import type { WorkspaceHarnessBundle } from './workspace-versions';
import type { PriorTrial } from './proposals';
import { suggestedPrompt } from './evaluation';

type Origin = NonNullable<HarnessProposal['origin']>;
export interface Hypothesis {
  key: string;
  title: string;
  origin: Origin;
  references: string[];
  kind: HarnessCandidateKind;
  value: string;
  alternative: string;
}

// All candidate text is created locally. Task descriptions, prompts, files and model replies are never copied.
export function discoverHypotheses(bundle: WorkspaceHarnessBundle, prior: PriorTrial[], observations: HarnessRunObservation[], model: string): Hypothesis[] {
  const found: Hypothesis[] = [];
  const seen = new Set<string>();
  const add = (kind: Hypothesis['kind'], key: string, value: string, title: string, alternative: string, origin: Origin, references: string[]) => {
    if (seen.has(key)) return;
    if (kind === 'prompt') {
      if (bundle.systemPromptAppend?.includes(value)) return;
      value = [bundle.systemPromptAppend, value].filter(Boolean).join('\n');
      if (value.length > 8000) return;
    } else if (kind === 'settings' && Number(value) === (bundle.toolOutputMaxLines ?? 160) ||
      kind === 'wording' && value === (bundle.toolWording ?? 'standard') ||
      kind === 'layout' && value === (bundle.evidenceLayout ?? 'adjacent')) return;
    seen.add(key);
    found.push({ key, kind, value, title, alternative, origin, references: [...new Set(references)].slice(0, 6) });
  };
  const digest = createHash('sha256').update(model).digest('hex');
  const rows = observations.filter(r => r.complete && r.model === digest && /^[a-f0-9]{64}$/.test(r.id)
    && Date.parse(r.startedAt) > Date.now() - 30 * 86400_000).slice(0, 50);
  const refs = (test: (r: HarnessRunObservation) => boolean) => rows.filter(test).map(r => 'build/' + r.id.slice(0, 16));
  const observed = (key: string, predicate: (row: HarnessRunObservation) => boolean, instruction: string, title: string, alternative: string) => {
    const references = refs(predicate);
    if (references.length) add('prompt', key, instruction, title, alternative, 'observed Build failure', references);
  };
  observed('messaging-recovery', r => !!(r.messagingFailures || r.messagingDenials || r.messagingDuplicatesPrevented),
    'Check the permitted messaging schema and exact account and recipient. Respect denials and check receipts before repeating any change.',
    'Verify messaging destinations and receipts', 'The service may be unavailable or the user may have intentionally declined.');
  observed('app-recovery', r => (r.connectorFailures ?? 0) > 0,
    'Discover the app action schema, confirm required inputs and check the returned receipt against the intended result. Inspect current state before retrying uncertain changes.',
    'Use app action schemas and verify results', 'The service may have been unavailable.');
  observed('app-selection', r => !!r.connectorBrowserOverlap && !r.connectorActions,
    'Check app_connector_list and permitted actions before browser automation for connected services. Respect access decisions.',
    'Check connected apps before browsing', 'The task may require the website or an unsupported operation.');
  observed('repeated-action', r => r.repeatedFailures > 0, 'When a tool fails, inspect the evidence and change the failing input before retrying. Verify the repaired result.',
    'Inspect a failure before retrying the same operation', 'The original failures may have been transient.');
  observed('delivery', r => r.criteriaCount > 0 && r.criteriaPassed < r.criteriaCount,
    'Before finishing, compare each requested deliverable with its actual contents and resolve missing outputs.',
    'Verify every requested deliverable before completion', 'The missing deliverable may have required an unavailable capability.');
  observed('ownership', r => (r.duplicateAssignments ?? 0) > 0, 'Delegate each deliverable once. Inspect existing assignments before giving an agent ownership.',
    'Check existing owners before delegating', 'Similar assignments may have been intentional independent checks.');
  observed('inputs', r => (r.unrelatedChildInputs ?? 0) > 0, 'Pass each specialist only the approved inputs required by its assignment.',
    'Narrow the inputs forwarded to a specialist', 'The additional inputs may have contained necessary context.');
  const pressure = refs(r => !!r.allowance && r.totalTokens !== undefined && r.totalTokens >= 0.8 * r.allowance && r.criteriaCount > r.criteriaPassed);
  if (pressure.length) {
    const lines = Math.max(1, Math.floor((bundle.toolOutputMaxLines ?? 160) * 0.75));
    add('settings', 'output-lines-' + lines, String(lines), 'Test shorter tool results after high spending with unfinished deliverables',
      'Most tokens may have been used by planning or generation instead of tool results.', 'observed Build failure', pressure);
  }
  const trialRefs = (match: (name: string, index: number, pair: PriorTrial['pairs'][number]) => boolean) => prior.flatMap(t =>
    t.pairs.flatMap((p, index) => !p.heldOut && (t.state === 'qualified' ? p.candidate : p.baseline)
      .some((ok, n) => !ok && match(p.name, n, p)) ? [t.id + '/' + (index + 1)] : []));
  const label = (ref: string[]) => ref.length ? 'development trial evidence' : 'independent exploration';
  const record = trialRefs((_, i, p) => i === 1 && !p.chatControl && !p.toolChoice);
  if (record.length) add('prompt', 'record-id', 'Copy the exact record identifier from the supporting line and check it against the requested answer.',
    'Preserve the exact evidence identifier', 'The original evidence may have been missing.', label(record), record);
  const tools = trialRefs((_, i, p) => !!p.toolChoice && i === 0);
  const placement = trialRefs((name, i) => name.startsWith('evidence placement / ') && i <= 1);
  add('wording', 'tool-examples', 'examples', 'Disambiguate the first tool call with examples', 'The short description may already disambiguate the operation.', label(tools), tools);
  add('layout', 'recent-results', 'recent', 'Index recent results beside the next decision', 'The existing adjacent results may already be sufficient.', label(placement), placement);
  const checks = trialRefs((_, i, p) => i === 0 && !p.toolChoice && !p.chatControl);
  add('prompt', 'verify-answer', suggestedPrompt, 'Verify the answer against the available evidence', 'The limiting factor may be tool access rather than verification.', label(checks), checks);
  const limit = bundle.toolOutputMaxLines ?? 160;
  for (const fraction of [0.75, 0.5]) {
    const lines = Math.max(1, Math.floor(limit * fraction));
    add('settings', 'output-lines-' + lines, String(lines), 'Test a ' + lines + '-line tool output window',
      'A shorter result could omit required evidence.', 'independent exploration', []);
  }
  const priority: Record<Origin, number> = { 'observed Build failure': 0, 'development trial evidence': 1, 'independent exploration': 2 };
  return found.sort((a, b) => priority[a.origin] - priority[b.origin] || b.references.length - a.references.length ||
    Number(b.kind === 'prompt') - Number(a.kind === 'prompt'));
}
