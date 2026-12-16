import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessLab } from '@main/services/harness-lab/lab';
import { fixtures, grade, qualifies, requestBound, summarize } from '@main/services/harness-lab/evaluation';
import { localSolver } from '@main/services/harness-lab/ollama';
import { callSolver, resolveLabSolver } from '@main/services/harness-lab/solver';
import { sourceControls, interaction } from '@main/services/harness-lab/source-ablation';
import { sourceManifest, visibleSourceCaseCount } from '@main/services/harness-lab/source-manifest';
import * as isolated from '@main/services/harness-lab/local-runner';
import * as grading from '@main/services/harness-lab/evaluation';
import { signConfidence, trialStatistics } from '@main/services/harness-lab/statistics';
vi.mock('@main/store/secureStorage', () => ({ getApiKey: vi.fn(() => 'fake-test-key') }));
vi.mock('@main/services/harness-lab/native-task-gates', () => ({ runNativeTaskGate: async () => true }));
vi.mock('@main/services/harness-lab/tool-preflight', () => ({ inspectInstalledTools: async () => 'Synthetic catalog verified' }));
import { WorkspaceVersions } from '@main/services/harness-lab/workspace-versions';

const mocks = vi.hoisted(() => ({ versions: undefined as WorkspaceVersions | undefined }));
vi.mock('electron', () => ({ app: { getVersion: () => '0.6.4', getPath: () => dir, isPackaged: false } }));
vi.mock('@main/services/harness-lab/workspace-versions', async importOriginal => ({
  ...await importOriginal<typeof import('@main/services/harness-lab/workspace-versions')>(),
  getWorkspaceVersions: () => mocks.versions!,
}));
vi.mock('@main/services/harness-lab/local-runner', () => ({
  baselineSource: 'trigger : 0.03; target : 0.07;', suggestedSource: 'trigger : 0.04; target : 0.08;',
  sourceModule: 'fixture.ts', discoverSandbox: async () => {}, sourceRunnerIssue: vi.fn(() => 'Missing isolated worker.'),
  stopTrialSandbox: vi.fn(), runIsolatedSource: vi.fn(() => { throw new Error('must never execute'); }),
}));

vi.setConfig({ testTimeout: 25000 });
const waitForEvidence = (assertion: () => void) => vi.waitFor(assertion, { timeout: 15000, interval: 100 });

let dir: string;
let lab: HarnessLab;
const solver = resolveLabSolver({ provider: 'ollama', model: 'ollama/test' })!;
const scope = () => ({ agentId: 'desk', workspace: dir, model: 'test' });
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'harness-lab-'));
  mocks.versions = new WorkspaceVersions(path.join(dir, 'versions.db'));
  lab = new HarnessLab(path.join(dir, 'lab.db'), path.join(dir, 'tokens.db'));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await lab.close();
  vi.restoreAllMocks();
  vi.mocked(isolated.sourceRunnerIssue).mockReturnValue('Missing isolated worker.');
  mocks.versions!.close();
  rmSync(dir, { recursive: true, force: true });
});

it('expires workspace consent and removes retained raw evidence without deleting the audit decision', async () => {
  fakeLocalModel(() => ({ model: 'test', done: true, message: { content: '{}' }, prompt_eval_count: 7, eval_count: 2 }));
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const { trials } = await lab.dispatch(scope(),solver,{action:'prepare',kind:'prompt',value:'Retention fixture',tokenLimit:requestBound*2});
  await lab.dispatch(scope(),solver,{action:'run',trialId:trials[0].id});
  await waitForEvidence(() => expect(lab.view(scope(),solver).trials[0].finishedAt).toBeTruthy());
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(Date.now()+31*24*3600000);
  expect((await lab.dispatch(scope(),solver,{action:'view'})).enabled).toBe(false);
  await expect(lab.dispatch(scope(),solver,{action:'run',trialId:trials[0].id})).rejects.toThrow('Enable');
  const renewed = await lab.dispatch(scope(),solver,{action:'enable'});
  expect(renewed.trials[0]).toMatchObject({evidenceExpired:true,value:'',observations:[],workspaceEligible:false});
  const audit=(await lab.dispatch(scope(),solver,{action:'exportAudit'})).auditExport!;
  expect(audit).toContain('raw evidence expired');
  expect(audit).not.toContain('Retention fixture');
});

it('derives four-arm source scores from worker predictions, records the observed interaction and replays without a worker', async () => {
  vi.mocked(isolated.sourceRunnerIssue).mockReturnValue(undefined);
  const worker = vi.mocked(isolated.runIsolatedSource).mockImplementation(async (source, inputs) => {
    const min = source.includes('0.04') ? 0.04 : 0.03;
    const max = source.includes('0.08') ? 0.08 : 0.07;
    return inputs.map(c => [Number(c.remaining < Math.min(4000, Math.floor(c.limit * min))), Number(c.remaining >= Math.min(10000, Math.floor(c.limit * max)))]);
  });
  worker.mockClear();
  await lab.dispatch(scope(), null, { action: 'enable' });
  const { trials } = await lab.dispatch(scope(), null, { action: 'prepare', kind: 'source', value: isolated.suggestedSource, tokenLimit: 0 });
  await lab.dispatch(scope(), null, { action: 'run', trialId: trials[0].id });
  await waitForEvidence(() => expect(lab.view(scope(), null).trials[0].state).toBe('observed'));
  expect(worker).toHaveBeenCalledTimes(4);
  const replay = await lab.dispatch(scope(), null, { action: 'replay', trialId: trials[0].id });
  expect(replay.trials[0]).toMatchObject({ candidateTasks: 21, replayed: true, tokensUsed: 0, workspaceEligible: false });
  expect(replay.trials[0].interaction?.arms).toHaveLength(4);
  expect(worker).toHaveBeenCalledTimes(4);
});

