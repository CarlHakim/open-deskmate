import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { HarnessRunObservation } from '@accomplish/shared';
import { discoverHypotheses } from '@main/services/harness-lab/discovery';

it('derives distinct testable changes from same-model Build counters and only exports bounded opaque evidence references', () => {
  const model = 'local fixture', hash = createHash('sha256').update(model).digest('hex');
  const row: HarnessRunObservation = {
    id: 'a'.repeat(64), model: hash, family: 'private workspace path', startedAt: new Date().toISOString(),
    shape: 'direct', criteriaPassed: 1, criteriaCount: 2, children: 0, repeatedFailures: 3, complete: true
  };
  const result = discoverHypotheses({}, [], [row, { ...row, model: 'other', id: 'b'.repeat(64) }, { ...row, id: 'c'.repeat(64), complete: false }], model);
  const observed = result.filter(h => h.origin === 'observed Build failure');
  expect(observed.map(h => h.key).sort()).toEqual(['delivery', 'repeated-action']);
  expect(new Set(observed.map(h => h.value)).size).toBe(2);
  expect(observed.every(h => h.references.join('') === 'build/' + 'a'.repeat(16))).toBe(true);
  expect(JSON.stringify(result)).not.toContain('private workspace path');
  expect(result.some(h => h.origin === 'independent exploration' && h.references.length === 0)).toBe(true);
  expect(discoverHypotheses({ systemPromptAppend: observed[0].value }, [], [row], model).some(h => h.key === observed[0].key)).toBe(false);
});
