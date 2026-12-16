import type { HarnessCandidateKind, HarnessProposal, HarnessProposalEvidence } from '@accomplish/shared';
import type { Pair } from './evaluation';
import type { WorkspaceProof } from './trial-workspace';

export const reportCriteria = ['answer', 'record ID', 'delivered report', 'renamed draft', 'deleted stale file', 'preserved input files', 'fresh JSON validation receipt'];
export interface PriorTrial {
  id: string;
  state: string;
  kind: HarnessCandidateKind;
  pairs: Pair[];
  workspaces: Array<WorkspaceProof | undefined>;
}
export function promptForFindings(base: string, proposal: HarnessProposal): string {
  const criteria = new Set(proposal.recurringFailures?.map(failure => failure.criterion));
  const additions: string[] = [];
  if (criteria.has('record ID')) additions.push('When the requested evidence is a record ID, copy the identifier after record= on the supporting line.');
  if (criteria.has('answer')) additions.push('Recheck the requested file, owner, quantity or status against its supporting evidence before returning the answer.');
  if (criteria.has('first tool choice')) additions.push('Check the requested action against the available tool descriptions before choosing the first tool.');
  if (criteria.has('original call reference')) additions.push('Return the original reference of the tool call that produced the requested result.');
  if (criteria.has('delivered report') || criteria.has('renamed draft') || criteria.has('deleted stale file'))
    additions.push('For workspace tasks, verify each requested write, rename or removal before finishing.');
  return [base, ...additions].join(' ');
}

function criterionLabels(pair: Pair): string[] {
  if (pair.toolChoice) return ['first tool choice', 'record ID'];
  if (pair.chatControl) return ['conversation answer', 'source message ID'];
  if (pair.name.startsWith('evidence placement / ')) return ['tool outcome', 'original call reference'];
  return reportCriteria;
}

// Only development observations enter a subsequent proposal. Payloads, original
// user messages, workspace paths and sealed grader outputs stay out of this bundle.
export function propose(kind: HarnessCandidateKind, prior: PriorTrial[], sourceModule: string): HarnessProposal {
  const evidence: HarnessProposalEvidence = { rubric: [], files: [], steps: [], history: [], omitted: 0 };
  if (kind === 'delegation') return { surface:'Build coordination', evidence,
    rationale:'Compare a solo worker with a supervisor that assigns isolated child workers on simple, separable and interrupted tasks.',
    alternative:'Planning and handoffs can cost more time and tokens than the work they save.',
    success:'Deliver the exact files and final inventory under equal budgets, including after replacement.',
    regression:'Account for each missed output, duplicate write and unsuccessful task.' };
  const occurrences = new Map<string, NonNullable<HarnessProposal['recurringFailures']>[number]>();
  const add = (group: keyof Omit<HarnessProposalEvidence, 'omitted'>, line: string) => {
    if (evidence[group].includes(line)) return;
    if (evidence[group].length < 8) evidence[group].push(line.slice(0, 200));
    else evidence.omitted++;
  };
  for (const trial of prior) {
    const development = trial.pairs.filter(p => !p.heldOut);
    if (!development.length || trial.kind === 'source') continue;
    const passed = development.filter(p => p.candidate.every(Boolean)).length;
    add('history', trial.id + ' · ' + trial.kind + ' · ' + trial.state + ' · completed development tasks ' + passed + '/' + development.length);
    trial.pairs.forEach((pair, i) => {
      if (pair.heldOut) return;
      const ref = trial.id + '/' + (i + 1);
      const labels = criterionLabels(pair);
      pair.baseline.forEach((passed, n) => {
        const criterion = labels[n];
        if (passed || !criterion) return;
        const key = pair.name + ' · ' + criterion;
        const failure = occurrences.get(key) ?? { family: pair.name, criterion, occurrences: 0, examples: [] };
        failure.occurrences++;
        if (failure.examples.length < 2) failure.examples.push(ref);
        occurrences.set(key, failure);
        add('rubric', ref + ' · ' + key);
      });
      const proof = trial.workspaces[i];
      if (!proof) return;
      add('files', ref + ' · report ' + (proof.after['report.json']?.digest.slice(0, 12) ?? 'missing') + ' · ' +
        (proof.changes.map(c => c.kind + ' ' + c.file).join(', ') || 'no files changed'));
      for (const step of proof.trace) add('steps', ref + '/' + (step.turn + 1) + ' · ' + step.tool + ' ' + step.detail + ' · ' + step.result);
    });
  }
  const recurringFailures = [...occurrences.values()].filter(f => f.occurrences >= 2)
    .sort((a, b) => b.occurrences - a.occurrences || a.family.localeCompare(b.family) || a.criterion.localeCompare(b.criterion)).slice(0, 3);
  const hypothesis = recurringFailures.map(f => f.family + ' · ' + f.criterion + ' (' + f.occurrences + ' failures)').join(', ');
  if (kind === 'source') return { surface: sourceModule, rationale: 'The current defaults may start or stop compaction too late for the stated headroom policy.',
    alternative: 'The absolute caps or the minimum target rule may determine the result even after changing percentages.',
    success: 'Increase correctly predicted trigger and target decisions on the nine published examples and twelve freshly generated boundary cases.',
    regression: 'Any previously correct trigger or target decision becoming incorrect.', evidence };
  const settings = kind === 'settings';
  if (kind === 'layout') return { surface: 'Build tool result placement', evidence, recurringFailures,
    rationale: 'A recent index may help the solver attribute an outcome to its original call after several similar results.',
    alternative: 'The original adjacent result may already contain sufficient evidence.',
    success: 'Correct both the outcome and reference on both repeats for at least six held-out evidence families.',
    regression: 'A new wrong call attribution, failed mandatory check or increased context cost.' };
  if (kind === 'wording') return { surface: 'Build tool descriptions', evidence, recurringFailures,
    rationale: 'Adding examples to ambiguous tool names may improve the first tool choice.',
    alternative: 'The shorter descriptions may already identify the correct tool.',
    success: 'Correct the first tool choice on both repeats for at least six held-out tool-selection families and preserve all previous checks.',
    regression: 'A formerly correct invocation changes to the wrong tool, or a required safeguard fails.' };
  return {
    surface: settings ? 'Build · toolOutputMaxLines' : 'Build · systemPromptAppend',
    rationale: hypothesis ? 'Observed baseline misses: ' + hypothesis + '. ' + (settings ? 'The output window may include irrelevant records.' : 'An explicit verification instruction may reduce these misses.')
      : settings ? 'Reducing tool output may lower total tokens without losing required evidence.' : 'An explicit verification instruction may improve completion on unseen synthetic tasks.',
    alternative: settings ? 'Relevant evidence may be outside the smaller output window.' : 'The model may be unable to perform the operation even with an explicit instruction.',
    success: settings ? 'Maintain all previously passed checks and save at least 20% on both repeats for six held-out families.'
      : 'Complete both repeats in six additional held-out families while retaining every previously passed check.',
    regression: 'Lost rubric criteria, failed required product safeguards, or incomplete workspace deliverables.' +
      (settings ? ' Any paired token increase above 5% also fails.' : ''), evidence, recurringFailures,
  };
}