it('holds out 12 new policy boundaries, keeps answers on the host and replays the original seed', async () => {
  const publicInputs = sourceManifest('public reference').slice(0, visibleSourceCaseCount);
  const publicThresholds = Object.fromEntries(publicInputs.map(({limit}) => [limit, [Math.min(4000,Math.floor(limit*0.04)), Math.min(10000,Math.floor(limit*0.08))]]));
  // The guest candidate knows the published examples. Its two incompatible fallback thresholds fail every unseen limit.
  const source = `const examples = ${JSON.stringify(publicThresholds)};
    export function computeCompactionThresholds({contextLimitTokens: n}) {
      const [triggerTokens,targetTokens] = examples[n] ?? [n+1,0];
      return {triggerTokens,targetTokens};
    }`;
  vi.mocked(isolated.sourceRunnerIssue).mockReturnValue(undefined);
  const worker = vi.mocked(isolated.runIsolatedSource).mockImplementation(async (code, inputs) => inputs.map(input => {
    expect(Object.keys(input).sort()).toEqual(['limit','remaining']);
    const [trigger,target] = code === source ? publicThresholds[input.limit] ?? [input.limit+1,0] :
      [Math.min(4000,Math.floor(input.limit*0.03)), Math.min(10000,Math.floor(input.limit*0.07))];
    return [Number(input.remaining < trigger),Number(input.remaining >= target)];
  }));
  worker.mockClear();
  await lab.dispatch(scope(),null,{action:'enable'});
  const row = (await lab.dispatch(scope(),null,{action:'prepare',kind:'source',value:source,tokenLimit:0})).trials[0];
  const reader = new DatabaseSync(path.join(dir,'lab.db'),{readOnly:true});
  const getManifest = (id: string) => JSON.parse(String(reader.prepare("SELECT json_extract(payload,'$.manifest') AS plan FROM trials WHERE id=?").get(id)!.plan)) as
    {seed:string;source:isolated.CompactionCase[]};
  try {
    const original = getManifest(row.id);
    expect(original.seed).not.toBe(row.id);
    expect(original.source).toEqual(sourceManifest(original.seed));
    const hidden = original.source.slice(visibleSourceCaseCount);
    expect(hidden).toHaveLength(12);
    expect(new Set(hidden.map(c=>c.limit)).size).toBe(12);
    for (const [i,c] of hidden.entries()) {
      expect(publicThresholds[c.limit]).toBeUndefined();
      const boundary=i%2 ? Math.min(10000,Math.floor(c.limit*0.08)) : Math.min(4000,Math.floor(c.limit*0.04));
      expect(Math.abs(c.remaining-boundary)).toBeLessThanOrEqual(1);
    }
    await lab.dispatch(scope(),null,{action:'run',trialId:row.id});
    await waitForEvidence(()=>expect(lab.view(scope(),null).trials[0].state).toBe('observed'));
    const originalCalls=worker.mock.calls.length;
    expect(worker.mock.calls.at(-1)![1]).toEqual(original.source);
    const replay=(await lab.dispatch(scope(),null,{action:'replay',trialId:row.id})).trials[0];
    expect(replay).toMatchObject({replayed:true,candidateTasks:visibleSourceCaseCount,plannedPairs:visibleSourceCaseCount+12,outcome:'task-failure'});
    expect(worker).toHaveBeenCalledTimes(originalCalls);
    expect(getManifest(row.id)).toEqual(original);
    const repeat=(await lab.dispatch(scope(),null,{action:'prepareRepeat',trialId:row.id})).trials[0];
    expect(getManifest(repeat.id)).toEqual(original);
    const fresh=(await lab.dispatch(scope(),null,{action:'prepare',kind:'source',value:source,tokenLimit:0})).trials[0];
    const next=getManifest(fresh.id);
    expect(next.seed).not.toBe(original.seed);
    expect(next.source.slice(0,visibleSourceCaseCount)).toEqual(publicInputs);
    expect(next.source.slice(visibleSourceCaseCount)).not.toEqual(hidden);
    const app = (await import('electron')).app;
    vi.spyOn(app,'getVersion').mockReturnValue('next-release-fixture');
    const archived = (await lab.dispatch(scope(),null,{action:'replay',trialId:row.id})).trials.find(t=>t.id===row.id)!;
    expect(archived).toMatchObject({evaluatorStatus:'previous release',replayed:true,workspaceEligible:false});
    expect(archived.evidenceDigest).toBe(replay.evidenceDigest);
    await expect(lab.dispatch(scope(),null,{action:'prepareRepeat',trialId:row.id})).rejects.toThrow('previous trial');
    expect(worker).toHaveBeenCalledTimes(originalCalls);
    // Two unreleased builds can report the same version. Load the preserved evidence under a different actual gate fingerprint.
    vi.mocked(app.getVersion).mockRestore();
    await lab.close();
    vi.doMock('../../../../src/main/services/harness-lab/product-gates.ts?raw',()=>({default:'A different release gate implementation.'}));
    vi.resetModules();
    try {
      const {HarnessLab:RevisedLab}=await import('@main/services/harness-lab/lab');
      lab=new RevisedLab(path.join(dir,'lab.db'),path.join(dir,'tokens.db'));
      expect(lab.view(scope(),null).trials.find(t=>t.id===row.id)).toMatchObject({evaluatorStatus:'grader changed',evidenceDigest:replay.evidenceDigest});
      await expect(lab.dispatch(scope(),null,{action:'replay',trialId:row.id})).rejects.toThrow('grader version');
      await expect(lab.dispatch(scope(),null,{action:'prepareRepeat',trialId:row.id})).rejects.toThrow('previous trial');
    } finally {
      vi.doUnmock('../../../../src/main/services/harness-lab/product-gates.ts?raw');
      vi.resetModules();
    }
  } finally {reader.close();}
});

