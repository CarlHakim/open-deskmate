import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app } from 'electron';
import type { HarnessRunObservation, HarnessRunComparison, TaskConfig, TaskResult, BuildTokenBudgetStatus, SubagentRunRecord } from '@accomplish/shared';
import { getBuildTokenBudget } from '../build-mode/token-budget';
import { getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint, loadWorkspaceCheckpoint } from '../build-mode/workspace-checkpoint';
import { listSubagentRuns } from '../../store/subagentRegistry';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function key(workspace: string, agentId: string) {
  return digest(JSON.stringify([process.platform === 'win32' ? path.resolve(workspace).toLowerCase() : path.resolve(workspace), agentId]));
}
type Stored = { root: string; scope: string; taskId: string; budget: string; checkpoint: string; before: BuildTokenBudgetStatus;
  requiredOutputIds?:string[]; closedWhenDisabled?:boolean;
  revisions: Record<string,string>; modelKeys: string[]; allowanceChanged: boolean; contaminated: boolean;
  recoveryAtTokens?: number; recoveryStrategy?: 'fresh restart'|'recovered'; observation: HarnessRunObservation };

export class RecordedBuilds {
  private readonly db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS consent(scope TEXT PRIMARY KEY,expires INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, scope TEXT NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS members(task TEXT PRIMARY KEY, root TEXT NOT NULL)');
    if (!this.db.prepare('PRAGMA table_info(consent)').all().some(column => column.name === 'expires')) {
      this.db.exec('ALTER TABLE consent ADD COLUMN expires INTEGER NOT NULL DEFAULT 0');
    }
  }
  close() { this.db.close(); }
  private hasConsent(scope: string) {
    return !!this.db.prepare('SELECT 1 FROM consent WHERE scope=? AND expires>?').get(scope,Date.now());
  }
  enabled(workspace: string, agent: string) { return this.hasConsent(key(workspace,agent)); }
  enable(workspace: string, agent: string, enabled: boolean, expires = 0) {
    const scope = key(workspace,agent);
    if (enabled && (!Number.isSafeInteger(expires) || expires <= Date.now())) throw new Error('Current workspace consent is required to record Build runs.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!enabled || !this.hasConsent(scope)) {
        this.db.prepare("UPDATE records SET payload=json_set(payload,'$.closedWhenDisabled',json('true')) WHERE scope=?").run(scope);
        this.db.prepare('DELETE FROM members WHERE root IN (SELECT id FROM records WHERE scope=?)').run(scope);
      }
      if (enabled) this.db.prepare('INSERT OR REPLACE INTO consent(scope,expires) VALUES(?,?)').run(scope,expires);
      else this.db.prepare('DELETE FROM consent WHERE scope=?').run(scope);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK'); throw error;
    }
  }
  private read(id: string): Stored | undefined {
    const row = this.db.prepare('SELECT payload FROM records WHERE id=?').get(id);
    return row && JSON.parse(String(row.payload));
  }
  private write(row: Stored) {
    this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)').run(row.root,row.scope,JSON.stringify(row));
  }
  private member(id: string) {
    const row = this.db.prepare('SELECT root FROM members WHERE task=?').get(id);
    return row ? this.read(String(row.root)) : undefined;
  }
  interested(config: TaskConfig) {
    if (!config.buildMode || config.privacyMode === 'incognito' || !config.workingDirectory || !config.buildBudgetScopeId) return false;
    if (!config.parentTaskId) return this.enabled(config.workingDirectory, config.agentId || 'main');
    const row = this.member(config.parentTaskId);
    return !!row && row.budget === config.buildBudgetScopeId && this.hasConsent(row.scope);
  }
  begin(taskId: string, config: TaskConfig, model: string, revision?: string) {
    if (!this.interested(config)) return;
    const budget = config.buildBudgetScopeId!;
    const checkpoint = config.buildBaselineId || '';
    const scope = key(config.workingDirectory!, config.agentId || 'main');
    const root = digest(JSON.stringify([scope,budget,taskId,checkpoint]));
    let row = config.parentTaskId ? this.member(config.parentTaskId) : this.read(root);
    if (row?.closedWhenDisabled) return;
    const allowance = getBuildTokenBudget(budget);
    if (!row) {
      if (config.parentTaskId) return;
      const contract = config.buildDeliverables || [];
      let initialState: string | undefined;
      let contractHash: string | undefined;
      if (sharedWorkspaceCheckpoint(checkpoint,budget,config.workingDirectory)) {
        const before = loadWorkspaceCheckpoint(checkpoint);
        const scopeFile = path.join(getWorkspaceCheckpointDirectory(checkpoint), 'task-scope.json');
        const approved = fs.existsSync(scopeFile) ? JSON.parse(fs.readFileSync(scopeFile,'utf8')) : undefined;
        const selected = [...(approved?.sourceFiles || []), ...(config.attachedFiles || []).map(file =>
          path.relative(config.workingDirectory!,path.resolve(config.workingDirectory!,file)).split(path.sep).join('/'))];
        if (before && [...before.files.values()].every(file => !file.truncated) && selected.every(file => before.files.has(file))) {
          const hash = createHash('sha256');
          for (const [file, value] of [...before.files].sort((a,b) => a[0].localeCompare(b[0]))) {
            hash.update(JSON.stringify([file,digest(value.content)]));
          }
          hash.update(JSON.stringify(selected)); initialState = hash.digest('hex');
        }
        contractHash = digest(JSON.stringify([approved?.objective ?? config.prompt, approved?.criteria ?? '', approved?.sourceFiles ?? [], contract]));
      }
      const family = contract.map(output => output.operation + '/' + (output.format || 'file')).sort().join(', ') || 'other';
      row = { root,scope,taskId,budget,checkpoint,before:allowance,modelKeys:[],revisions:{},allowanceChanged:false,contaminated:allowance.reserved > 0,
        requiredOutputIds:contract.map(output=>digest(output.path.replace(/\\/g,'/').toLowerCase())),
        observation:{id:root,startedAt:new Date().toISOString(),shape:'direct',family,model:digest(model),contract:contractHash,initialState,
          allowance:allowance.remaining,criteriaCount:contract.length,criteriaPassed:0,children:0,repeatedFailures:0,complete:false} };
      for (const old of this.db.prepare('SELECT payload FROM records WHERE scope=?').all(scope)) {
        const prior: Stored = JSON.parse(String(old.payload));
        if (prior.budget === budget && !prior.observation.complete && prior.root !== root) {
          prior.contaminated = true; row.contaminated = true; this.write(prior);
        }
      }
    }
    row.observation.complete = false;
    row.allowanceChanged ||= row.before.limit !== allowance.limit;
    if (!row.modelKeys.includes(digest(model))) row.modelKeys.push(digest(model));
    const observed = revision || 'unverified';
    row.revisions[taskId] = row.revisions[taskId] && row.revisions[taskId] !== observed ? 'changed' : observed;
    if (config.parentTaskId && !this.db.prepare('SELECT 1 FROM members WHERE task=? AND root=?').get(taskId,row.root)) {
      row.observation.children++;
      const siblings = listSubagentRuns(config.parentTaskId,{includeArchived:true});
      const current = siblings.find(run => run.childTaskId === taskId);
      if (current?.assignment && !current.replacesRunId && !current.dependsOnRunIds?.length && !current.assignment.contextRunIds?.length && !current.reuseCount) {
        const previous = siblings.find(run => run.childTaskId !== taskId && run.task === current.task
          && ['error','interrupted'].includes(run.resultStatus || '') && run.completedAt && run.completedAt <= current.createdAt
          && JSON.stringify(run.expectedOutputs) === JSON.stringify(current.expectedOutputs));
        if (previous) markRecovery(row,previous,'fresh restart',allowance);
      }
    }
    this.db.prepare('INSERT OR REPLACE INTO members VALUES(?,?)').run(taskId,row.root);
    this.write(row);
  }
  recoveryStarted(run:SubagentRunRecord) {
    const row = this.member(run.childTaskId);
    if (!row || !this.hasConsent(row.scope)) return;
    markRecovery(row,run,'recovered',getBuildTokenBudget(row.budget));
    this.write(row);
  }
  messagingAttempt(task: string, outcome: 'success'|'failed'|'denied'|'duplicate', duration: number, approvalMs: number, bytes: number, delivery: boolean) {
    const row = this.member(task);
    if (!row || row.closedWhenDisabled || row.observation.complete || !this.hasConsent(row.scope)) return;
    const obs = row.observation;
    obs.messagingActions = (obs.messagingActions ?? 0) + 1;
    obs.messagingFailures = (obs.messagingFailures ?? 0) + Number(outcome === 'failed');
    obs.messagingDenials = (obs.messagingDenials ?? 0) + Number(outcome === 'denied');
    obs.messagingDuplicatesPrevented = (obs.messagingDuplicatesPrevented ?? 0) + Number(outcome === 'duplicate');
    obs.messagingElapsedMs = (obs.messagingElapsedMs ?? 0) + duration;
    obs.messagingApprovalMs = (obs.messagingApprovalMs ?? 0) + approvalMs;
    obs.messagingResultBytes = (obs.messagingResultBytes ?? 0) + bytes;
    obs.messagingSends = (obs.messagingSends ?? 0) + Number(delivery);
    obs.messagingAccepted = (obs.messagingAccepted ?? 0) + Number(delivery && outcome === 'success');
    this.write(row);
  }
  connectorAttempt(task: string, outcome: 'success'|'failed'|'denied'|'browser', duration = 0, bytes = 0, retried = false) {
    const row = this.member(task);
    if (!row || row.closedWhenDisabled || row.observation.complete || !this.hasConsent(row.scope)) return;
    const obs = row.observation;
    obs.connectorActions = (obs.connectorActions ?? 0) + Number(outcome !== 'browser');
    obs.connectorFailures = (obs.connectorFailures ?? 0) + Number(outcome === 'failed');
    obs.connectorDenials = (obs.connectorDenials ?? 0) + Number(outcome === 'denied');
    obs.connectorRetries = (obs.connectorRetries ?? 0) + Number(retried);
    obs.connectorElapsedMs = (obs.connectorElapsedMs ?? 0) + duration;
    obs.connectorResultBytes = (obs.connectorResultBytes ?? 0) + bytes;
    obs.connectorBrowserOverlap = (obs.connectorBrowserOverlap ?? 0) + Number(outcome === 'browser');
    this.write(row);
  }
  avoidedChild(task:string) {
    const row = this.member(task);
    if (!row || !this.hasConsent(row.scope)) return;
    row.observation.avoidedSimpleChildren = (row.observation.avoidedSimpleChildren || 0) + 1;
    this.write(row);
  }
  finish(taskId: string, result: TaskResult) {
    const row = this.member(taskId);
    if (!row || row.closedWhenDisabled || row.taskId !== taskId || !this.hasConsent(row.scope)) return;
    const end = getBuildTokenBudget(row.budget);
    const tracked = listSubagentRuns(undefined,{includeArchived:true});
    const tasks = new Set([taskId]);
    const children = [];
    for (let frontier = [taskId]; frontier.length;) {
      const next = tracked.filter(run => frontier.includes(run.parentTaskId) && !tasks.has(run.childTaskId) && Date.parse(run.createdAt) >= Date.parse(row.observation.startedAt));
      frontier = next.map(run => run.childTaskId);
      for (const child of next) { tasks.add(child.childTaskId); children.push(child); }
    }
    const obs = row.observation;
    const receipts = result.buildDeliverableChecks ?? [];
    obs.criteriaCount = receipts.length + Number(!!result.buildReview);
    obs.criteriaPassed = receipts.filter(check => check.passed).length + Number(result.buildReview?.status === 'accepted');
    obs.allPassed = obs.criteriaCount ? result.status === 'success' && obs.criteriaPassed === obs.criteriaCount : undefined;
    obs.elapsedMs = Date.now() - Date.parse(obs.startedAt);
    obs.shape = children.some(run => run.replacesRunId || run.recoveryHistory?.some(entry => ['replace','retry','resume'].includes(entry.action)))
      ? 'recovered' : obs.children ? 'delegated' : 'direct';
    if (row.recoveryStrategy) obs.shape = row.recoveryStrategy;
    const failed = new Set<string>();
    const blocked = new Set<string>();
    const assignments = new Set<string>();
    const covered = new Set<string>();
    obs.duplicateAssignments = 0;
    obs.duplicateBlockedSources = 0;
    obs.requestedChildInputs = 0; obs.forwardedChildInputs = 0; obs.unrelatedChildInputs = 0;
    for (const child of children) {
      if (!child.replacesRunId) {
        const assignment = digest(JSON.stringify([child.task, child.expectedOutputs,child.ownedPaths,child.assignment]));
        if (assignments.has(assignment)) obs.duplicateAssignments++;
        assignments.add(assignment);
      }
      for (const output of child.expectedOutputs || []) for (const id of [output.criterionId,output.path]) {
        if (id) covered.add(digest(id.replace(/\\/g,'/').toLowerCase()));
      }
      if (child.assignment) {
        const absolute = (file:string) => {
          const value = path.resolve(child.inheritedContext?.workingDirectory || '',file);
          return process.platform === 'win32' ? value.toLowerCase() : value;
        };
        const requested = new Set((child.assignment.attachments || []).map(absolute));
        const forwarded = new Set((child.inheritedContext?.attachedFiles || []).map(absolute));
        obs.requestedChildInputs += requested.size;
        obs.forwardedChildInputs += [...requested].filter(item=>forwarded.has(item)).length;
        obs.unrelatedChildInputs += [...forwarded].filter(item=>!requested.has(item)).length;
      }
    }
    if (row.requiredOutputIds) {
      obs.requiredOutputCriteria = row.requiredOutputIds.length;
      obs.delegatedCriteria = row.requiredOutputIds.filter(id=>covered.has(id)).length;
    }
    obs.repeatedFailures = 0;
    for (const child of children) for (const event of child.progressEvents ?? []) {
      if (!event.failureKind) continue;
      const identity = JSON.stringify([event.toolName,event.failureKind,event.domain || event.sourceUrl || event.title]);
      const source = event.sourceUrl || event.domain;
      if (source) {
        if (blocked.has(source)) obs.duplicateBlockedSources++;
        blocked.add(source);
      }
      if (failed.has(identity)) obs.repeatedFailures++;
      failed.add(identity);
    }
    obs.complete = !children.some(run => run.status === 'running' || run.status === 'accepted') && result.buildReview?.status !== 'pending';
    row.allowanceChanged ||= end.limit !== row.before.limit;
    if (row.allowanceChanged) obs.allowance = undefined;
    const versions = [...new Set(Object.values(row.revisions))];
    obs.revision = versions.length === 1 && /^[a-f0-9]{64}$/i.test(versions[0]) && row.modelKeys.length === 1 && obs.children === children.length ? versions[0] : undefined;
    if (!row.contaminated && !end.reserved && end.used >= row.before.used) {
      obs.totalTokens = end.used - row.before.used;
      obs.cachedTokens = end.cachedInput === undefined ? undefined : end.cachedInput - (row.before.cachedInput ?? 0);
      if (row.recoveryAtTokens !== undefined) obs.recoveryTokens = end.used - row.recoveryAtTokens;
    }
    this.write(row);
    this.db.prepare("DELETE FROM records WHERE scope=? AND json_extract(payload,'$.observation.complete')=1 AND id NOT IN (SELECT id FROM records WHERE scope=? ORDER BY rowid DESC LIMIT 100)").run(row.scope,row.scope);
    this.db.exec('DELETE FROM members WHERE root NOT IN (SELECT id FROM records)');
  }
  list(workspace:string, agent:string): HarnessRunObservation[] {
    return this.db.prepare('SELECT payload FROM records WHERE scope=? ORDER BY rowid DESC LIMIT 100').all(key(workspace,agent)).map(row => (JSON.parse(String(row.payload)) as Stored).observation);
  }
}

