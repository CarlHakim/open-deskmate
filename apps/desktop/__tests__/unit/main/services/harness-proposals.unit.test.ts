import { describe, expect, it } from 'vitest';
import type { Pair } from '@main/services/harness-lab/evaluation';
import { promptForFindings, propose, type PriorTrial } from '@main/services/harness-lab/proposals';

function failure(name: string, baseline: boolean[], flags: Partial<Pair> = {}): Pair {
  return { name, baseline, candidate: [true, true], heldOut: false, ...flags };
}
function trial(id: string, pairs: Pair[]): PriorTrial {
  return { id, kind: 'prompt', state: 'observed', pairs, workspaces: [] };
}

describe('diagnosis from observed baseline failures', () => {
  it('attributes repeated misses to their actual criteria with resolvable trial, pair and arm', () => {
    const first = failure('tool selection / search', [false, true], { toolChoice: true });
    const second = failure('evidence placement / run status', [true, false]);
    const third = failure('Chat · corrected preference', [true, false], { chatControl: true });
    const prior = [
      trial('a17ca430-first-trial', [first, second, third]),
      trial('a17ca430-other-trial', [third, second, first]),
    ];
    const proposal = propose('prompt', prior, '');
    const findings = proposal.recurringFailures!;
    expect(findings.map(f => f.criterion).sort()).toEqual(['first tool choice', 'original call reference', 'source message ID']);
    for (const finding of findings) {
      expect(finding.occurrences).toBe(2);
      expect(finding.examples).toHaveLength(2);
      for (const reference of finding.examples) {
        const [id, oneBasedIndex] = reference.split('/');
        const pair = prior.find(p => p.id === id)!.pairs[Number(oneBasedIndex) - 1];
        expect(pair.name).toBe(finding.family);
        expect(pair.baseline[finding.criterion === 'first tool choice' ? 0 : 1]).toBe(false);
      }
    }
    const suggestion = promptForFindings('Base', proposal);
    expect(suggestion).toContain('choosing the first tool');
    expect(suggestion).toContain('original reference');
    expect(suggestion).not.toContain('record=');
  });

  it('abstains for one-off misses and withholds sealed results and candidate-only errors', () => {
    const lone = failure('tool error', [true, false]);
    const sealed = failure('secret holdout', [false, false], { heldOut: true });
    const candidateMiss = failure('partial result', [true, true], { candidate: [false, false] });
    const result = propose('prompt', [trial('observed', [lone, sealed, sealed, candidateMiss, candidateMiss])], '');
    expect(result.recurringFailures).toEqual([]);
    expect(result.evidence.rubric).toEqual(['observed/1 · tool error · record ID']);
    expect(JSON.stringify(result)).not.toContain('secret holdout');
    expect(promptForFindings('Base', result)).toBe('Base');
  });
});