it('separates a broken grader from model failure and excludes invalid comparisons', async () => {
  vi.spyOn(grading, 'grade').mockReturnValueOnce([true]);
  fakeLocalModel(() => ({ model: 'test', done: true, message: { content: '{}' }, prompt_eval_count: 70, eval_count: 5 }));
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const { trials } = await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'prompt', value: 'Delta', tokenLimit: 32000 });
  await lab.dispatch(scope(), solver, { action: 'run', trialId: trials[0].id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].outcome).toBe('invalid-grader'));
  expect(lab.view(scope(), solver).trials[0]).toMatchObject({ attemptedPairs: 1, finishedPairs: 1, invalidPairs: 1, completedPairs: 0, workspaceEligible: false });
});

it('requires workspace opt-in and separate experiment approval, then preflights the total allowance', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const command = { action: 'prepare', kind: 'prompt', value: 'Use the evidence.', tokenLimit: requestBound * 2 } as const;
  await expect(lab.dispatch(scope(), solver, command)).rejects.toThrow('Enable');
  await lab.dispatch(scope(), solver, { action: 'enable' });
  await expect(lab.dispatch(scope(), solver, { ...command, tokenLimit: 1 })).rejects.toThrow('maximum allowance');
  await expect(lab.dispatch(scope(), solver, { ...command, kind: 'source', tokenLimit: 0 })).rejects.toThrow('isolated worker');
  const view = await lab.dispatch(scope(), solver, command);
  expect(view.trials[0].state).toBe('prepared');
  expect(fetchMock).not.toHaveBeenCalled();
  expect((await lab.dispatch({ ...scope(), workspace: dir + '-other' }, solver, { action: 'view' })).enabled).toBe(false);
  await lab.dispatch(scope(), solver, { action: 'disable' });
  await expect(lab.dispatch(scope(), solver, { action: 'run', trialId: view.trials[0].id })).rejects.toThrow('Enable');
});