export function compareBuildRuns(a: HarnessRunObservation, b: HarnessRunObservation): HarnessRunComparison {
  if (a.id === b.id) throw new Error('Select two distinct Build runs.');
  const reasons: string[] = [];
  if (!a.complete || !b.complete) reasons.push('A run still has outstanding work.');
  if (a.shape === b.shape) reasons.push('Both runs used the same execution strategy.');
  if ([a,b].some(r => ['recovered','fresh restart'].includes(r.shape)) &&
      (!new Set([a.shape,b.shape]).has('fresh restart') || !new Set([a.shape,b.shape]).has('recovered')
        || !a.failureCondition || a.failureCondition !== b.failureCondition || a.recoveryTokens === undefined || b.recoveryTokens === undefined)) {
    reasons.push('The restart and recovery do not share a confirmed failure condition and incremental token measure.');
  }
  if (a.family !== b.family || !a.contract || a.contract !== b.contract) reasons.push('The approved objective, input selection, or output contract differs or was unavailable.');
  if (!a.initialState || a.initialState !== b.initialState) reasons.push('The tracked workspace snapshot or the selected inputs differ or were unavailable.');
  if (a.model !== b.model || !a.revision || a.revision !== b.revision) reasons.push('The same model and immutable revision were not confirmed across all participants.');
  if (!a.allowance || a.allowance !== b.allowance) reasons.push('The effective starting allowances differ or changed.');
  if ([a,b].some(r => r.totalTokens === undefined || r.elapsedMs === undefined || r.allPassed === undefined)) reasons.push('A verified outcome, child-inclusive usage, or elapsed time is unavailable.');
  return { left:a, right:b, matched: !reasons.length, reasons };
}

