import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceVersions, workspaceBundleDigest } from '@main/services/harness-lab/workspace-versions';

let dir: string;
let db: WorkspaceVersions;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'harness-versions-'));
  db = new WorkspaceVersions(path.join(dir, 'versions.db'));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it('revokes active and pinned versions across this workspace’s models while preserving another workspace', () => {
  const first = { workspace: dir, agentId: 'desk', model: 'one' };
  const second = { ...first, model: 'two' };
  const separate = { ...first, workspace: path.join(dir,'elsewhere') };
  const bundle = { evidenceLayout: 'recent' as const };
  for (const [i, scope] of [first, second, separate].entries()) {
    db.activate(scope, 0, { scope, bundle, candidateDigest: workspaceBundleDigest(bundle), parentDigest: null,
      qualified: true, trialId: 'trial-' + i, modelRevision: 'a'.repeat(64) });
    expect(db.forTask('sample-' + i, scope)).toEqual(bundle);
  }
  const start = db.startMeasurement('sample-0', 1234);
  expect(db.startMeasurement('sample-0', 9999)).toEqual(start);
  db.revokeConsent(first);
  expect(db.forTask('sample-0', first)).toEqual({});
  expect(db.forTask('sample-1', second)).toEqual({});
  expect(db.forTask('new-on-model-2', second)).toEqual({});
  expect(db.forTask('sample-2', separate)).toEqual(bundle);
});

it('expires a workspace grant on Build admission after restart without opening the lab', () => {
  const scope = { workspace: dir, agentId: 'desk', model: 'pinned' };
  const bundle = { systemPromptAppend: 'Read both files.' };
  const expires = Date.now() + 60_000;
  const evidence = { scope, bundle, candidateDigest: workspaceBundleDigest(bundle), parentDigest: null,
    qualified: true as const, trialId: 'expiry', modelRevision: 'a'.repeat(64), consentExpiresAt: expires };
  db.activate(scope, 0, evidence);
  expect(db.forTask('first',scope)).toEqual(bundle);
  db.close(); db = new WorkspaceVersions(path.join(dir, 'versions.db'));
  const clock = vi.spyOn(Date,'now').mockReturnValue(expires);
  try {
    expect(db.forTask('resumed-child',scope,'first')).toEqual({});
    expect(db.forTask('first',scope)).toEqual({});
    expect(db.current(scope).digest).toBeNull();
    expect(() => db.activate(scope,db.current(scope).generation,evidence)).toThrow('consent expired');
  } finally { clock.mockRestore(); }
});

it('pins old, resumed and child tasks through approval, rollback and restart', () => {
  const scope = { workspace: dir, agentId: 'main', model: 'local/test' };
  const bundle = { systemPromptAppend: 'Read both requirements.', toolOutputMaxLines: 60 };
  const evidence = { scope, bundle, candidateDigest: workspaceBundleDigest(bundle), parentDigest: null,
    qualified: true as const, trialId: 'trial-42', modelRevision: 'a'.repeat(64) };
  expect(db.forTask('already-running', scope)).toEqual({});
  expect(db.activate(scope, 0, evidence)).toMatchObject({ generation: 1, canRollback: true });
  expect(() => db.activate(scope, 0, evidence)).toThrow();
  expect(db.forTask('new-task', scope)).toEqual(bundle);
  expect(db.forTask('child', scope, 'already-running')).toEqual({});
  expect(db.forTask('other-project', { ...scope, workspace: path.join(dir, 'other') })).toEqual({});
  db.close();
  db = new WorkspaceVersions(path.join(dir, 'versions.db'));
  db.rollback(scope, 1);
  expect(db.forTask('new-task', scope)).toEqual(bundle);
  expect(db.forTask('child-after-rollback', scope, 'new-task')).toEqual(bundle);
  expect(db.forTask('next-task', scope)).toEqual({});
  expect(db.forTask('new-task', { ...scope, model: 'different-model' })).toEqual({});
});

it('requires the approved digest, scope and allowable settings', () => {
  const scope = { workspace: dir, agentId: 'build', model: 'test' };
  const bundle = { toolOutputMaxBytes: 1024 };
  const evidence = { scope, bundle, candidateDigest: workspaceBundleDigest(bundle), parentDigest: null,
    qualified: true as const, trialId: 'one', modelRevision: 'a'.repeat(64) };
  expect(() => db.activate(scope, 0, { ...evidence, candidateDigest: 'another' })).toThrow();
  expect(() => db.activate({ ...scope, agentId: 'other' }, 0, evidence)).toThrow();
  expect(() => workspaceBundleDigest({ ...bundle, permission: 'allow' } as typeof bundle)).toThrow();
  expect(() => workspaceBundleDigest({ toolOutputMaxBytes: -1 })).toThrow();
  expect(db.current(scope).generation).toBe(0);
});

it.each(['deliverables', 'tokens', 'time', 'healthy'])('limits exposure to three matched pairs and reacts to %s', outcome => {
  const scope = { workspace: dir, agentId: 'build', model: 'test' };
  expect(db.isSampling(scope)).toBe(false);
  const bundle = { toolOutputMaxLines: 50 };
  db.activate(scope, 0, { scope, bundle, candidateDigest: workspaceBundleDigest(bundle), parentDigest: null,
    modelRevision: 'c'.repeat(64), trialId: 't', qualified: true });
  for (let i = 0; i < 6; i++) expect(db.forTask('task-' + i, scope)).toEqual(i % 2 ? {} : bundle);
  expect(db.forTask('over-cap', scope)).toEqual({});
  expect(db.isSampling(scope)).toBe(true);
  for (let i = 0; i < 6; i++) {
    const candidate = i % 2 === 0;
    db.recordOutcome('task-' + i, scope, { passed: !(candidate && outcome === 'deliverables'),
      tokens: candidate && outcome === 'tokens' ? 3500 : 1600,
      elapsedMs: candidate && outcome === 'time' ? 32000 : 15000 });
  }
  expect(db.forTask('future', scope)).toEqual(outcome === 'healthy' ? bundle : {});
  expect(db.forTask('task-0', scope)).toEqual(bundle);
  expect(db.current(scope).rollout).toMatch(outcome === 'healthy' ? /completed/ : /Automatic rollback/);
  expect(db.isSampling(scope)).toBe(false);
});