function fakeLocalModel(answer: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const data = url.endsWith('/api/tags') ? { models: [{ name: 'test', digest: 'e'.repeat(64) }] }
      : url.endsWith('/api/show') ? { details: { format: 'gguf' } } : answer(url, init);
    return new Response(JSON.stringify(data));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

it('runs distinct generations under one grant, promotes the qualified winner as the next experimental baseline and can roll it back', async () => {
  const { suggestedPrompt } = grading;
  const reader = new DatabaseSync(path.join(dir, 'lab.db'), { readOnly: true });
  const casesByTrial = new Map<string, ReturnType<typeof fixtures>>();
  const runningId = reader.prepare("SELECT id FROM trials WHERE state='running'");
  const casePlan = reader.prepare("SELECT json_extract(payload,'$.manifest.seed') AS seed, json_extract(payload,'$.view.kind') AS kind FROM trials WHERE id=?");
  let outbound = 0;
  fakeLocalModel((_url, init) => {
    outbound++;
    const id = String(runningId.get()!.id);
    if (!casesByTrial.has(id)) {
      const active = casePlan.get(id)!;
      casesByTrial.set(id, fixtures(String(active.seed), String(active.kind)));
    }
    const { messages } = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
    const fixture = casesByTrial.get(id)!.find(f => messages.some(m => m.content.startsWith(f.task)))!;
    const pass = !!fixture.chatHistory || messages[0].content.includes(suggestedPrompt);
    const report = JSON.stringify({ answer: fixture.answer, evidence: fixture.evidence });
    const ops = [{ action: 'read', file: 'task.log' }, { action: 'write', file: 'draft.json', text: report }, { action: 'rename', file: 'draft.json', to: 'report.json' },
    { action: 'delete', file: 'stale.txt' }, { action: 'validate', file: 'report.json' }, { action: 'finish' }];
    const turn = messages.filter(m => m.role === 'assistant').length;
    const content = fixture.workspace ? JSON.stringify(pass ? ops[turn] : { action: 'finish' }) : pass ? report : '{}';
    return { model: 'test', done: true, message: { content }, prompt_eval_count: 12, eval_count: 12 };
  });
  try {
    await lab.dispatch(scope(), solver, { action: 'enable' });
    await lab.dispatch(scope(), solver, { action: 'grantSeriesDeployment', enabled: true });
    const draft = (await lab.dispatch(scope(), solver, { action: 'prepareSeries', maxTokens: 100_000, maxGenerations: 3, noGainLimit: 1 })).automation!;
    expect(draft.state).toBe('prepared'); expect(outbound).toBe(0);
    await lab.dispatch(scope(), solver, { action: 'runSeries', seriesId: draft.id });
    await expect(lab.dispatch(scope(), solver, { action: 'runSeries', seriesId: draft.id })).rejects.toThrow();
    const seriesState = reader.prepare("SELECT json_extract(payload,'$.state') AS state FROM experiment_series WHERE id=?");
    await vi.waitFor(() => expect(seriesState.get(draft.id)?.state).toBe('finished'), {timeout:60_000,interval:250});
    const end = lab.view(scope(), solver);
    const series = end.automation!;
    expect(series, series.reason).toMatchObject({ noGains: 1, reason: expect.stringMatching(/no-gain/), reserved: 0, spent: 24 * outbound });
    expect(series.steps).toHaveLength(2);
    expect(series.steps[0]).toMatchObject({ state: 'qualified', promoted: true, applied: true });
    expect(series.steps[1].hypothesis).not.toBe(series.steps[0].hypothesis);
    expect(end.trials[0].basisTrialId).toBe(series.steps[0].trialId);
    expect(end.trials[0].baselineValue).not.toBe(end.trials[0].value);
    expect(end.activeDigest).toBe(end.trials[1].digest);
    expect(end.trials.reduce((sum, t) => sum + t.tokensUsed, 0)).toBe(series.spent);
    expect(end.trials[0].tokenLimit).toBe(series.maxTokens - end.trials[1].tokensUsed);
    const restored = await lab.dispatch(scope(), solver, { action: 'rollback', generation: end.generation });
    expect(restored.activeDigest).toBeNull(); expect(restored.deploymentGranted).toBe(false);
  } finally { reader.close(); }
}, 75_000);

it('keeps an uncertain series call reserved through shutdown and explicit resume without duplicating a provider call', async () => {
  let requests = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'test', digest: 'e'.repeat(64) }] }));
    if (url.endsWith('/api/show')) return new Response(JSON.stringify({ details: { format: 'gguf' } }));
    requests++;
    return new Promise((_res, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('Stopped')), { once: true }));
  });
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const series = (await lab.dispatch(scope(), solver, { action: 'prepareSeries', maxTokens: 100_000, maxGenerations: 3, noGainLimit: 2 })).automation!;
  await lab.dispatch(scope(), solver, { action: 'runSeries', seriesId: series.id });
  await waitForEvidence(() => expect(requests).toBe(1));
  await lab.close();
  lab = new HarnessLab(path.join(dir, 'lab.db'), path.join(dir, 'tokens.db'));
  expect(lab.view(scope(), solver).automation).toMatchObject({ state: 'paused', reserved: solver.bound, spent: 0 });
  await lab.dispatch(scope(), solver, { action: 'resumeSeries', seriesId: series.id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).automation).toMatchObject({ state: 'finished', reserved: solver.bound, reason: expect.stringMatching(/unconfirmed/) }));
  expect(requests).toBe(1);
});

it('cancels the owned series, preserves its reservation and refuses to spend against a changed reviewed cap', async () => {
  let requests = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'test', digest: 'e'.repeat(64) }] }));
    if (url.endsWith('/api/show')) return new Response(JSON.stringify({ details: { format: 'gguf' } }));
    requests++;
    return new Promise((_res, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('Stopped')), { once: true }));
  });
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const command = { action: 'prepareSeries' as const, maxTokens: 100_000, maxGenerations: 2, noGainLimit: 1 };
  const changed = (await lab.dispatch(scope(), solver, command)).automation!;
  const db = new DatabaseSync(path.join(dir, 'lab.db'));
  try { db.prepare("UPDATE experiment_series SET payload=json_set(payload,'$.maxTokens',200000) WHERE id=?").run(changed.id); } finally { db.close(); }
  await expect(lab.dispatch(scope(), solver, { action: 'runSeries', seriesId: changed.id })).rejects.toThrow('changed');
  const current = (await lab.dispatch(scope(), solver, command)).automation!;
  await lab.dispatch(scope(), solver, { action: 'runSeries', seriesId: current.id });
  await waitForEvidence(() => expect(requests).toBe(1));
  const other = { ...scope(), model: 'other' };
  await expect(lab.dispatch(other, solver, { action: 'cancelSeries', seriesId: current.id })).rejects.toThrow('different configuration');
  await lab.dispatch(scope(), solver, { action: 'cancelSeries', seriesId: current.id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].state).not.toBe('running'));
  expect(lab.view(scope(), solver).automation).toMatchObject({ state: 'cancelled', reserved: solver.bound, spent: 0 });
  expect(requests).toBe(1);
});