function markRecovery(row:Stored, previous:SubagentRunRecord, strategy:'fresh restart'|'recovered', at:BuildTokenBudgetStatus) {
  if (row.recoveryStrategy) return;
  row.recoveryStrategy = strategy;
  if (at.reserved === 0) row.recoveryAtTokens = at.used;
  // Only an observed failure with sufficient artifact evidence can support a matched comparison.
  const failures = (previous.progressEvents ?? []).filter(event => event.failureKind)
    .map(event => [event.toolName,event.failureKind,event.domain,event.httpStatus]);
  const proofs = (previous.resultBundle?.items ?? []).filter(item => item.metadata?.verified === true && item.metadata.runId === previous.runId)
    .map(item => [item.path,item.metadata?.sha256]).sort();
  if (failures.length && proofs.length && previous.resultBundle?.evidenceVersion === 1) {
    row.observation.failureCondition = digest(JSON.stringify([previous.task,previous.expectedOutputs,previous.ownedPaths,failures,proofs]));
  }
}

let store: RecordedBuilds | undefined;
export function recordedBuilds(create = false): RecordedBuilds | undefined {
  if (store) return store;
  const file = path.join(app.getPath('userData'), 'harness-build-observations.sqlite');
  if (create || fs.existsSync(file)) store = new RecordedBuilds(file);
  return store;
}

export function finishRecordedBuild(taskId: string, result: TaskResult) {
  try { recordedBuilds()?.finish(taskId,result); } catch { /* Local observation is best-effort. Incomplete runs cannot match. */ }
}
