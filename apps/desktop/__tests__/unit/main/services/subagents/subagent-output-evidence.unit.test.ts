import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SubagentRunRecord, TaskMessage } from '@accomplish/shared';
import { captureOutputBaselines, normalizeExpectedOutputs, verifySubagentOutputs } from '@main/services/subagents/subagent-output-evidence';
import { findSiblingEvidenceConflicts } from '@main/services/subagents/subagent-evidence-conflicts';

vi.mock('electron', () => ({ app: { getPath: () => '' } }));
describe('host-verified child deliveries', () => {
  let root: string;
  const now = '2026-01-01T10:00:00Z';
  const run = (outputs: unknown): SubagentRunRecord => ({ runId: 'child', parentTaskId: 'parent', createdAt: now, updatedAt: now,
    inheritedContext: { workingDirectory: root }, expectedOutputs: normalizeExpectedOutputs(outputs) } as SubagentRunRecord);
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'subagent-output-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('records each file, structured output and textual report against its own ID', async () => {
    const r = run([{ id: 'notes', kind: 'text', label: 'Result' }, { id: 'config', kind: 'json', label: 'Config', path: 'a.json',
      schema: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'] } },
      { id: 'other', kind: 'file', label: 'Second report', path: 'b.txt' }]);
    r.expectedOutputBaselines = await captureOutputBaselines(r.expectedOutputs, root);
    await fs.writeFile(path.join(root, 'a.json'), '{"count":4}');
    const accepted = await verifySubagentOutputs(r, '{"outputs":{"notes":"I summarized the changes."}}', [], now);
    expect(accepted.items.map(i => i.id)).toEqual(['notes', 'config']);
    expect(accepted.items[1].metadata).toMatchObject({ verified: true, runId: 'child', sha256: expect.stringMatching(/^.{64}$/) });
    expect(accepted.missingExpectedOutputIds).toEqual(['other']);
    await fs.writeFile(path.join(root, 'a.json'), '{"count":"4"}');
    const failed = await verifySubagentOutputs(r, 'Everything done.', [], now);
    expect(failed.missingExpectedOutputIds).toEqual(['notes', 'config', 'other']);
    expect(failed.evidenceIssues?.join(' ')).toContain('schema');
  });

  it('accepts a changed diff and independently verified existing file without accepting a stale new output', async () => {
    await fs.writeFile(path.join(root, 'old.txt'), 'existing');
    const r = run([{ id: 'diff', kind: 'diff', path: 'old.txt', label: 'Change' },
      { id: 'creation', kind: 'file', operation: 'create', path: 'old.txt', label: 'New file' },
      { id: 'verification', kind: 'artifact', operation: 'verify', path: 'old.txt', label: 'Existing file' }]);
    r.expectedOutputBaselines = await captureOutputBaselines(r.expectedOutputs, root);
    expect((await verifySubagentOutputs(r, undefined, [], now)).missingExpectedOutputIds).toEqual(['diff', 'creation']);
    await fs.writeFile(path.join(root, 'old.txt'), 'changed');
    expect((await verifySubagentOutputs(r, undefined, [], now)).missingExpectedOutputIds).toEqual(['creation']);
  });

  it('requires an actual successful receipt for the declared command in this turn', async () => {
    const r = run([{ id: 'typecheck', kind: 'command_result', label: 'Typecheck', command: 'pnpm typecheck' }]);
    const receipt: TaskMessage = { type: 'tool', id: 'receipt', toolName: 'bash', toolInput: { command: 'pnpm typecheck' },
      toolExecution: { status: 'completed', exitCode: 0 }, timestamp: now, content: 'ok' };
    expect((await verifySubagentOutputs(r, 'Command passed.', [{ ...receipt, timestamp: '2025-01-01' }], now)).missingExpectedOutputIds).toEqual(['typecheck']);
    expect((await verifySubagentOutputs(r, undefined, [receipt, { ...receipt, toolExecution: { status: 'completed', exitCode: 1 } }], now)).missingExpectedOutputIds).toEqual(['typecheck']);
    expect((await verifySubagentOutputs(r, undefined, [receipt], now)).items[0].metadata?.messageId).toBe('receipt');
  });

  it('does not execute or follow external schemas or file paths', () => {
    expect(() => run([{ id: 's', kind: 'json', label: 'Value', schema: { $ref: 'external' } }])).toThrow('Unsupported');
    expect(() => run([{ id: 'f', kind: 'file', label: 'File', path: '../sensitive' }])).toThrow('workspace');
  });

  it('requires review for a conflicting shared criterion and permits unrelated assignments', async () => {
    const a = run([{ id: 'version', kind: 'json', label: 'Version', criterionId: 'release-version' }]);
    a.resultBundle = await verifySubagentOutputs(a, '{"outputs":{"version":"1.0"}}', [], now);
    a.resultStatus = 'success';
    const b = { ...a, runId: 'second' };
    b.resultBundle = await verifySubagentOutputs(b, '{"outputs":{"version":"2.0"}}', [], now);
    expect(findSiblingEvidenceConflicts(b, [a])[0]).toMatchObject({ runId: 'child', detail: expect.stringContaining('release-version') });
    expect(findSiblingEvidenceConflicts(b, [{ ...a, parentTaskId: 'other-parent' }])).toEqual([]);
    b.resultBundle = await verifySubagentOutputs(b, '{"outputs":{"version":"1.0"}}', [], now);
    expect(findSiblingEvidenceConflicts(b, [a])).toEqual([]);
  });

  it('retains independently conflicting findings from multiple siblings and aligns outputs by ID within a shared criterion',async()=>{
    const outputs=['version','artifact','unchanged'].map(id=>({id,kind:'json',label:id,criterionId:'release-package'}));
    const base=run(outputs);
    async function completed(runId:string,version:string,artifact:string) {
      const peer={...base,runId,resultStatus:'success' as const};
      peer.resultBundle=await verifySubagentOutputs(peer,JSON.stringify({outputs:{unchanged:'same',artifact,version}}),[],now);
      return peer;
    }
    const current=await completed('current','v3','package-a');
    const a=await completed('alpha','v2','package-b');
    const b=await completed('beta','v1','package-a');
    const conflicts=findSiblingEvidenceConflicts(current,[current,a,b,{...b,runId:'closed',closedAt:now}]);
    expect(conflicts).toHaveLength(3);
    expect(conflicts).toEqual(expect.arrayContaining([
      {runId:'alpha',detail:expect.stringMatching(/current\/version .*alpha\/version /)},
      {runId:'alpha',detail:expect.stringMatching(/current\/artifact .*alpha\/artifact /)},
      {runId:'beta',detail:expect.stringMatching(/current\/version .*beta\/version /)},
    ]));
  });
  it('retains the additional disagreement when differently named outputs share one matched value', async () => {
    const make = async (id: string, values: Record<string,string>) => {
      const row = { ...run(Object.keys(values).map(key => ({id:key, kind:'json', label:key, criterionId:'release'}))),
        runId:id, resultStatus:'success' as const };
      row.resultBundle = await verifySubagentOutputs(row, JSON.stringify({outputs:values}), [], now);
      return row;
    };
    const first = await make('one',{x:'stable'});
    const second = await make('two',{a:'stable', b:'different'});
    expect(findSiblingEvidenceConflicts(first,[second])).toEqual([{runId:'two',detail:expect.stringContaining('two/b ')}]);
    expect(findSiblingEvidenceConflicts(second,[first])).toEqual([{runId:'one',detail:expect.stringContaining('two/b ')}]);
  });

});