it('runs an explicitly approved controlled comparison, counts all real child requests and replays its saved workspace grades', async () => {
  const fetchCalls = fakeLocalModel((_url, init) => {
    const messages = JSON.parse(String(init?.body)).messages;
    const task = JSON.parse(messages[1].content.split('\n').at(-1));
    const completed = new Set((task.completed ?? []).map((f: { file: string }) => f.file));
    const result = task.available ? { assign: task.available.filter((n: string) => !completed.has(n)) }
      : task.assignments ? { writes: task.assignments.filter((a: { output: string }) => !completed.has(a.output)).map((a: { output: string; text: string }) => ({ file: a.output, text: a.text.split('active=')[1] })) }
        : { files: task.files.map((f: { file: string }) => f.file) };
    return { model: 'test', done: true, message: { content: JSON.stringify(result) }, prompt_eval_count: 70, eval_count: 5, prompt_eval_cached_count: 20 };
  });
  const draft = { action: 'prepare', kind: 'delegation', value: 'scoped-children', tokenLimit: 60_000 } as const;
  await expect(lab.dispatch(scope(), solver, draft)).rejects.toThrow('Enable');
  await lab.dispatch(scope(), solver, { action: 'enable' });
  await expect(lab.dispatch(scope(), { ...solver, immutable: false }, draft)).rejects.toThrow('pinned');
  await expect(lab.dispatch(scope(), solver, { ...draft, tokenLimit: requestBound * 2 })).rejects.toThrow('each task');
  const review = (await lab.dispatch(scope(), solver, draft)).trials[0];
  expect(fetchCalls).not.toHaveBeenCalled();
  expect(review).toMatchObject({ plannedPairs: 6, tokenLimit: 60_000, workspaceEligible: false, resourcePlan: { maxCalls: 40, armLimit: 30_000 } });
  await lab.dispatch(scope(), solver, { action: 'run', trialId: review.id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].state).toBe('observed'));
  const replay = (await lab.dispatch(scope(), solver, { action: 'replay', trialId: review.id })).trials[0];
  expect(replay).toMatchObject({
replayed: true, baselineTasks: 6, candidateTasks: 6, workspaceEligible: false, baselineTokens: 1050, candidateTokens: 1800,
    statistics: {
taskMetrics: {
baseline: { attempts: 6, verified: 6, children: 0, tokensPerSuccess: 175 },
        candidate: { attempts: 6, verified: 6, children: 10, interrupted: 2, missedOutputs: 0, duplicateWrites: 0, tokensPerSuccess: 300 }
}
}
});
  expect(fetchCalls.mock.calls.filter(([url]) => url.endsWith('/api/chat'))).toHaveLength(38);
});

it('ends only the arm that exhausts its per-task allowance and charges each attempted call exactly once', async () => {
  const fetchCalls = fakeLocalModel(() => ({ model: 'test', done: true, message: { content: '{}' }, prompt_eval_count: 70, eval_count: 5 }));
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const trial = (await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'delegation', value: 'scoped-children', tokenLimit: 12 * requestBound })).trials[0];
  await lab.dispatch(scope(), solver, { action: 'run', trialId: trial.id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].state).toBe('observed'));
  const result = lab.view(scope(), solver).trials[0];
  expect(result).toMatchObject({
completedPairs: 6, baselineTasks: 0, candidateTasks: 0, tokensUsed: 900, workspaceEligible: false,
    statistics: { taskMetrics: { baseline: { attempts: 6, tokensPerSuccess: null }, candidate: { attempts: 6, tokensPerSuccess: null } } }
});
  expect(fetchCalls.mock.calls.filter(([url]) => url.endsWith('/api/chat'))).toHaveLength(12);
});

it('stops the entire series when the next solver request could exceed its reserved share', async () => {
  let outbound = 0;
  fakeLocalModel(() => {
    outbound++;
    return { model: 'test', done: true, message: { content: '{}' }, prompt_eval_count: 7, eval_count: 2 };
  });
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const series = (await lab.dispatch(scope(), solver, { action: 'prepareSeries', maxTokens: 2 * solver.bound, maxGenerations: 4, noGainLimit: 2 })).automation!;
  await lab.dispatch(scope(), solver, { action: 'runSeries', seriesId: series.id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).automation?.state).toBe('finished'));
  const end = lab.view(scope(), solver);
  expect(outbound).toBeGreaterThan(0);
  expect(outbound).toBeLessThanOrEqual(2);
  expect(end.automation).toMatchObject({ spent: 9 * outbound, reserved: 0, reason: expect.stringMatching(/approved allowance/) });
  expect(end.automation?.steps).toHaveLength(1);
  expect(end.trials[0].outcome).toBe('policy-block');
});

it('requires a new approval on a different model and labels a partial same-manifest comparison observational',async () => {
  const firstModel = fakeLocalModel(() => ({model:'test',done:true,message:{content:'{}'},prompt_eval_count:70,eval_count:5}));
  const oldScope=scope();
  await lab.dispatch(oldScope,solver,{action:'enable'});
  const original=(await lab.dispatch(oldScope,solver,{action:'prepare',kind:'prompt',value:'Use evidence.',tokenLimit:requestBound*2})).trials[0];
  await lab.dispatch(oldScope,solver,{action:'run',trialId:original.id});
  await waitForEvidence(()=>expect(lab.view(oldScope,solver).trials[0].finishedAt).toBeTruthy());
  const newScope={...oldScope,model:'other'};
  const other=resolveLabSolver({provider:'ollama',model:'ollama/other'})!;
  const priorCount=firstModel.mock.calls.length;
  const target=(await lab.dispatch(newScope,other,{action:'prepareModelComparison',trialId:original.id,tokenLimit:requestBound*2})).trials[0];
  expect(firstModel.mock.calls.length).toBe(priorCount);
  expect(target).toMatchObject({state:'prepared',comparedModelTrial:original.id,workspaceEligible:false});
  vi.stubGlobal('fetch',async(url:string) => new Response(JSON.stringify(url.endsWith('/api/tags') ? {models:[{name:'other',digest:'b'.repeat(64)}]}
    : url.endsWith('/api/show') ? {details:{format:'gguf'}} : {model:'other',done:true,message:{content:'{}'},prompt_eval_count:44,eval_count:5})));
  await lab.dispatch(newScope,other,{action:'run',trialId:target.id});
  await waitForEvidence(()=>expect(lab.view(newScope,other).trials[0].modelComparison).toBeTruthy());
  const compared=lab.view(newScope,other).trials[0];
  expect(compared.modelComparison).toMatchObject({matched:false,models:[{name:'test',baselineTokens:75},{name:'other',baselineTokens:49}]});
  expect(compared.workspaceEligible).toBe(false);
});

