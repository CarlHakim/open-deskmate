import { describe, expect, it } from 'vitest';
import type { SubagentRunRecord } from '@accomplish/shared';
import { checkRunPrerequisites, normalizePrerequisites } from '@main/services/subagents/subagent-dependencies';

const run = (runId: string, extra?: Partial<SubagentRunRecord>) =>
  ({ runId, parentTaskId: 'parent', status: 'done', resultStatus: 'success', ...extra } as SubagentRunRecord);

describe('dependent assignments', () => {
  it('can reconstruct chain and diamond readiness after a restart', () => {
    const stored = JSON.stringify([run('source'), run('left', { dependsOnRunIds: ['source'] }),
      run('right', { dependsOnRunIds: ['source'], status: 'running' })]);
    const runs: SubagentRunRecord[] = JSON.parse(stored);
    expect(checkRunPrerequisites(['left','right'], 'parent', runs).state).toBe('waiting');
    runs[2].status = 'done';
    expect(checkRunPrerequisites(['left','right'], 'parent', runs).state).toBe('ready');
    runs[0].resultStatus = 'interrupted';
    expect(checkRunPrerequisites(['left','right'], 'parent', runs).state).toBe('blocked');
  });

  it('rejects cycles, missing or foreign prerequisites and unfulfilled outputs', () => {
    const runs = [run('a',{ dependsOnRunIds:['b'] }),run('b',{ dependsOnRunIds:['a'] }),
      run('other',{parentTaskId:'different'}),run('incomplete',{resultBundle:{items:[],generatedAt:'now',missingExpectedOutputIds:['csv']}})];
    for (const id of ['a','b','missing','other','incomplete','self']) {
      expect(checkRunPrerequisites([id],'parent',runs,'self').state).toBe('blocked');
    }
    expect(normalizePrerequisites(['a',' a '])).toEqual(['a']);
    expect(() => normalizePrerequisites(['a',42])).toThrow();
  });
});
