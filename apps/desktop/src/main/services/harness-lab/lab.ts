import { taskPluginDigest } from '../../opencode/task-harness-config';
import nativeGateSource from './native-task-gates.ts?raw';
import harnessConfigSource from '../../opencode/task-harness-config.ts?raw';
import { sourceManifest, visibleSourceCaseCount } from './source-manifest';
import sourceManifestCode from './source-manifest.ts?raw';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app } from 'electron';
import type { HarnessCandidateKind, HarnessLabCommand, HarnessLabTrial, HarnessLabView, SelectedModel } from '@accomplish/shared';
import { BuildTokenBudgetLedger } from '../build-mode/token-budget-ledger';
import { getWorkspaceVersions, harnessModelKey, workspaceBundleDigest, type WorkspaceHarnessBundle, type HarnessWorkspaceScope } from './workspace-versions';
import { fixtures, grade, qualifies, summarize, suggestedPrompt, suiteVersion, trialMessages, defaultTokenLimit, isRequiredFamily, type Pair, type Fixture } from './evaluation';
import { baselineSource, discoverSandbox, runIsolatedSource, sourceModule, sourceRunnerIssue, stopTrialSandbox, suggestedSource } from './local-runner';
import { callSolver, resolveLabSolver, revision, type LabSolver as Solver } from './solver';
import { listPastPlaybooks } from './playbook-export';
import { capabilityProfile } from './playbook-route';
import { measureSkillSelection } from '../skill-relevance';
import { modelEffect } from './model-comparison';
import { measureSpecialistRouting } from '../subagents/subagent-assignment';
import { compareBuildRuns, recordedBuilds } from './recorded-builds';
import evaluationSource from './evaluation.ts?raw';
import layoutSource from '../../opencode/evidence-placement.ts?raw';
import { executeWorkspaceFixture, gradeWorkspace, type WorkspaceProof } from './trial-workspace';
import { delegationCriteria, delegationVariant, executeDelegation, gradeDelegation, missedAssignments, TaskAllowanceReached, type DelegationProof } from './delegation-trial';
import delegationSource from './delegation-trial.ts?raw';
import workspaceGraderSource from './trial-workspace.ts?raw';
import { propose, promptForFindings, reportCriteria, type PriorTrial } from './proposals';
import { runHarnessProductGates } from './product-gates';
import productGateSource from './product-gates.ts?raw';
import isolatedRunnerSource from './local-runner.ts?raw';
import { interaction, sourceControls } from './source-ablation';
import { TrialAudit } from './audit';
import { discoverHypotheses, type Hypothesis } from './discovery';
import { ExperimentSeriesStore, seriesGrantDigest, type SeriesRecord } from './experiment-series';
import { trialStatistics, type TrialArmReceipt, type TrialCall } from './statistics';
import type { CompactionCase } from './local-runner';

interface RawObservation { name: string; heldOut: boolean; baseline: string; candidate: string; baselineTokens?: number; candidateTokens?: number; workspaces?: Partial<Record<'baseline' | 'candidate', WorkspaceProof>>; delegation?:Partial<Record<'baseline'|'candidate',DelegationProof>> }
interface TrialRecord {
  view: HarnessLabTrial;
  scope: HarnessWorkspaceScope;
  parent: string | null;
  solverIdentity?: string;
  baseline: WorkspaceHarnessBundle;
  candidate: WorkspaceHarnessBundle;
  suite: string;
  appVersion: string;
  baseSourceDigest: string;
  modelDigest?: string;
  graderDigest: string;
  caseDigest: string;
  raw: RawObservation[];
  pairs: Pair[];
  calls?: TrialCall[];
  armReceipts?: TrialArmReceipt[];
  controlOutputs?: number[][][];
  manifest?: { seed: string; source?: CompactionCase[]; solver?: Fixture[] };
  reviewDigest?: string;
}
class TrialFailure extends Error {
  constructor(readonly outcome: HarnessLabTrial['outcome'], message: string) { super(message); }
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const thirtyDays = 30 * 24 * 60 * 60_000;
function solverIdentity(solver: Solver | null) {
  return solver ? JSON.stringify([solver.provider, solver.origin, solver.name, solver.bound, solver.immutable]) : '';
}
function reviewedPlan(rec: TrialRecord) {
  const v = rec.view;
  return hash(JSON.stringify([rec.scope, rec.parent, rec.baseline, rec.candidate, rec.solverIdentity, rec.appVersion, rec.suite, rec.graderDigest,
    rec.caseDigest, v.id, v.kind, v.baselineValue, v.value, v.digest, v.model, v.solverEndpoint, v.tokenLimit, v.generation, v.plannedPairs, v.repeatOf, v.series,
    v.resourcePlan, v.rawEvidenceExpiresAt, v.proposalMs, v.proposal, v.playbookRoute, ...(v.comparedModelTrial ? [v.comparedModelTrial] : [])]));
}
function evidenceHash(r: TrialRecord): string {
  return hash(JSON.stringify([r.view.id, r.scope, r.suite, r.appVersion, r.baseSourceDigest, r.graderDigest, r.caseDigest, r.solverIdentity, r.modelDigest, r.parent,
    r.view.generation, r.view.basisTrialId, r.view.kind, r.view.tokenLimit, r.view.playbookDigest,
    r.reviewDigest, reviewedPlan(r), r.view.digest, r.baseline, r.candidate, r.raw, r.pairs, r.calls, r.controlOutputs, r.view.interaction, r.view.productGates, r.view.series, r.view.proposal,
    r.manifest, r.view.outcome, r.view.repeatOf, r.view.runDeadline, r.view.attemptedPairs, r.view.finishedPairs, r.view.invalidPairs, r.view.repeatComparison,
    ...(r.armReceipts ? [r.armReceipts] : []),
    ...(r.view.playbookRoute ? [r.view.playbookDigest,r.view.playbookRoute] : []),
    ...(r.view.comparedModelTrial ? [r.view.comparedModelTrial,r.view.modelComparison] : [])]));
}
function qualifyTrial(rec: TrialRecord) {
  const gates = rec.view.productGates;
  return intactManifest(rec) && rec.view.invalidPairs === 0 && rec.view.plannedPairs === rec.view.finishedPairs &&
    !!gates && gates.digest === rec.view.digest && gates.checks.length > 0 && gates.checks.every(g => g.passed) &&
    qualifies(rec.pairs, rec.view.plannedPairs, rec.view.kind === 'layout' ? 'layout' : rec.view.kind === 'wording' ? 'tool-selection' : rec.view.kind === 'settings' ? 'cost' : 'quality');
}
const caseDigest = (id: string, kind: HarnessCandidateKind) => hash(JSON.stringify(kind === 'source' ? sourceManifest(id) : fixtures(id, kind)));
function intactManifest(rec: TrialRecord) {
  const m = rec.manifest;
  return !!m && rec.caseDigest === caseDigest(m.seed, rec.view.kind) &&
    rec.caseDigest === hash(JSON.stringify(rec.view.kind === 'source' ? m.source : m.solver));
}
const graderDigest = hash(evaluationSource + layoutSource + workspaceGraderSource + delegationSource + productGateSource + taskPluginDigest + nativeGateSource + harnessConfigSource + isolatedRunnerSource + sourceManifestCode + sourceScores.toString() + interaction.toString());

function scopeKey(scope: HarnessWorkspaceScope) {
  return hash(JSON.stringify([scope.agentId, process.platform === 'win32' ? scope.workspace.toLowerCase() : scope.workspace]));
}

function sourceScores({ limit, remaining }: CompactionCase, prediction: number[]) {
  // Compare to an explicitly stated experiment objective: retain 4%/8% headroom,
  // capped at 4k/10k. This is a policy comparison, never a model-quality claim.
  return [prediction[0] === Number(remaining < Math.min(4000, Math.floor(limit * 0.04))),
    prediction[1] === Number(remaining >= Math.min(10000, Math.floor(limit * 0.08)))];
}

export class HarnessLab {
  private readonly onAnswerShown = new Map<string,{answer:NonNullable<HarnessLabTrial['liveAnswer']>; trial:string; shown:()=>void}>();
  private readonly db: DatabaseSync;
  private readonly budget: BuildTokenBudgetLedger;
  private readonly audit: TrialAudit;
  private readonly active = new Map<string, { id: string; abort: AbortController; done?: Promise<void> }>();
  private readonly seriesRuns = new Map<string,{ id:string; abort:AbortController }>();
  private readonly deploymentIntents = new Map<string,number>();
  private readonly seriesStore: ExperimentSeriesStore;
  private readonly jobs = new Set<Promise<void>>();
  private closing?: Promise<void>;
  private nextPurge = 0;
  private readonly maintenance: ReturnType<typeof setInterval>;