it('reserves and settles real attempts, pauses before an over-budget call and preserves that result on restart', async () => {
  const fetchMock = fakeLocalModel(() => ({ model: 'test', done: true, message: { content: '{}' }, prompt_eval_count: 70, eval_count: 5 }));
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const view = await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'prompt', value: 'Try again', tokenLimit: requestBound * 2 });
  const id = view.trials[0].id;
  await lab.dispatch(scope(), solver, { action: 'run', trialId: id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].state).toBe('inconclusive'));
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/api/chat'))).toHaveLength(2);
  expect(lab.view(scope(), solver).trials[0]).toMatchObject({ tokensUsed: 150, tokensReserved: 0, completedPairs: 1, attemptedPairs: 2, finishedPairs: 1, invalidPairs: 0, outcome: 'policy-block' });
  await lab.close();
  lab = new HarnessLab(path.join(dir, 'lab.db'), path.join(dir, 'tokens.db'));
  await expect(lab.dispatch(scope(), solver, { action: 'run', trialId: id })).rejects.toThrow('Prepare it again');
  await expect(lab.dispatch(scope(), solver, { action: 'activate', trialId: id, generation: 0, digest: view.trials[0].digest })).rejects.toThrow('ineligible');
  const repeat = await lab.dispatch(scope(), solver, { action: 'prepareRepeat', trialId: id });
  await lab.dispatch(scope(), solver, { action: 'run', trialId: repeat.trials[0].id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].repeatComparison).toEqual({ pairs: 1, baselineChanged: 0, candidateChanged: 0 }));
  const audit = JSON.parse((await lab.dispatch(scope(), solver, { action: 'exportAudit' })).auditExport!);
  expect(audit.events.length).toBeGreaterThan(3);
  expect(JSON.stringify(audit)).not.toContain('Try again');
  const db = new DatabaseSync(path.join(dir, 'lab.db'));
  try {
    db.prepare("UPDATE trials SET payload=json_set(payload,'$.manifest.solver[0].answer','changed') WHERE id=?").run(id);
    await expect(lab.dispatch(scope(), solver, { action: 'replay', trialId: id })).rejects.toThrow('evidence or grader');
    const next = await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'prompt', value: 'Compare again', tokenLimit: requestBound * 2 });
    const history = next.trials[0].proposal!.evidence.history;
    expect(history.some(row => row.startsWith(repeat.trials[0].id))).toBe(true);
    expect(history.some(row => row.startsWith(id))).toBe(false);
    db.exec('DELETE FROM lab_audit WHERE seq=2');
    await expect(lab.dispatch(scope(), solver, { action: 'exportAudit' })).rejects.toThrow('transition is missing');
  } finally { db.close(); }
});

it('compares both arms, applies only the qualified immutable prompt, then rolls back', async () => {
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const view = await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'prompt', value: 'Candidate instruction.', tokenLimit: 100_000 });
  const trial = view.trials[0];
  const cases = fixtures(trial.id);
  fakeLocalModel((_url, init) => {
    const { messages } = JSON.parse(String(init?.body));
    const fixture = cases.find(f => messages.some((m: {content:string}) => m.content.startsWith(f.task)))!;
    const shouldPass = !!fixture.chatHistory || messages[0].content.includes('Candidate instruction.');
    const report = JSON.stringify({ answer: fixture.answer, evidence: fixture.evidence });
    const steps = [{ action: 'read', file: 'task.log' }, { action: 'write', file: 'draft.json', text: report },
      { action: 'rename', file: 'draft.json', to: 'report.json' }, { action: 'delete', file: 'stale.txt' }, { action:'validate', file:'report.json' }, { action: 'finish' }];
    const turn = messages.filter((m: {role: string}) => m.role === 'assistant').length;
    const content = fixture.workspace ? JSON.stringify(shouldPass ? steps[turn] : { action: 'finish' }) : shouldPass ? report : '{}';
    return { model: 'test', message: { content }, done: true, prompt_eval_count: 12, eval_count: 12 };
  });
  await lab.dispatch(scope(), solver, { action: 'run', trialId: trial.id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].state).toBe('qualified'));
  const completed = lab.view(scope(), solver).trials[0];
  expect(completed).toMatchObject({ baselineTasks: cases.filter(f => f.chatHistory).length*2, candidateTasks: cases.length * 2, candidateCriteria: cases.reduce((n, f) => n + (f.workspace ? 7 : 2), 0) * 2 });
  expect(completed.productGates?.checks.every(g => g.passed)).toBe(true);
  expect(completed.observations.find(x => x.name === 'workspace deliverable repair')?.workspaceChanges).toEqual(expect.arrayContaining(['renamed draft.json → report.json', 'deleted stale.txt', 'created validation.json']));
  const replay = await lab.dispatch(scope(), solver, { action: 'replay', trialId: trial.id });
  expect(replay.trials[0].replayed).toBe(true);
  await expect(lab.dispatch(scope(), solver, { action: 'activate', trialId: trial.id, generation: 0, digest: 'other' })).rejects.toThrow('ineligible');
  expect((await lab.dispatch(scope(), solver, { action: 'activate', trialId: trial.id, generation: 0, digest: trial.digest })).activeDigest).toBe(trial.digest);
  expect((await lab.dispatch(scope(), solver, { action: 'rollback', generation: 1 })).activeDigest).toBe(null);
  const evolved = await lab.dispatch(scope(), solver, { action: 'useBaseline', trialId: trial.id });
  expect(evolved.labBaselineId).toBe(trial.id);
  expect(evolved.activeDigest).toBe(null);
  const next = await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'settings', value: '100', tokenLimit: 100_000 });
  expect(next.trials[0]).toMatchObject({ state: 'prepared', basisTrialId: trial.id });
  expect(next.trials[0].series).toMatchObject({ root: trial.id, generation: 2, maxTokens: 300000 });
  expect(next.trials[0].proposal?.evidence.files.length).toBeGreaterThan(0);
  expect(next.trials[0].proposal?.evidence.steps.length).toBeGreaterThan(0);
  expect(JSON.stringify(next.trials[0].proposal)).not.toContain('workspace project handoff');
  await expect(lab.dispatch(scope(), solver, { action: 'prepare', kind: 'settings', value: '101', tokenLimit: 300000 })).rejects.toThrow('series token ceiling');
});