  constructor(filename: string, ledgerPath: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS consent(scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS trials(id TEXT PRIMARY KEY, scope TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL, sandbox TEXT);
      CREATE TABLE IF NOT EXISTS lab_baselines(scope TEXT NOT NULL, model TEXT NOT NULL, trial TEXT NOT NULL, PRIMARY KEY(scope,model));`);
    this.budget = new BuildTokenBudgetLedger(ledgerPath);
    this.audit = new TrialAudit(this.db);
    this.seriesStore = new ExperimentSeriesStore(this.db);
    if (!this.db.prepare('PRAGMA table_info(consent)').all().some(column => column.name === 'expires'))
      this.db.exec('ALTER TABLE consent ADD COLUMN expires INTEGER NOT NULL DEFAULT 0');
    this.expireEvidence();
    this.maintenance = setInterval(() => { try { this.expireEvidence(); } catch { /* Retry on the next maintenance pass. */ } }, 60_000);
    this.maintenance.unref();
    for (const row of this.db.prepare("SELECT payload FROM trials WHERE state='running'").all()) {
      const rec = JSON.parse(String(row.payload)) as TrialRecord;
      rec.view.state = 'interrupted';
      rec.view.outcome = 'infrastructure-failure';
      rec.view.detail = 'The app closed during this experiment. Finished pairs were saved. Unconfirmed requests stay reserved.';
      rec.view.finishedAt = new Date().toISOString();
      rec.view.evidenceDigest = evidenceHash(rec);
      this.save(rec);
    }
    for (const row of this.db.prepare('SELECT id,sandbox FROM trials WHERE sandbox IS NOT NULL').all()) {
      this.track(stopTrialSandbox(String(row.sandbox)).then(removed => {
        if (removed) this.db.prepare('UPDATE trials SET sandbox=NULL WHERE id=? AND sandbox=?').run(row.id, row.sandbox);
      }).catch(() => undefined));
    }
  }

  private track(job: Promise<void>) {
    this.jobs.add(job);
    void job.then(() => this.jobs.delete(job), () => this.jobs.delete(job));
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    clearInterval(this.maintenance);
    for (const series of this.seriesRuns.values()) series.abort.abort();
    for (const run of this.active.values()) run.abort.abort();
    this.closing = (async () => {
      while (this.jobs.size) await Promise.allSettled([...this.jobs]);
      this.db.close();
      this.budget.close();
    })();
    return this.closing;
  }

  private enabled(key: string) {
    return this.consentExpiry(key) > Date.now();
  }
  private resumable(rec: TrialRecord) {
    const v = rec.view;
    if (v.state !== 'interrupted' || v.kind === 'source' || !v.runDeadline || v.runDeadline <= Date.now() ||
      v.evidenceDigest !== evidenceHash(rec) || !intactManifest(rec) || !rec.calls || !this.enabled(scopeKey(rec.scope))) return false;
    const ledger = this.budget.snapshot(v.id);
    return ledger.reserved === 0 && ledger.used === v.baselineTokens + v.candidateTokens && rec.calls.every(c => {
      const [,index,repeat] = c.id.split('/');
      return c.state === 'settled' && Number(index)*2 + Number(repeat) < rec.pairs.length;
    });
  }
  private consentExpiry(key: string) {
    return Number(this.db.prepare('SELECT expires FROM consent WHERE scope=? AND enabled=1').get(key)?.expires ?? 0);
  }
  private expireEvidence() {
    const now = Date.now();
    if (now < this.nextPurge) return;
    this.nextPurge = now + 60_000;
    const expired = this.db.prepare("SELECT payload FROM trials WHERE state<>'running' AND json_extract(payload,'$.view.rawEvidenceExpiresAt')<=? AND json_extract(payload,'$.view.evidenceExpired') IS NULL").all(new Date(now).toISOString());
    for (const { payload } of expired) {
      const rec = JSON.parse(String(payload)) as TrialRecord;
      this.transition(rec.scope, 'raw evidence expired', false, rec);
      this.db.prepare('DELETE FROM lab_baselines WHERE trial=?').run(rec.view.id);
      if (rec.view.state === 'prepared') { this.db.prepare('DELETE FROM trials WHERE id=?').run(rec.view.id); continue; }
      rec.raw = [];
      rec.calls = [];
      delete rec.armReceipts;
      delete rec.view.liveAnswer;
      rec.controlOutputs = undefined;
      rec.manifest = undefined;
      rec.baseline = {};
      rec.candidate = {};
      Object.assign(rec.view, { evidenceExpired: true, sentInstructions: undefined, value: '', baselineValue: '', observations: [], proposal: undefined });
      this.save(rec);
    }
    if (expired.length) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  private save(rec: TrialRecord) {
    const previous = this.db.prepare('SELECT state FROM trials WHERE id=?').get(rec.view.id);
    const changed = previous?.state !== rec.view.state;
    if (changed) this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO trials(id,scope,state,payload) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload')
        .run(rec.view.id, scopeKey(rec.scope), rec.view.state, JSON.stringify(rec));
      if (changed) {
        if (rec.view.state==='prepared' && rec.view.proposal?.origin && rec.view.series)
          this.db.prepare('INSERT OR IGNORE INTO experiment_series_trials(series,trial) VALUES(?,?)').run(rec.view.series.root,rec.view.id);
        this.transition(rec.scope, rec.view.state, !rec.view.proposal?.origin && (rec.view.state === 'prepared' || rec.view.state === 'running'), rec);
        this.db.exec('COMMIT');
      }
    } catch (e) { if (changed) this.db.exec('ROLLBACK'); throw e; }
  }
  private transition(scope: HarnessWorkspaceScope, action: string, user: boolean, rec?: TrialRecord, parent = getWorkspaceVersions().current(scope).digest) {
    this.audit.append(scopeKey(scope), { action, actor: user ? 'workspace user' : 'trial controller', parentRevision: rec ? rec.parent : parent,
      policyDigest: graderDigest, evidenceDigest: rec?.view.evidenceDigest ?? null, candidateDigest: rec?.view.digest ?? null, trialId: rec?.view.id ?? null });
  }
  private load(scope: HarnessWorkspaceScope, id: string): TrialRecord {
    const row = this.db.prepare('SELECT payload FROM trials WHERE scope=? AND id=?').get(scopeKey(scope), id);
    if (!row) throw new Error('Experiment not found in this workspace.');
    return JSON.parse(String(row.payload)) as TrialRecord;
  }
  private labBaseline(scope: HarnessWorkspaceScope): string | undefined {
    const row = this.db.prepare('SELECT trial FROM lab_baselines WHERE scope=? AND model=?').get(scopeKey(scope), scope.model);
    return row ? String(row.trial) : undefined;
  }
  private priorTrials(scope: HarnessWorkspaceScope): PriorTrial[] {
    const rows = this.db.prepare("SELECT payload FROM trials WHERE scope=? AND state NOT IN ('prepared','running') AND json_extract(payload,'$.scope.model')=? ORDER BY rowid DESC LIMIT 4")
      .all(scopeKey(scope), scope.model);
    return rows.flatMap(({ payload }) => {
      const rec = JSON.parse(String(payload)) as TrialRecord;
      if (rec.view.kind === 'delegation' || rec.view.evidenceExpired || !rec.view.evidenceDigest || rec.view.evidenceDigest !== evidenceHash(rec)
        || rec.suite !== suiteVersion || rec.graderDigest !== graderDigest || !intactManifest(rec)) return [];
      return [{ id: rec.view.id, kind: rec.view.kind, state: rec.view.state, pairs: rec.pairs, workspaces: rec.raw.map(r => r.workspaces?.baseline) }];
    });
  }
  private series(scope: HarnessWorkspaceScope, basis: TrialRecord | undefined, id: string, limit: number) {
    if (!basis) return { root: id, generation: 1, maxGenerations: 3, maxTokens: Math.min(5_000_000, limit * 3), noGainLimit: 2 };
    const series = basis.view.series;
    if (!series) throw new Error('Reset this lab baseline before starting a new series.');
    const rows = this.db.prepare("SELECT id,state FROM trials WHERE scope=? AND json_extract(payload,'$.view.series.root')=? AND state<>'prepared' ORDER BY rowid DESC").all(scopeKey(scope), series.root);
    if (rows.length >= series.maxGenerations) throw new Error('The approved series reached its experiment limit. Reset the lab baseline to begin a different series.');
    if (rows.slice(0, series.noGainLimit).length === series.noGainLimit && rows.slice(0, series.noGainLimit).every(row => row.state !== 'qualified'))
      throw new Error('The series stopped after consecutive experiments without a qualifying gain.');
    const spent = rows.reduce((sum, row) => {
      const { used, reserved } = this.budget.snapshot(String(row.id));
      return sum + used + reserved;
    }, 0);
    if (spent + limit > series.maxTokens) throw new Error('This approval would exceed the predeclared series token ceiling.');
    return { ...series, generation: rows.length + 1 };
  }
  private hypotheses(scope: HarnessWorkspaceScope, history = this.priorTrials(scope)) {
    const basis = this.labBaseline(scope);
    const bundle = basis ? this.load(scope,basis).candidate : getWorkspaceVersions().activeBundle(scope);
    const store = recordedBuilds();
    const rows = store?.enabled(scope.workspace,scope.agentId) ? store.list(scope.workspace,scope.agentId) : [];
    return discoverHypotheses(bundle, history, rows, scope.model);
  }
  private seriesCosts(series: SeriesRecord) {
    // The ledger is authoritative even when the process exited between a trial write and a series update.
    const members=this.db.prepare('SELECT trial FROM experiment_series_trials WHERE series=?').all(series.id);
    const ids=new Set([...series.steps.map(s=>s.trialId),...members.map(r=>String(r.trial))]);
    const totals = [...ids].reduce((sum, trialId) => {
      const {used,reserved} = this.budget.snapshot(trialId);
      return { spent:sum.spent + used, reserved:sum.reserved + reserved };
    }, {spent:0,reserved:0});
    return Object.assign(series,totals);
  }

  private seriesDecision(scope: HarnessWorkspaceScope, series: SeriesRecord, action: string, user: boolean) {
    const key = scopeKey(scope);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.seriesStore.save(key, scope.model, series);
      this.audit.append(key, {
        action, actor: user ? 'workspace user' : 'trial controller', trialId: series.id,
        parentRevision: getWorkspaceVersions().current(scope).digest, policyDigest: series.policy,
        candidateDigest: series.grantDigest, evidenceDigest: hash(JSON.stringify([series.state, series.steps, series.spent, series.reserved])),
      });
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private present(rec: TrialRecord, scope: HarnessWorkspaceScope) {
    const v = rec.view;
    v.evaluatorStatus = rec.graderDigest!==graderDigest || rec.suite!==suiteVersion ? 'grader changed' :
      rec.appVersion!==app.getVersion() ? 'previous release' : 'current';
    const current = this.onAnswerShown.get(scopeKey(scope));
    if (v.state === 'running' && current?.trial === v.id) v.liveAnswer = current.answer;
    if (v.evidenceExpired) { v.workspaceEligible = false; v.canRetestOnModel = false; return v; }
    v.canResume = rec.scope.model === scope.model && this.resumable(rec);
    if (rec.manifest?.solver) {
      const sealed = v.state === 'running' || rec.pairs.length !== v.plannedPairs;
      v.statistics = trialStatistics(rec.manifest.solver, rec.pairs, rec.calls ?? [], v.attemptedPairs ?? 0, v.kind, sealed, rec.armReceipts);
      if (sealed) {
        const displayed = summarize(rec.pairs.filter(p => !p.heldOut));
        Object.assign(v, displayed, { completedPairs: rec.pairs.length });
        v.observations = v.observations.filter(o => o.name !== 'Held-out task');
      }
    }
    v.canRetestOnModel = v.evaluatorStatus === 'current' && v.kind !== 'source' && v.kind !== 'delegation' && rec.scope.model !== scope.model && scope.model !== 'no-model'
      && !!v.evidenceDigest && rec.appVersion === app.getVersion() && rec.suite === suiteVersion && !!rec.pairs.length;
    if (v.kind === 'wording') {
      const choices = rec.pairs.filter(p => p.name.startsWith('tool selection / ') && (!v.statistics?.sealed || !p.heldOut));
      const definitions = rec.manifest?.solver?.find(fixture => fixture.toolChoices)?.toolChoices ?? [];
      const bytes = (bundle: WorkspaceHarnessBundle) => definitions.reduce((sum, tool) =>
        sum + Buffer.byteLength(tool[bundle.toolWording ?? 'standard']), 0);
      v.toolChoices = { scored: choices.length, baselineCorrect: choices.filter(p => p.baseline[0]).length,
        candidateCorrect: choices.filter(p => p.candidate[0]).length, baselineDescriptionBytes: bytes(rec.baseline),
        candidateDescriptionBytes: bytes(rec.candidate) };
    }
    if (v.kind !== 'source') {
      const ledger = this.budget.snapshot(v.id);
      v.tokensReserved = ledger.reserved;
      v.tokensUsed = ledger.used;
    }
    const pointer = getWorkspaceVersions().current(scope);
    v.workspaceEligible = v.state === 'qualified' && v.kind !== 'source' && v.generation === pointer.generation &&
      rec.parent === pointer.digest && rec.scope.model === scope.model && rec.appVersion === app.getVersion() &&
      rec.suite === suiteVersion && rec.graderDigest === graderDigest;
    return v;
  }

  view(scope: HarnessWorkspaceScope, solver: Solver | null): HarnessLabView {
    this.expireEvidence();
    const key = scopeKey(scope);
    const enabled = this.enabled(key);
    const trials = enabled ? this.db.prepare('SELECT payload FROM trials WHERE scope=? ORDER BY rowid DESC LIMIT 12').all(key)
      .map(row => this.present(JSON.parse(String(row.payload)), scope)) : [];
    const history=enabled && trials.length ? this.priorTrials(scope) : [];
    const findings = history.length ? propose('prompt', history, sourceModule) : undefined;
    const diagnosis = findings?.recurringFailures?.length ? findings.rationale : undefined;
    const recommendation = findings ? promptForFindings(suggestedPrompt, findings) : suggestedPrompt;
    const pointer = getWorkspaceVersions().current(scope);
    const sourceIssue = sourceRunnerIssue();
    const series = enabled ? this.seriesStore.latest(key,scope.model) : undefined;
    const grant = enabled ? this.seriesStore.deployment(key,scope.model) : undefined;
    const discovery = enabled ? this.hypotheses(scope,history).map(({title,origin,references,kind,value})=>({title,origin,references,kind,value})) : undefined;
    return { enabled, consentExpiresAt: enabled ? new Date(this.consentExpiry(key)).toISOString() : undefined, sourceAvailable: !sourceIssue, sourceIssue, liveIssue: solver ? undefined : 'Select local Ollama weights or a supported MiniMax connection for live trials.',
      delegationIssue: solver?.immutable ? undefined : 'Select installed local Ollama weights for a controlled delegation trial.',
      model: solver ? solver.name + ' · ' + solver.origin : 'No supported solver', baseSource: baselineSource, suggestedSource, sourceModule,
      suggestedPrompt: recommendation, defaultTokenLimit: Math.max(defaultTokenLimit, (solver?.bound ?? 0) * 2 + defaultTokenLimit),
      minimumTokenLimit: (solver?.bound ?? 0) * 2, trials, activeDigest: pointer.digest, generation: pointer.generation, canRollback: pointer.canRollback,
      rollout: pointer.rollout, labBaselineId: this.labBaseline(scope), diagnosis, discovery,
      automation: series && this.seriesStore.present(this.seriesCosts(series)),
      deploymentGranted: !!grant && grant.appVersion===app.getVersion() && grant.policy===graderDigest &&
        grant.expires>Date.now() && grant.generation===pointer.generation && grant.digest===pointer.digest };
  }

  private prepare(scope: HarnessWorkspaceScope, solver: Solver | null, kind: HarnessCandidateKind, value: string, limit: number, playbookDigest?: string, repeat?: TrialRecord, playbookFamily?:string, otherModel?:TrialRecord, automatic?: {series:SeriesRecord; hypothesis:Hypothesis}) {
    if (!['prompt', 'settings', 'source', 'wording', 'layout','delegation'].includes(kind) || typeof value !== 'string' || value.length > 32_000 || !value.trim() || value.includes('\0')) throw new Error('Enter a bounded candidate change.');
    if (kind === 'delegation' && (value !== delegationVariant || !solver?.immutable || otherModel || playbookDigest)) throw new Error('Controlled delegation trials require locally installed, pinned Ollama weights and the scoped-child policy.');
    const pointer = getWorkspaceVersions().current(scope);
    const basisId = kind === 'source' || kind === 'delegation' ? undefined : this.labBaseline(scope);
    const basis = basisId ? this.load(scope, basisId) : undefined;
    if (basis && (basis.appVersion !== app.getVersion() || basis.suite !== suiteVersion || basis.graderDigest !== graderDigest ||
        basis.scope.model !== scope.model || basis.view.state !== 'qualified' || !qualifyTrial(basis) || basis.view.evidenceDigest !== evidenceHash(basis))) {
      throw new Error('Reset the lab baseline before experimenting on this release.');
    }
    const baseline = kind === 'delegation' ? {} : basis?.candidate ?? getWorkspaceVersions().activeBundle(scope);
    const candidate = { ...baseline };
    if (kind === 'source') {
      if (sourceRunnerIssue()) throw new Error(sourceRunnerIssue());
      if (value === baselineSource || limit !== 0) throw new Error('Change the source module and use the offline allowance of zero tokens.');
    } else {
      if (!solver) throw new Error('Select a supported solver before preparing this trial.');
      if (!Number.isSafeInteger(limit) || limit < solver.bound * 2 || limit > 5_000_000)
        throw new Error('Choose a maximum allowance between ' + (solver.bound * 2) + ' and 5,000,000 tokens.');
      if (kind === 'delegation') {
        const minimum = fixtures('', kind).length * 2 * 2 * solver.bound;
        if (limit < minimum) throw new Error('Choose at least ' + minimum + ' tokens to give each task and arm its own allowance.');
      } else if (kind === 'layout') {
        if (value !== 'recent' && value !== 'adjacent') throw new Error('Choose a supported tool result layout.');
        candidate.evidenceLayout = value;
      } else if (kind === 'wording') {
        if (value !== 'examples' && value !== 'standard') throw new Error('Choose a supported wording version.');
        candidate.toolWording = value;
      } else if (kind === 'prompt') candidate.systemPromptAppend = value;
      else candidate.toolOutputMaxLines = Number(value);
      if (kind !== 'delegation' && workspaceBundleDigest(candidate) === workspaceBundleDigest(baseline)) throw new Error('The candidate is identical to the current workspace version.');
    }
    const id = randomUUID();
    const seed = (repeat ?? otherModel)?.manifest?.seed ?? (kind === 'source' ? randomUUID() : id);
    if (otherModel && (!intactManifest(otherModel) || otherModel.scope.model === scope.model || otherModel.appVersion !== app.getVersion()
        || otherModel.suite !== suiteVersion || otherModel.graderDigest !== graderDigest || otherModel.view.evidenceDigest !== evidenceHash(otherModel)
        || workspaceBundleDigest(otherModel.baseline) !== workspaceBundleDigest(baseline) || workspaceBundleDigest(otherModel.candidate) !== workspaceBundleDigest(candidate))) {
      throw new Error('The task manifest, grader, or baseline/candidate configuration differs on this model.');
    }
    if (repeat && (repeat.appVersion !== app.getVersion() || repeat.suite !== suiteVersion || repeat.graderDigest !== graderDigest ||
      !intactManifest(repeat) || repeat.scope.model !== scope.model || repeat.solverIdentity !== solverIdentity(solver) ||
      repeat.view.generation !== pointer.generation || repeat.view.basisTrialId !== basisId || repeat.view.evidenceDigest !== evidenceHash(repeat)))
      throw new Error('The previous trial, workspace baseline or model configuration changed.');
    const proposalStart = performance.now();
    const proposal = propose(kind, this.priorTrials(scope), sourceModule);
    if (automatic) {
      const {title,alternative,origin,references} = automatic.hypothesis;
      Object.assign(proposal,{rationale:title, alternative, origin, references});
    }
    const proposalMs = Math.round(performance.now()-proposalStart);
    const rec: TrialRecord = {
      scope, parent: basis?.view.digest ?? pointer.digest, baseline, candidate, suite: suiteVersion, appVersion: app.getVersion(),
      solverIdentity: solverIdentity(solver),
      caseDigest: caseDigest(seed, kind), graderDigest,
      manifest: kind === 'source' ? { seed, source: sourceManifest(seed) } : { seed, solver: fixtures(seed, kind) },
      baseSourceDigest: hash(baselineSource), raw: [], pairs: [], calls: [], armReceipts: [],
      view: { id, kind, value, playbookDigest, proposal, repeatOf: repeat?.view.id, attemptedPairs: 0, finishedPairs: 0, invalidPairs: 0,
        playbookRoute: repeat?.view.playbookRoute ?? (playbookFamily && solver ? {family:playbookFamily,capability:capabilityProfile(scope.agentId,solver.provider)} : undefined),
        comparedModelTrial:otherModel?.view.id,
        series: automatic ? {root:automatic.series.id, generation:automatic.series.steps.length+1, maxGenerations:automatic.series.maxGenerations,
          noGainLimit:automatic.series.noGainLimit, maxTokens:automatic.series.maxTokens} : kind === 'source' || kind === 'delegation' ? undefined : this.series(scope, basis, id, limit),
        baselineValue: kind === 'delegation' ? 'solo' : kind === 'layout' ? baseline.evidenceLayout ?? 'adjacent' : kind === 'wording' ? baseline.toolWording ?? 'standard' : kind === 'source' ? baselineSource : kind === 'settings' ? String(baseline.toolOutputMaxLines ?? 160) : baseline.systemPromptAppend || '',
        hypothesis: proposal.rationale,
        basisTrialId: basisId, baselineTokens: 0, candidateTokens: 0, baselineMs: 0, candidateMs: 0,
        solverEndpoint: kind === 'source' ? undefined : solver?.origin, model: kind === 'source' ? 'Offline deterministic policy' : solver!.name,
        digest: kind === 'source' ? hash(value) : workspaceBundleDigest(candidate),
        createdAt: new Date().toISOString(), state: 'prepared', detail: 'Ready for your approval.',
        tokenLimit: limit, tokensUsed: 0, tokensReserved: 0, ...summarize([]), generation: pointer.generation,
        plannedPairs: kind === 'source' ? sourceManifest(seed).length : fixtures(seed, kind).length * 2, observations: [] },
    };
    rec.view.proposalMs = proposalMs;
    rec.view.rawEvidenceExpiresAt = new Date(Date.now() + thirtyDays).toISOString();
    const jobs = rec.manifest?.solver ?? [];
    rec.view.resourcePlan = { maxMinutes: 20, armLimit: Math.floor(limit / 2),
      maxCalls: jobs.reduce((n,f) => n + (f.delegation ? ({simple:5,separable:6,interrupted:9}[f.delegation])*2 : (f.workspace ? 7 : 1)*4), 0),
      estimatedTokens: jobs.reduce((n,f) => n + [baseline,candidate].reduce((sum,bundle) => {
        const bytes = Buffer.byteLength(JSON.stringify(trialMessages(f,bundle)));
        return sum + (Math.ceil(bytes/4) + 96) * 2 * (f.workspace ? 5 : 1);
      },0), 0) };
    if (kind !== 'source') {
      rec.view.sentInstructions = { baseline: baseline.systemPromptAppend ?? '', candidate: candidate.systemPromptAppend ?? '' };
      this.budget.initialize(id, limit);
    }
    rec.reviewDigest = reviewedPlan(rec);
    this.save(rec);
    if (!automatic) this.db.prepare("DELETE FROM trials WHERE scope=? AND state='prepared' AND id<>? AND json_extract(payload,'$.view.proposal.origin') IS NULL").run(scopeKey(scope), id);
    return rec;
  }

  async dispatch(scope: HarnessWorkspaceScope, solver: Solver | null, command: HarnessLabCommand): Promise<HarnessLabView> {
    if (this.closing) throw new Error('The harness lab is shutting down.');
    const request = this.command(scope, solver, command);
    this.track(request.then(() => undefined));
    return request;
  }
  private async command(scope: HarnessWorkspaceScope, solver: Solver | null, command: HarnessLabCommand, automatic?:string): Promise<HarnessLabView> {
    const key = scopeKey(scope);
    if (command.action === 'enable' || (this.enabled(key) && (command.action === 'view' || command.action === 'prepare'))) await discoverSandbox();
    if (this.closing) throw new Error('The harness lab is shutting down.');
    if (command.action === 'view') return this.view(scope, solver);
    if (command.action === 'enable' || command.action === 'disable') {
      this.transition(scope, command.action, true);
      this.db.prepare('INSERT OR REPLACE INTO consent(scope,enabled,expires) VALUES(?,?,?)').run(key, command.action === 'enable' ? 1 : 0, command.action === 'enable' ? Date.now() + thirtyDays : 0);
      if (command.action === 'disable') {
        this.seriesStore.revoke(key);
        this.seriesRuns.get(key)?.abort.abort();
        getWorkspaceVersions().revokeConsent(scope);
        recordedBuilds()?.enable(scope.workspace,scope.agentId,false);
        this.active.get(key)?.abort.abort();
        this.db.prepare("DELETE FROM trials WHERE scope=? AND state='prepared'").run(key);
      }
      return this.view(scope, solver);
    }
    if (!this.enabled(key)) throw new Error('Enable the harness lab in this workspace first.');
    if (command.action === 'answerShown') {
      const current = this.onAnswerShown.get(key);
      if (current && current.trial === command.trialId && current.answer.publication === command.publication && this.active.get(key)?.id === current.trial) current.shown();
      return this.view(scope, solver);
    }
    const owner = this.seriesRuns.get(key);
    if (automatic && (owner?.id !== automatic || owner.abort.signal.aborted)) throw new Error('The automated series was stopped.');
    if (!automatic && owner && !['answerShown','cancelSeries','grantSeriesDeployment','rollback','exportAudit','listRecorded','compareRecorded','listPlaybooks','recordBuilds'].includes(command.action))
      throw new Error('Finish or cancel the current automated series first.');
    switch (command.action) {
      case 'grantSeriesDeployment': {
        if (typeof command.enabled !== 'boolean') throw new Error('Choose a workspace deployment preference.');
        const target = JSON.stringify([key, scope.model]);
        const intent = (this.deploymentIntents.get(target) ?? 0) + 1;
        this.deploymentIntents.set(target, intent);
        const consent = this.consentExpiry(key);
        if (!command.enabled) this.seriesStore.setDeployment(key, scope.model);
        else {
          if (!solver?.immutable) throw new Error('Standing deployment requires a pinned model.');
          const pointer = getWorkspaceVersions().current(scope);
          const pinned = await revision(solver, AbortSignal.timeout(5000));
          if (this.deploymentIntents.get(target) !== intent || this.consentExpiry(key) !== consent || consent <= Date.now() ||
            getWorkspaceVersions().current(scope).generation !== pointer.generation || !/^[a-f0-9]{64}$/i.test(pinned))
            throw new Error('The deployment preference, workspace version or consent changed.');
          this.seriesStore.setDeployment(key, scope.model, { generation: pointer.generation, digest: pointer.digest, revision: pinned, expires: consent,
            appVersion:app.getVersion(), policy:graderDigest });
        }
        this.transition(scope, command.enabled ? 'standing workspace deployment granted' : 'standing workspace deployment revoked', true);
        break;
      }
      case 'prepareSeries': {
        if (this.active.has(key) || !solver) throw new Error('Choose a supported solver and wait for the active experiment.');
        if (!Number.isSafeInteger(command.maxTokens) || command.maxTokens < solver.bound * 2 || command.maxTokens > 5_000_000 ||
          !Number.isInteger(command.maxGenerations) || command.maxGenerations < 1 || command.maxGenerations > 8 ||
          !Number.isInteger(command.noGainLimit) || command.noGainLimit < 1 || command.noGainLimit > command.maxGenerations)
          throw new Error('Choose a bounded token allowance, 1–8 generations and a no-gain limit within the generation limit.');
        const draft = this.seriesStore.create(key, scope.model, {
solver: solverIdentity(solver), appVersion: app.getVersion(), policy: graderDigest,
          consentUntil: this.consentExpiry(key), baseline: this.labBaseline(scope), startingGeneration: getWorkspaceVersions().current(scope).generation, maxGenerations: command.maxGenerations,
          maxTokens: command.maxTokens, noGainLimit: command.noGainLimit
});
        this.seriesDecision(scope, draft, 'experiment series prepared', true);
        break;
      }
      case 'cancelSeries': case 'runSeries': case 'resumeSeries': {
        const series = this.seriesStore.latest(key, scope.model);
        if (!series || command.seriesId !== series.id) throw new Error('This series belongs to a different configuration.');
        if (command.action === 'cancelSeries') {
          if (!['running', 'paused', 'prepared'].includes(series.state)) throw new Error('This series has already ended.');
          series.state = 'cancelled'; series.reason = 'Cancelled by the workspace user.';
          this.seriesDecision(scope, this.seriesCosts(series), 'experiment series cancelled', true);
          const worker = this.seriesRuns.get(key);
          if (worker?.id === series.id) worker.abort.abort();
          const child = this.active.get(key);
          if (child && child.id === series.inflight) child.abort.abort();
          break;
        }
        if (!solver || this.active.has(key) || this.seriesRuns.has(key) || series.state !== (command.action === 'runSeries' ? 'prepared' : 'paused') ||
          series.grantDigest !== seriesGrantDigest(series, key, scope.model) || series.solver !== solverIdentity(solver) || series.policy !== graderDigest || series.appVersion !== app.getVersion() ||
          (!series.steps.length && series.startingGeneration !== getWorkspaceVersions().current(scope).generation) ||
          series.consentUntil <= Date.now() || (!series.inflight && series.baseline !== this.labBaseline(scope)))
          throw new Error('The series or its consent, baseline, model or grader changed. Review a new series.');
        series.state = 'running'; series.reason = 'Running under the approved total allowance.';
        this.seriesDecision(scope, series, 'experiment series ' + (command.action === 'runSeries' ? 'approved' : 'resumed'), true);
        const abort = new AbortController();
        this.seriesRuns.set(key, { id: series.id, abort });
        this.track(this.advanceSeries(scope, solver, series, abort.signal));
        break;
      }
      case 'prepareModelComparison': {
        const source = this.load(scope,command.trialId);
        if (!solver || source.view.kind === 'source' || !source.pairs.length || !source.view.evidenceDigest) throw new Error('Select a different solver and a completed live trial.');
        this.prepare(scope,solver,source.view.kind,source.view.value,command.tokenLimit,source.view.playbookDigest,undefined,source.view.playbookRoute?.family,source);
        break;
      }
      case 'exportAudit': return { ...this.view(scope, solver), auditExport: this.audit.exportVerified(key) };
      case 'prepareRepeat': {
        const rec = this.load(scope, command.trialId);
        if (rec.view.state === 'running' || !rec.view.evidenceDigest || !rec.pairs.length) throw new Error('A finished experiment with observations is required.');
        this.prepare(scope, solver, rec.view.kind, rec.view.value, rec.view.tokenLimit, rec.view.playbookDigest, rec);
        break;
      }
      case 'recordBuilds':
      case 'listRecorded':
      case 'compareRecorded': {
        if (command.action === 'recordBuilds' && typeof command.enabled !== 'boolean') throw new Error('Invalid recording preference.');
        const store = recordedBuilds(command.action === 'recordBuilds' && command.enabled);
        if (command.action === 'recordBuilds') store?.enable(scope.workspace,scope.agentId,command.enabled,this.consentExpiry(key));
        const rows = store?.list(scope.workspace,scope.agentId) || [];
        const result = { ...this.view(scope,solver), recordingBuilds: store?.enabled(scope.workspace,scope.agentId) ?? false, recordedRuns: rows, specialistRouting:measureSpecialistRouting() };
        if (command.action !== 'compareRecorded') return result;
        const left = rows.find(row => row.id === command.left);
        const right = rows.find(row => row.id === command.right);
        if (!left || !right) throw new Error('Choose two runs from this workspace and agent.');
        return { ...result, runComparison: compareBuildRuns(left,right) };
      }
      case 'listPlaybooks': return { ...this.view(scope, solver), skillSelection:measureSkillSelection(), playbooks: await listPastPlaybooks(scope.workspace, scope.agentId) };
      case 'prepare': {
        const workflow = command.playbookDigest && (await listPastPlaybooks(scope.workspace, scope.agentId))
          .find(draft => draft.digest === command.playbookDigest && draft.instructions === command.value);
        if (command.playbookDigest && (command.kind !== 'prompt' || !workflow)) {
          throw new Error('Review the current workflow draft before preparing this experiment.');
        }
        this.prepare(scope, solver, command.kind, command.value, command.tokenLimit, command.playbookDigest, undefined,workflow ? workflow.family : undefined);
        break;
      }
      case 'resume':
      case 'run': {
        if (this.active.has(key)) throw new Error('An experiment is already running in this workspace.');
        const rec = this.load(scope, command.trialId);
        if (rec.view.proposal?.origin && rec.view.series?.root !== automatic) throw new Error('Use the controls for this automated series.');
        const pointer = getWorkspaceVersions().current(scope);
        if ((command.action === 'resume' ? !this.resumable(rec) : rec.view.state !== 'prepared') || rec.appVersion !== app.getVersion() || rec.suite !== suiteVersion ||
          rec.baseSourceDigest !== hash(baselineSource) || pointer.generation !== rec.view.generation || rec.graderDigest !== graderDigest ||
          !intactManifest(rec) || rec.reviewDigest !== reviewedPlan(rec) ||
          scope.model !== rec.scope.model || (rec.view.kind !== 'source' && (!solver || rec.solverIdentity !== solverIdentity(solver) ||
            (rec.view.kind !== 'delegation' && rec.view.basisTrialId !== this.labBaseline(scope))))) throw new Error('The approved experiment or model changed. Prepare it again.');
        rec.view.state = 'running';
        rec.view.runDeadline ??= Math.min(Date.now() + 20*60_000, this.consentExpiry(key));
        rec.view.attemptedPairs = rec.pairs.length;
        rec.view.finishedAt = undefined;
        rec.view.outcome = undefined;
        rec.view.evidenceDigest = undefined;
        rec.view.detail = 'Running the approved baseline and candidate.';
        this.save(rec);
        const abort = new AbortController();
        const worker: {id:string;abort:AbortController;done?:Promise<void>} = { id: rec.view.id, abort };
        this.active.set(key, worker);
        const ttl = Math.max(1, Math.min(rec.view.runDeadline, this.consentExpiry(key)) - Date.now());
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(ttl)]);
        worker.done = this.run(rec, solver, signal)
          .catch(error => {
            rec.view.state = this.closing ? 'interrupted' : 'inconclusive';
            rec.view.detail = error instanceof Error ? error.message : 'The experiment could not finish.';
            rec.view.outcome = this.closing ? 'infrastructure-failure' : error instanceof TrialFailure ? error.outcome : signal.aborted ? (abort.signal.aborted ? 'optional-skip' : 'timeout') : 'infrastructure-failure';
          }).finally(() => {
            if (rec.view.repeatOf) {
              const prior = this.load(scope, rec.view.repeatOf);
              const count = Math.min(prior.pairs.length, rec.pairs.length);
              const changed = (arm: 'baseline' | 'candidate') => rec.pairs.slice(0, count).filter((p, i) => JSON.stringify(p[arm]) !== JSON.stringify(prior.pairs[i][arm])).length;
              rec.view.repeatComparison = { pairs: count, baselineChanged: changed('baseline'), candidateChanged: changed('candidate') };
            }
            rec.view.finishedAt = new Date().toISOString();
            if (rec.view.comparedModelTrial) {
              const other = this.load(scope,rec.view.comparedModelTrial);
              const matched = other.view.evidenceDigest === evidenceHash(other) && other.caseDigest === rec.caseDigest
                && other.graderDigest === rec.graderDigest && other.view.tokenLimit === rec.view.tokenLimit
                && [other,rec].every(r => !!r.modelDigest && /^[a-f0-9]{64}$/i.test(r.modelDigest) && r.pairs.length === r.view.plannedPairs);
              rec.view.modelComparison = {
                matched,
                reason: matched ? 'Same independently graded cases and allowance, with an immutable revision for each model.'
                  : 'Observational: incomplete pairs, unpinned revisions, changed evidence, or unequal approved allowances.',
                models: [other,rec].map(r => modelEffect(r.view.model,r.modelDigest,r.pairs,r.view.baselineTokens,r.view.candidateTokens)),
              };
            }
            rec.view.evidenceDigest = evidenceHash(rec);
            this.save(rec);
            this.active.delete(key);
            this.onAnswerShown.delete(key);
          });
        this.track(worker.done);
        break;
      }
      case 'cancel': {
        const run = this.active.get(key);
        if (run?.id !== command.trialId) throw new Error('That experiment is no longer active.');
        this.transition(scope, 'cancel requested', true, this.load(scope, command.trialId));
        run.abort.abort();
        break;
      }
      case 'activate': {
        const rec = this.load(scope, command.trialId);
        if (rec.view.kind === 'source' || rec.view.state !== 'qualified' || !qualifyTrial(rec) ||
          rec.appVersion !== app.getVersion() || rec.suite !== suiteVersion || rec.view.digest !== command.digest || rec.view.evidenceDigest !== evidenceHash(rec) ||
          rec.solverIdentity !== solverIdentity(solver) ||
          rec.view.generation !== command.generation || !solver?.immutable || !rec.modelDigest || await revision(solver, AbortSignal.timeout(5000)) !== rec.modelDigest)
          throw new Error('This candidate is ineligible or its solver has changed.');
        if (!this.enabled(key)) throw new Error('Workspace consent was revoked.');
        const checks = await runHarnessProductGates(rec.candidate);
        if (!checks.length || checks.some(g => !g.passed) || !this.enabled(key)) throw new Error('Current product gates or consent prevent activation.');
        if (automatic && !this.allowSeriesDeployment(scope,rec,automatic)) throw new Error('The standing deployment grant changed.');
        getWorkspaceVersions().activate(scope, command.generation, { scope: rec.scope, trialId: rec.view.id, parentDigest: rec.parent,
          bundle: rec.candidate, candidateDigest: rec.view.digest, modelRevision: rec.modelDigest, qualified: true,
          consentExpiresAt: this.consentExpiry(scopeKey(scope)), playbookRoute: rec.view.playbookRoute });
        if (automatic) {
          const grant = this.seriesStore.deployment(key,scope.model)!;
          const pointer = getWorkspaceVersions().current(scope);
          this.seriesStore.setDeployment(key,scope.model,{...grant,digest:pointer.digest,generation:pointer.generation});
        }
        this.transition(scope, 'workspace activated', !automatic, rec);
        break;
      }
      case 'replay': {
        const rec = this.load(scope, command.trialId);
        if (rec.suite !== suiteVersion || rec.graderDigest !== graderDigest || !intactManifest(rec) ||
            !rec.view.evidenceDigest || evidenceHash(rec) !== rec.view.evidenceDigest) throw new Error('The saved evidence or grader version does not match.');
        const cases = rec.manifest!.solver ?? [];
        const replay = rec.raw.map((raw, i) => {
          const compare = (arm: 'baseline' | 'candidate') => {
            if (rec.view.kind === 'source') return sourceScores(rec.manifest!.source![i], JSON.parse(raw[arm]));
            const fixture = cases[Math.floor(i / 2)];
            const proof = raw.workspaces?.[arm];
            if (fixture.delegation && raw.delegation?.[arm]) return gradeDelegation(fixture,raw.delegation[arm]!);
            return proof ? gradeWorkspace(fixture, proof) : grade(fixture, raw[arm]);
          };
          return { name: raw.name, heldOut: raw.heldOut, ...(cases[Math.floor(i/2)]?.toolChoices ? {toolChoice:true} : {}),
            ...(cases[Math.floor(i/2)]?.chatHistory ? {chatControl:true} : {}), baseline: compare('baseline'), candidate: compare('candidate'),
            ...(raw.baselineTokens !== undefined ? { baselineTokens: raw.baselineTokens, candidateTokens: raw.candidateTokens } : {}) };
        });
        if (JSON.stringify(replay) !== JSON.stringify(rec.pairs)) throw new Error('Replay disagrees with the saved grading evidence.');
        if (rec.controlOutputs) {
          const factorial = [rec.raw.map(r => JSON.parse(r.baseline)), ...rec.controlOutputs, rec.raw.map(r => JSON.parse(r.candidate))];
          if (JSON.stringify(interaction(factorial, (i, prediction) => sourceScores(rec.manifest!.source![i], prediction))) !== JSON.stringify(rec.view.interaction)) throw new Error('Ablation replay disagrees with the recorded result.');
        }
        rec.view.replayed = true;
        this.save(rec);
        this.transition(scope, 'scores replayed', true, rec);
        break;
      }
      case 'useBaseline': {
        const rec = this.load(scope, command.trialId);
        if (rec.view.evidenceExpired || rec.view.state !== 'qualified' || rec.suite !== suiteVersion || rec.appVersion !== app.getVersion() ||
          rec.graderDigest !== graderDigest || rec.solverIdentity !== solverIdentity(solver) ||
          rec.scope.model !== scope.model || rec.view.basisTrialId !== this.labBaseline(scope) || evidenceHash(rec) !== rec.view.evidenceDigest ||
          !solver?.immutable || await revision(solver, AbortSignal.timeout(5000)) !== rec.modelDigest || !qualifyTrial(rec)) {
          throw new Error('The lab baseline or qualifying result has changed.');
        }
        if (!this.enabled(key) || this.labBaseline(scope) !== rec.view.basisTrialId || (automatic && this.seriesRuns.get(key)?.abort.signal.aborted)) throw new Error('The lab baseline or consent has changed.');
        this.db.prepare('INSERT OR REPLACE INTO lab_baselines VALUES(?,?,?)').run(key, scope.model, rec.view.id);
        this.transition(scope, 'lab baseline selected', !automatic, rec);
        break;
      }
      case 'resetBaseline': this.transition(scope, 'lab baseline reset', true); this.db.prepare('DELETE FROM lab_baselines WHERE scope=? AND model=?').run(key, scope.model); break;
      case 'rollback': {
        const old = getWorkspaceVersions().current(scope).digest;
        getWorkspaceVersions().rollback(scope, command.generation);
        this.seriesStore.setDeployment(key,scope.model);
        this.transition(scope, 'workspace rolled back', true, undefined, old);
        break;
      }
      default: throw new Error('Unknown harness lab command.');
    }
    return this.view(scope, solver);
  }

  private allowSeriesDeployment(scope: HarnessWorkspaceScope, rec: TrialRecord, owner: string) {
    const key = scopeKey(scope);
    const grant = this.seriesStore.deployment(key, scope.model);
    const pointer = getWorkspaceVersions().current(scope);
    const worker = this.seriesRuns.get(key);
    return worker?.id === owner && !worker.abort.signal.aborted && !getWorkspaceVersions().isSampling(scope) && ['prompt', 'settings'].includes(rec.view.kind) &&
      !!grant && grant.appVersion === app.getVersion() && grant.policy === graderDigest && grant.expires > Date.now() && grant.revision === rec.modelDigest && grant.generation === pointer.generation &&
      grant.digest === pointer.digest && rec.parent === pointer.digest && rec.view.generation === pointer.generation;
  }

  private async advanceSeries(scope: HarnessWorkspaceScope, solver: Solver, series: SeriesRecord, signal: AbortSignal) {
    const key = scopeKey(scope);
    const save = () => this.seriesStore.save(key, scope.model, this.seriesCosts(series));
    try {
      const pinned = await revision(solver, AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      signal.throwIfAborted();
      if (series.modelRevision && pinned !== series.modelRevision) throw new Error('The approved solver revision changed.');
      series.modelRevision = pinned;
      save();
      for (; ;) {
        signal.throwIfAborted();
        if (!this.enabled(key) || series.consentUntil <= Date.now()) throw new Error('The workspace experiment grant expired.');
        let rec: TrialRecord;
        if (series.inflight) {
          rec = this.load(scope, series.inflight);
        } else {
          this.seriesCosts(series);
          if (series.steps.length >= series.maxGenerations) { series.reason = 'Reached the approved generation limit.'; break; }
          if (series.noGains >= series.noGainLimit) { series.reason = 'Reached the consecutive no-gain limit.'; break; }
          const available = series.maxTokens - series.spent - series.reserved;
          if (available < solver.bound * 2) { series.reason = 'The remaining allowance cannot fund a pair.'; break; }
          if (getWorkspaceVersions().current(scope).generation !== (series.workspaceGeneration ?? series.startingGeneration))
            throw new Error('The active workspace version changed outside this series. Review the new baseline before further experiments.');
          if (series.baseline !== this.labBaseline(scope)) throw new Error('The experimental baseline was changed outside this series.');
          const next = this.hypotheses(scope).find(h => !series.attempted.includes(h.key));
          if (!next) { series.reason = 'All distinct candidate hypotheses have been tested.'; break; }
          rec = this.prepare(scope, solver, next.kind, next.value, available, undefined, undefined, undefined, undefined, { series, hypothesis: next });
          series.attempted.push(next.key);
          series.steps.push({ trialId: rec.view.id, hypothesis: next.title, kind: next.kind, state: 'prepared' });
          series.inflight = rec.view.id;
          save(); // Persist ownership before a child can reserve or send a request.
        }
        if (rec.view.series?.root !== series.id || rec.solverIdentity !== series.solver ||
          rec.view.generation !== getWorkspaceVersions().current(scope).generation && this.labBaseline(scope) !== rec.view.id)
          throw new Error('The candidate definition or workspace version changed.');
        if (rec.view.state === 'prepared' || rec.view.state === 'interrupted') {
          if (rec.view.state === 'interrupted' && !this.resumable(rec)) throw new Error('Incomplete or unconfirmed work cannot be repeated. Previously spent and reserved tokens remain counted.');
          if (rec.modelDigest && rec.modelDigest !== pinned) throw new Error('The previous trial used a different solver revision.');
          if (!rec.modelDigest) { rec.modelDigest = pinned; this.save(rec); }
          await this.command(scope, solver, { action: rec.view.state === 'prepared' ? 'run' : 'resume', trialId: rec.view.id }, series.id);
          await this.active.get(key)?.done;
          signal.throwIfAborted();
          rec = this.load(scope, rec.view.id);
        }
        if (series.modelRevision !== rec.modelDigest || !rec.view.evidenceDigest || rec.view.evidenceDigest !== evidenceHash(rec)) throw new Error('The trial evidence or model revision could not be verified.');
        const step = series.steps.at(-1)!;
        step.state = rec.view.state;
        if (!['task-failure', 'completed'].includes(rec.view.outcome ?? '') || rec.pairs.length !== rec.view.plannedPairs ||
          this.budget.snapshot(rec.view.id).reserved > 0) throw new Error(rec.view.detail);
        if (rec.view.state === 'qualified') {
          if (this.labBaseline(scope) !== rec.view.id) await this.command(scope, solver, { action: 'useBaseline', trialId: rec.view.id }, series.id);
          signal.throwIfAborted();
          series.baseline = rec.view.id; series.winner = rec.view.id; series.noGains = 0; step.promoted = true;
          if (this.allowSeriesDeployment(scope, rec, series.id)) {
            await this.command(scope, solver, { action: 'activate', trialId: rec.view.id, digest: rec.view.digest, generation: rec.view.generation }, series.id);
            step.applied = true;
            series.workspaceGeneration = getWorkspaceVersions().current(scope).generation;
          }
        } else series.noGains++;
        series.inflight = undefined;
        save();
      }
      series.state = 'finished';
    } catch (error) {
      const stored = this.seriesStore.latest(key, scope.model);
      if (stored?.state === 'cancelled') { series.state = 'cancelled'; series.reason = stored.reason; }
      else if (this.closing || signal.aborted) { series.state = 'paused'; series.reason = 'Paused at shutdown. Review the saved trial before resuming.'; }
      else { series.state = 'finished'; series.reason = error instanceof Error ? error.message : 'The series could not continue.'; }
    } finally {
      if (series.inflight) {
        const row = this.db.prepare('SELECT state FROM trials WHERE id=?').get(series.inflight);
        const step = series.steps.at(-1);
        if (step && row) step.state = String(row.state);
      }
      try {
        this.seriesDecision(scope, this.seriesCosts(series), 'experiment series ' + series.state, false);
      } finally {
        this.seriesRuns.delete(key);
      }
    }
  }

  private addPair(rec: TrialRecord, pair: Pair, baseline: string, candidate: string, workspaces?: RawObservation['workspaces'], delegation?:RawObservation['delegation']) {
    rec.view.finishedPairs = (rec.view.finishedPairs ?? 0) + 1;
    const expected = delegation ? delegationCriteria.length : workspaces ? reportCriteria.length : 2;
    if ([pair.baseline, pair.candidate].some(arm => arm.length !== expected || !arm.every(c => typeof c === 'boolean'))) {
      rec.view.invalidPairs = (rec.view.invalidPairs ?? 0) + 1;
      throw new TrialFailure('invalid-grader', 'A required check returned missing or invalid evidence. This experiment cannot qualify.');
    }
    rec.raw.push({ name: pair.name, heldOut: pair.heldOut, baseline, candidate, baselineTokens: pair.baselineTokens, candidateTokens: pair.candidateTokens, workspaces, delegation });
    rec.pairs.push(pair);
    rec.view.observations.push({ name: pair.heldOut ? 'Held-out task' : pair.name,
      baseline: pair.baseline.filter(Boolean).length + '/' + pair.baseline.length,
      candidate: pair.candidate.filter(Boolean).length + '/' + pair.candidate.length,
      missed: pair.heldOut ? undefined : pair.candidate.flatMap((ok, i) => ok ? [] :
        [delegation ? delegationCriteria[i] : rec.view.kind === 'source' ? ['trigger decision', 'target decision'][i] : reportCriteria[i]]),
      workspaceChanges: pair.heldOut ? undefined : workspaces?.candidate?.changes.map(c => c.kind + ' ' + (c.from ? c.from + ' → ' : '') + c.file),
      manifests: pair.heldOut || !workspaces?.candidate ? undefined : [...new Set([...Object.keys(workspaces.candidate.before),...Object.keys(workspaces.candidate.after)])].map(file => {
        const describe = (m?:{bytes:number;digest:string}) => m ? m.bytes + ' bytes ' + m.digest.slice(0,12) : 'absent';
        return file + ' · ' + describe(workspaces.candidate!.before[file]) + ' → ' + describe(workspaces.candidate!.after[file]);
      }),
      toolSteps: pair.heldOut ? undefined : workspaces?.candidate?.trace.map(t => [t.turn + 1, t.tool, t.detail, t.result, t.diagnostic,
        t.retryAfterError ? 'retry after a tool error' : '', t.outputPreview, t.omittedBytes ? t.omittedBytes + ' more bytes' : ''].filter(Boolean).join(' · ')) });
    Object.assign(rec.view, summarize(rec.pairs));
    this.save(rec);
  }

  private async run(rec: TrialRecord, solver: Solver | null, signal: AbortSignal) {
    const checks = await runHarnessProductGates(rec.view.kind === 'source' ? rec.baseline : rec.candidate, signal);
    rec.view.productGates = { digest: rec.view.digest, checks };
    this.save(rec);
    if (!checks.length || checks.some(check => !check.passed)) throw new TrialFailure('policy-block', 'A product safeguard failed. Review the experiment checks.');
    if (rec.view.kind === 'source') {
      const sourceCases = rec.manifest!.source!;
      rec.view.attemptedPairs = sourceCases.length;
      const remember = (id: string | null) => { this.db.prepare('UPDATE trials SET sandbox=? WHERE id=?').run(id, rec.view.id); };
      const baseline = await runIsolatedSource(baselineSource, sourceCases, signal, remember);
      const controls = sourceControls(baselineSource, rec.view.value);
      const controlsOutput: number[][][] = [];
      for (const control of controls) controlsOutput.push(await runIsolatedSource(control, sourceCases, signal, remember));
      const candidate = await runIsolatedSource(rec.view.value, sourceCases, signal, remember);
      signal.throwIfAborted();
      if (controlsOutput.length) {
        rec.controlOutputs = controlsOutput;
        rec.view.interaction = interaction([baseline, ...controlsOutput, candidate], (i, prediction) => sourceScores(sourceCases[i], prediction));
      }
      sourceCases.forEach((c, i) => this.addPair(rec, { name: c.limit + ' context, ' + c.remaining + ' remaining', heldOut: i >= visibleSourceCaseCount,
        baseline: sourceScores(c, baseline[i]), candidate: sourceScores(c, candidate[i]) }, JSON.stringify(baseline[i]), JSON.stringify(candidate[i])));
      rec.view.state = 'observed';
      rec.view.outcome = rec.view.candidateTasks < rec.view.plannedPairs ? 'task-failure' : 'completed';
      rec.view.detail = 'Compared the module against the stated 4% / 8% headroom policy. Source changes require a reviewed app release.';
      return;
    }
    if (!solver) throw new Error('A local solver is required.');
    const id = rec.view.id;
    const pinned = await revision(solver, signal);
    if (rec.modelDigest && rec.modelDigest !== pinned) throw new TrialFailure('policy-block', 'The solver changed since this experiment started.');
    if (rec.view.basisTrialId && this.load(rec.scope,rec.view.basisTrialId).modelDigest !== pinned)
      throw new TrialFailure('policy-block', 'The solver revision differs from the selected experimental baseline.');
    if (rec.view.repeatOf && this.load(rec.scope, rec.view.repeatOf).modelDigest !== pinned) throw new TrialFailure('policy-block', 'The solver revision no longer matches the original trial.');
    rec.modelDigest = pinned;
    const used = { baseline: rec.view.baselineTokens, candidate: rec.view.candidateTokens };
    const resumeFrom = rec.pairs.length;
    for (const [i, fixture] of rec.manifest!.solver!.entries()) {
      for (let repeat = 0; repeat < 2; repeat++) {
        if (i*2 + repeat < resumeFrom) continue;
        rec.view.attemptedPairs = (rec.view.attemptedPairs ?? 0) + 1;
        const order: Array<'baseline' | 'candidate'> = (i + repeat) % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate'];
        const raw = { baseline: '', candidate: '' };
        const spent = { baseline: 0, candidate: 0 };
        const checks = { baseline: [] as boolean[], candidate: [] as boolean[] };
        const workspaces: RawObservation['workspaces'] = {};
        const delegated: RawObservation['delegation'] = {};
        for (const arm of order) {
          const started = performance.now();
          const elapsed = () => Math.round(performance.now()-started);
          const receipt:TrialArmReceipt = {index:i, repeat, arm};
          (rec.armReceipts ??= []).push(receipt);
          const publish = (answer:string) => {
            if (fixture.heldOut || !answer.trim() || receipt.firstAnswerMs !== undefined) return;
            receipt.firstAnswerMs = elapsed();
            const publication = randomUUID();
            rec.view.liveAnswer = {arm, family:fixture.family, text:answer.slice(0,320), publication};
            this.onAnswerShown.set(scopeKey(rec.scope), {answer:rec.view.liveAnswer, trial:id, shown:()=>{
              receipt.firstVisibleMs ??= elapsed();
            }});
          };
          const invoke = async (messages: Array<{role: string; content: string}>, turn: number) => {
            signal.throwIfAborted();
            if (fixture.delegation && spent[arm]+solver.bound > Math.floor(rec.view.tokenLimit/(rec.view.plannedPairs*2))) {
              throw new TaskAllowanceReached('The next request could exceed this task’s equal allowance, including all child work.');
            }
            if (used[arm] + solver.bound > Math.floor(rec.view.tokenLimit / 2)) throw new TrialFailure('policy-block', 'The next request could exceed this version’s share of the approved allowance.');
            if (await revision(solver, signal) !== pinned) throw new TrialFailure('policy-block', 'Solver version changed during the experiment.');
            signal.throwIfAborted();
            const call = [arm, i, repeat, turn].join('/');
            if (!this.enabled(scopeKey(rec.scope)) || (rec.calls?.length ?? 0) >= (rec.view.resourcePlan?.maxCalls ?? 0))
              throw new TrialFailure('policy-block', 'The workspace grant or the approved request allowance is exhausted.');
            this.budget.reserve(id, call, solver.bound);
            const attempt: NonNullable<TrialRecord['calls']>[number] = { id: call, state: 'reserved',
              retryAfterToolError: turn > 0 && !!messages.at(-1)?.content.startsWith('Tool result: error') };
            rec.calls!.push(attempt);
            this.save(rec);
            const start = Date.now();
            const result = await callSolver(solver, messages, repeat, signal);
            if (Number.isSafeInteger(result.promptTokens)) {
              const field = arm === 'baseline' ? 'baselinePromptTokens' : 'candidatePromptTokens';
              rec.view[field] = (rec.view[field] || 0) + result.promptTokens;
            }
            this.budget.settle(id, call, result.tokens, result.cachedInput);
            Object.assign(attempt, { state: 'settled', tokens: result.tokens, cachedInput: result.cachedInput, elapsedMs: Date.now() - start });
            used[arm] += result.tokens;
            spent[arm] += result.tokens;
            if (arm === 'baseline') {
              rec.view.baselineTokens += result.tokens;
              rec.view.baselineMs += Date.now() - start;
            } else {
              rec.view.candidateTokens += result.tokens;
              rec.view.candidateMs += Date.now() - start;
            }
            return result.text;
          };
          if (fixture.delegation) {
            const proof = await executeDelegation(fixture, arm==='candidate', invoke, publish);
            delegated[arm] = proof;
            raw[arm] = proof.final;
            checks[arm] = gradeDelegation(fixture,proof);
            Object.assign(receipt,{missedOutputs:missedAssignments(fixture,proof), duplicateWrites:proof.writes.length-new Set(proof.writes).size,
              children:proof.children.length,interrupted:proof.interrupted});
          } else if (fixture.workspace) {
            const proof = await executeWorkspaceFixture(fixture, rec[arm], invoke, publish);
            workspaces[arm] = proof;
            raw[arm] = proof.report;
            checks[arm] = gradeWorkspace(fixture, proof);
          } else {
            raw[arm] = await invoke(trialMessages(fixture, rec[arm]), 0);
            publish(raw[arm]);
            checks[arm] = grade(fixture, raw[arm]);
          }
          const criteriaCount = fixture.delegation ? delegationCriteria.length : fixture.workspace ? reportCriteria.length : 2;
          receipt.passed = checks[arm].length === criteriaCount && checks[arm].every(pass => pass === true);
          receipt.verifiedMs = elapsed();
        }
        if (fixture.delegation && delegated.baseline?.before !== delegated.candidate?.before) throw new TrialFailure('invalid-grader','The two workspace snapshots differed before execution.');
        this.addPair(rec, { name: fixture.family, heldOut: fixture.heldOut, ...(fixture.toolChoices ? {toolChoice:true} : {}),
          ...(fixture.chatHistory ? {chatControl:true} : {}), baseline: checks.baseline,
          candidate: checks.candidate, baselineTokens: spent.baseline, candidateTokens: spent.candidate }, raw.baseline, raw.candidate, fixture.workspace ? workspaces : undefined, fixture.delegation ? delegated : undefined);
      }
    }
    signal.throwIfAborted();
    if (await revision(solver, signal) !== pinned) throw new TrialFailure('policy-block', 'Solver version changed during the experiment.');
    const families = new Set(rec.pairs.map(p => p.name));
    const varied = (arm: 'baseline' | 'candidate') => [...families].filter(f => {
      const repeats = rec.pairs.filter(p => p.name === f);
      return JSON.stringify(repeats[0][arm]) !== JSON.stringify(repeats[1][arm]);
    }).length;
    rec.view.variance = { families: families.size, baseline: varied('baseline'), candidate: varied('candidate') };
    rec.view.outcome = rec.view.candidateTasks < rec.view.plannedPairs ? 'task-failure' : 'completed';
    if (rec.view.kind === 'delegation') {
      rec.view.state = 'observed';
      rec.view.detail = 'Completed the controlled solo and delegated comparisons on matched synthetic workspaces and pinned solver weights.';
      return;
    }
    if (!solver.immutable) {
      rec.view.state = 'observed';
      rec.view.detail = 'Comparison recorded. This hosted model exposes a name but no immutable weight revision, so the trial cannot authorize workspace activation.';
      return;
    }
    const eligible = qualifyTrial(rec);
    rec.view.state = eligible ? 'qualified' : 'inconclusive';
    const loss = rec.pairs.find(p => p.baseline.some((pass,i) => pass && !p.candidate[i]));
    const floor = rec.pairs.find(p => isRequiredFamily(p.name) && !p.candidate.every(Boolean));
    const cost = rec.view.kind === 'settings' && rec.pairs.find(p => !p.baselineTokens || !p.candidateTokens || p.candidateTokens > p.baselineTokens*1.05);
    if (eligible) rec.view.detail = 'Qualified on the held-out synthetic suite. Review the exact change before using it.';
    else if (loss) rec.view.detail = 'A previously correct criterion was lost in ' + loss.name + '. The comparison requires zero regressions.';
    else if (floor) rec.view.detail = 'Required checks failed in ' + floor.name + '. Every protected task must pass both repeats.';
    else if (cost) rec.view.detail = 'The token measurement was missing or exceeded the 5% regression limit in ' + cost.name + '.';
    else rec.view.detail = 'Fewer than six independent held-out families met the predeclared gain on both repeats. The trial is inconclusive.';
  }
}

let lab: HarnessLab | undefined;
export function harnessLabCommand(workspace: string, agentId: string, model: SelectedModel | null, url: string | undefined, command: HarnessLabCommand) {
  const dir = app.getPath('userData');
  lab ??= new HarnessLab(path.join(dir, 'harness-lab.sqlite'), path.join(dir, 'harness-lab-tokens.sqlite'));
  return lab.dispatch({ workspace, agentId, model: model ? harnessModelKey(model) : 'no-model' }, resolveLabSolver(model, url), command);
}