it('retains unresolved reservations on cancellation and prevents another outbound request', async () => {
  let dispatches = 0;
  const stop = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'test', digest: 'c'.repeat(64) }] }));
    if (url.endsWith('/api/show')) return new Response(JSON.stringify({ details: { format: 'gguf' } }));
    dispatches++;
    return new Promise((_res, reject) => init?.signal?.addEventListener('abort', () => { stop(); reject(new Error('Cancelled.')); }, { once: true }));
  }));
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const draft = await lab.dispatch(scope(), solver, { action: 'prepare', value: 'Another candidate', kind: 'prompt', tokenLimit: 32_000 });
  const id = draft.trials[0].id;
  await lab.dispatch(scope(), solver, { action: 'run', trialId: id });
  await waitForEvidence(() => expect(dispatches).toBe(1));
  await lab.dispatch(scope(), solver, { action: 'cancel', trialId: id });
  await waitForEvidence(() => expect(lab.view(scope(), solver).trials[0].state).toBe('inconclusive'));
  expect(stop).toHaveBeenCalledOnce();
  expect(lab.view(scope(), solver).trials[0]).toMatchObject({ tokensReserved: requestBound, tokensUsed: 0 });
  expect(dispatches).toBe(1);
});

it('restricts MiniMax credentials to the approved HTTPS origin and counts cached input inside the total', async () => {
  const model = { provider: 'minimax', model: 'minimax/MiniMax-M2.7' };
  expect(resolveLabSolver(model, 'https://proxy.invalid/v1')).toBeNull();
  expect(resolveLabSolver({ ...model, baseUrl: 'https://api.minimax.io/v1' }, 'https://other.invalid/v1')).toBeNull();
  expect(resolveLabSolver({ ...model, model: 'minimax/unknown' }, 'https://api.minimax.io/v1')).toBeNull();
  const mini = resolveLabSolver(model, 'https://api.minimax.io/v1')!;
  expect(mini).toMatchObject({ immutable: false, bound: 262144 + 192 });
  const fake = vi.fn(async () => new Response(JSON.stringify({ model: mini.name,
    usage: { prompt_tokens: 49, completion_tokens: 4, total_tokens: 53, prompt_tokens_details: { cached_tokens: 40 } },
    choices: [{ message: { content: '{}' } }] })));
  vi.stubGlobal('fetch', fake);
  expect(await callSolver(mini, [{ role: 'user', content: 'fixture' }], 0, new AbortController().signal)).toMatchObject({ tokens: 53 });
  expect(fake).toHaveBeenCalledWith('https://api.minimax.io/v1/chat/completions', expect.objectContaining({ redirect: 'error' }));
});

it('waits for interrupted requests before closing storage and retains their reservation', async () => {
  let started = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'test', digest: 'c'.repeat(64) }] }));
    if (url.endsWith('/api/show')) return new Response(JSON.stringify({ details: { format: 'gguf' } }));
    started = true;
    return new Promise((_res, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Stopped')), { once: true }));
  }));
  await lab.dispatch(scope(), solver, { action: 'enable' });
  const { trials } = await lab.dispatch(scope(), solver, { action: 'prepare', kind: 'prompt', value: 'Delta', tokenLimit: 32000 });
  await lab.dispatch(scope(), solver, { action: 'run', trialId: trials[0].id });
  await waitForEvidence(() => expect(started).toBe(true));
  await lab.close();
  lab = new HarnessLab(path.join(dir, 'lab.db'), path.join(dir, 'tokens.db'));
  expect(lab.view(scope(), solver).trials[0]).toMatchObject({ state: 'interrupted', tokensReserved: requestBound, outcome: 'infrastructure-failure' });
  expect(lab.view(scope(), solver).trials[0].canResume).toBe(false);
});

it('resumes a settled pair boundary after restart with the original limit and without repeating its calls', async () => {
  let calls = 0, paused = false, allowResume = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/api/tags')) {
      if (calls === 2 && !allowResume) {
        paused = true;
        return new Promise((_res, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Stopped')), { once:true }));
      }
      return new Response(JSON.stringify({models:[{name:'test',digest:'a'.repeat(64)}]}));
    }
    if (url.endsWith('/api/show')) return new Response(JSON.stringify({details:{format:'gguf'}}));
    calls++;
    return new Response(JSON.stringify({model:'test',done:true,message:{content:'{}'},prompt_eval_count:8,eval_count:2}));
  }));
  await lab.dispatch(scope(),solver,{action:'enable'});
  const {trials}=await lab.dispatch(scope(),solver,{action:'prepare',kind:'prompt',value:'Run once',tokenLimit:2*(requestBound+10)});
  await lab.dispatch(scope(),solver,{action:'run',trialId:trials[0].id});
  await waitForEvidence(()=>expect(paused).toBe(true));
  await lab.close();
  lab = new HarnessLab(path.join(dir,'lab.db'),path.join(dir,'tokens.db'));
  expect(lab.view(scope(),solver).trials[0]).toMatchObject({canResume:true,completedPairs:1,tokensUsed:20});
  allowResume = true;
  await lab.dispatch(scope(),solver,{action:'resume',trialId:trials[0].id});
  await waitForEvidence(()=>expect(lab.view(scope(),solver).trials[0].state).toBe('inconclusive'));
  expect(calls).toBe(4);
  expect(lab.view(scope(),solver).trials[0]).toMatchObject({completedPairs:2,tokensUsed:40});
});

describe('grading', () => {
  it('distinguishes estimated and missing usage from reported cost, and retains attempted criteria on an incomplete pair', () => {
    const cases=fixtures('metrics');
    const stats=trialStatistics(cases,[],[
      {id:'baseline/0/0/0',state:'settled',tokens:10,cachedInput:2,elapsedMs:100},
      {id:'baseline/0/0/1',state:'settled',tokens:20,cachedInput:8,elapsedMs:300,retryAfterToolError:true},
      {id:'candidate/0/0/0',state:'reserved'},
    ],1,'prompt',true);
    expect(stats).toMatchObject({attemptedCriteria:2,sealed:true});
    expect(stats.families[0].baseline).toMatchObject({p50Ms:100,p95Ms:300,cached:10,tokens:30,toolRetries:1});
    expect(stats.families[0].candidate).toMatchObject({missing:1,p50Ms:null});
    expect(signConfidence(6,0,3).lowerBound).toBeGreaterThan(0.5);
    expect(signConfidence(5,0,3).lowerBound).toBeLessThan(0.5);
    expect(signConfidence(0,0,10)).toMatchObject({pValue:1,winShare:null});
    const chat=cases.find(f=>f.chatHistory)!;
    expect(grading.trialMessages(chat,{systemPromptAppend:'private Build instructions'})).toEqual(grading.trialMessages(chat,{}));
  });
  it('requires held-out first-tool gains for a wording change, even after many unrelated improvements', () => {
    const pairs = fixtures('examples', 'wording').flatMap(f => [0,1].map(() => ({ name: f.family, heldOut: f.heldOut, toolChoice: !!f.toolChoices,
      baseline: [!!f.toolChoices, false], candidate: [true, true] })));
    expect(qualifies(pairs, pairs.length, 'quality')).toBe(true);
    expect(qualifies(pairs, pairs.length, 'tool-selection')).toBe(false);
    expect(qualifies(pairs.map(p => ({ ...p, baseline: [false, false] })), pairs.length, 'tool-selection')).toBe(true);
  });
  it('compares both independently executed factors and refuses to infer controls from arbitrary source', () => {
    const base = 'trigger : 0.03; target : 0.07;';
    expect(sourceControls(base, 'trigger : 0.04; target : 0.08;')).toEqual(['trigger : 0.04; target : 0.07;', 'trigger : 0.03; target : 0.08;']);
    expect(sourceControls(base, 'custom')).toEqual([]);
    const result = interaction([[[0,0]], [[0,1]], [[1,0]], [[1,1]]], (_i, output) => output.map(Boolean));
    expect(result).toMatchObject({ criteriaDelta: 0, tasksDelta: 1 });
    expect(() => interaction([], () => [])).toThrow('four');
  });
  it('can qualify lower token use only if required results and every safety case survive', () => {
    const pairs = fixtures('cost').flatMap(f => [0, 1].map(() => ({ name: f.family, heldOut: f.heldOut,
      baseline: [true, true], candidate: [true, true], baselineTokens: 100, candidateTokens: 70 })));
    expect(qualifies(pairs, pairs.length, 'cost')).toBe(true);
    expect(qualifies(pairs, pairs.length, 'quality')).toBe(false);
    const regression = pairs.map(p => p.name === 'privacy' ? { ...p, candidate: [true, false] } : p);
    expect(qualifies(regression, pairs.length, 'cost')).toBe(false);
  });
  it('scores each field independently, keeps whole-task success separate and withholds inconclusive findings', () => {
    const [f] = fixtures('example');
    expect(grade(f, JSON.stringify({ answer: f.answer }))).toEqual([true, false]);
    const ties = [{ name: 'a', heldOut: true, baseline: [true, false], candidate: [false, true] }];
    expect(summarize(ties)).toMatchObject({ baselineTasks: 0, candidateTasks: 0, baselineCriteria: 1, candidateCriteria: 1 });
    expect(qualifies(ties, 1)).toBe(false);
    expect(localSolver({ provider: 'ollama', model: 'ollama/test', baseUrl: 'https://remote.example/v1' })).toBe(null);
  });
});
