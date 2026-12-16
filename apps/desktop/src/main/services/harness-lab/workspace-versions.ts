import { createHash } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app } from 'electron';
import type { SelectedModel } from '@accomplish/shared';
import { HarnessRollout, type CanaryOutcome } from './rollout';

export interface HarnessWorkspaceScope {
  workspace: string;
  agentId: string;
  model: string;
}

export interface WorkspaceHarnessBundle {
  systemPromptAppend?: string;
  toolOutputMaxLines?: number;
  toolOutputMaxBytes?: number;
  toolWording?: 'standard' | 'examples';
  evidenceLayout?: 'adjacent' | 'recent';
}

export interface QualifiedWorkspaceEvidence {
  consentExpiresAt?: number;
  playbookRoute?: {family:string;capability:string};
  trialId: string;
  candidateDigest: string;
  parentDigest: string | null;
  scope: HarnessWorkspaceScope;
  qualified: true;
  modelRevision: string;
  bundle: WorkspaceHarnessBundle;
}

interface VersionPointer {
  digest: string | null;
  previous: string | null;
  generation: number;
  canRollback: boolean;
  rollout?: string;
}

export function harnessModelKey(model: SelectedModel): string {
  return JSON.stringify([model.provider, model.model, model.baseUrl ?? '']);
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function scopeKey(scope: HarnessWorkspaceScope): string {
  if (!scope?.workspace || !path.isAbsolute(scope.workspace) || !scope.model || !scope.agentId) {
    throw new Error('A workspace, agent and model are required for harness activation.');
  }
  const resolved = path.resolve(scope.workspace);
  return hash(JSON.stringify([process.platform === 'win32' ? resolved.toLowerCase() : resolved, scope.agentId, scope.model, 'build']));
}

function normalizedBundle(bundle: WorkspaceHarnessBundle): WorkspaceHarnessBundle {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle) ||
      Object.keys(bundle).some(k => !['systemPromptAppend', 'toolOutputMaxLines', 'toolOutputMaxBytes', 'toolWording', 'evidenceLayout'].includes(k))) {
    throw new Error('Unsupported workspace harness setting.');
  }
  const result: WorkspaceHarnessBundle = {};
  if (bundle.evidenceLayout !== undefined) {
    if (bundle.evidenceLayout !== 'adjacent' && bundle.evidenceLayout !== 'recent') throw new Error('Unsupported evidence placement.');
    if (bundle.evidenceLayout === 'recent') result.evidenceLayout = 'recent';
  }
  if (bundle.toolWording !== undefined) {
    if (bundle.toolWording !== 'examples' && bundle.toolWording !== 'standard') throw new Error('Unsupported tool wording.');
    if (bundle.toolWording !== 'standard') result.toolWording = bundle.toolWording;
  }
  if (bundle.systemPromptAppend !== undefined) {
    if (typeof bundle.systemPromptAppend !== 'string' || bundle.systemPromptAppend.length > 8000 || bundle.systemPromptAppend.includes('\0')) {
      throw new Error('Invalid harness instructions.');
    }
    if (bundle.systemPromptAppend.trim()) result.systemPromptAppend = bundle.systemPromptAppend;
  }
  for (const [key, maximum] of [['toolOutputMaxLines', 160], ['toolOutputMaxBytes', 8192]] as const) {
    const value = bundle[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error('Invalid tool output limit.');
    result[key] = value;
  }
  return result;
}

export function workspaceBundleDigest(bundle: WorkspaceHarnessBundle): string {
  return hash(JSON.stringify(normalizedBundle(bundle)));
}

/** Only the trusted trial controller supplies evidence. The UI supplies a trial ID and the version it reviewed. */
export class WorkspaceVersions {
  private readonly db: DatabaseSync;
  private readonly rollout: HarnessRollout;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS harness_bundles (digest TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS harness_versions (scope TEXT PRIMARY KEY, digest TEXT, previous TEXT,
        generation INTEGER NOT NULL, can_rollback INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS harness_pins (task TEXT PRIMARY KEY, model TEXT NOT NULL, scope TEXT NOT NULL, digest TEXT);
      CREATE TABLE IF NOT EXISTS harness_changes (scope TEXT NOT NULL, generation INTEGER NOT NULL,
        prior TEXT, digest TEXT, reason TEXT NOT NULL, changed_at TEXT NOT NULL, PRIMARY KEY(scope,generation));
      CREATE TABLE IF NOT EXISTS harness_revisions (scope TEXT, digest TEXT, revision TEXT NOT NULL, PRIMARY KEY(scope,digest));
      CREATE TABLE IF NOT EXISTS harness_pin_revisions (task TEXT PRIMARY KEY, revision TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS harness_group_members (scope TEXT PRIMARY KEY, consent_group TEXT NOT NULL, model TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS harness_version_grants (scope TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS harness_playbook_routes(scope TEXT, digest TEXT, family TEXT NOT NULL, capability TEXT NOT NULL, parent TEXT,
        PRIMARY KEY(scope,digest));
    `);
    this.rollout = new HarnessRollout(this.db);
  }

  close(): void { this.db.close(); }

  current(scope: HarnessWorkspaceScope): VersionPointer {
    const row = this.db.prepare('SELECT * FROM harness_versions WHERE scope=?').get(scopeKey(scope));
    return {
      digest: row?.digest as string ?? null,
      previous: row?.previous as string ?? null,
      generation: Number(row?.generation ?? 0),
      canRollback: Boolean(row?.can_rollback),
      rollout: this.rollout.detail(scopeKey(scope)),
    };
  }

  private bundle(digest: string | null): WorkspaceHarnessBundle {
    if (digest === null) return {};
    const row = this.db.prepare('SELECT payload FROM harness_bundles WHERE digest=?').get(digest);
    if (!row) throw new Error('Pinned harness bundle is missing.');
    const value = normalizedBundle(JSON.parse(String(row.payload)));
    if (workspaceBundleDigest(value) !== digest) throw new Error('Pinned harness bundle failed its integrity check.');
    return value;
  }

  activeBundle(scope: HarnessWorkspaceScope): WorkspaceHarnessBundle {
    return this.bundle(this.current(scope).digest);
  }

  isSampling(scope: HarnessWorkspaceScope): boolean {
    const pointer = this.current(scope);
    return this.db.prepare('SELECT state FROM harness_rollouts WHERE scope=? AND generation=?')
      .get(scopeKey(scope), pointer.generation)?.state === 'sampling';
  }

  private transact<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private switchVersion(scope: HarnessWorkspaceScope, current: VersionPointer, digest: string | null, reason: string, canRollback: boolean): VersionPointer {
    const generation = current.generation + 1;
    const key = scopeKey(scope);
    this.db.prepare('INSERT OR REPLACE INTO harness_versions VALUES (?,?,?,?,?)')
      .run(key, digest, current.digest, generation, Number(canRollback));
    this.db.prepare('INSERT INTO harness_changes VALUES (?,?,?,?,?,?)')
      .run(key, generation, current.digest, digest, reason, new Date().toISOString());
    return this.current(scope);
  }

  activate(scope: HarnessWorkspaceScope, expectedGeneration: number, evidence: QualifiedWorkspaceEvidence): VersionPointer {
    return this.transact(() => {
      const current = this.current(scope);
      const bundle = normalizedBundle(evidence.bundle);
      const expires = evidence.consentExpiresAt ?? Date.now() + 30 * 24 * 60 * 60 * 1000;
      if (!Number.isSafeInteger(expires) || expires <= Date.now()) throw new Error('Workspace experiment consent expired. Renew consent before activation.');
      if (current.generation !== expectedGeneration || current.digest !== evidence.parentDigest ||
          scopeKey(evidence.scope) !== scopeKey(scope) || evidence.qualified !== true || !evidence.trialId || !/^[a-f0-9]{64}$/i.test(evidence.modelRevision) ||
          workspaceBundleDigest(bundle) !== evidence.candidateDigest || current.digest === evidence.candidateDigest) {
        throw new Error('The approved trial or workspace version has changed. Review the current result.');
      }
      this.db.prepare('INSERT OR IGNORE INTO harness_bundles VALUES (?,?)').run(evidence.candidateDigest, JSON.stringify(bundle));
      const key = scopeKey(scope);
      this.db.prepare('INSERT OR REPLACE INTO harness_version_grants VALUES(?,?)').run(key, expires);
      const parentRoute = evidence.parentDigest && this.bundle(evidence.parentDigest).systemPromptAppend === bundle.systemPromptAppend
        ? this.db.prepare('SELECT family,capability FROM harness_playbook_routes WHERE scope=? AND digest=?').get(key,evidence.parentDigest) : undefined;
      const route = evidence.playbookRoute ?? (parentRoute ? {family:String(parentRoute.family),capability:String(parentRoute.capability)} : undefined);
      if (route) {
        const {family,capability} = route;
        if (!family || family.length > 1024 || !/^[a-f0-9]{64}$/.test(capability)) throw new Error('Invalid approved playbook routing.');
        const existing = this.db.prepare('SELECT family,capability FROM harness_playbook_routes WHERE scope=? AND digest=?').get(key,evidence.candidateDigest);
        if (existing && (existing.family !== family || existing.capability !== capability)) throw new Error('This workflow version is already bound to another task family or tool profile.');
        this.db.prepare('INSERT OR IGNORE INTO harness_playbook_routes VALUES(?,?,?,?,?)').run(key,evidence.candidateDigest,family,capability,evidence.parentDigest);
      }
      this.db.prepare('INSERT OR REPLACE INTO harness_revisions VALUES(?,?,?)').run(key, evidence.candidateDigest, evidence.modelRevision);
      this.db.prepare('INSERT OR REPLACE INTO harness_group_members VALUES(?,?,?)').run(key, scopeKey({ ...scope, model: '*workspace consent*' }), scope.model);
      this.rollout.start(key, current.generation + 1);
      return this.switchVersion(scope, current, evidence.candidateDigest, 'owner approved trial ' + evidence.trialId, true);
    });
  }

  rollback(scope: HarnessWorkspaceScope, expectedGeneration: number): VersionPointer {
    return this.transact(() => {
      const current = this.current(scope);
      if (current.generation !== expectedGeneration || !current.canRollback) throw new Error('The selected version cannot be rolled back.');
      this.bundle(current.previous);
      this.rollout.stop(scopeKey(scope), current.generation, 'Workspace owner restored the previous version.');
      return this.switchVersion(scope, current, current.previous, 'rollback', false);
    });
  }

  revokeConsent(scope: HarnessWorkspaceScope) {
    this.transact(() => {
      const group = scopeKey({ ...scope, model: '*workspace consent*' });
      for (const row of this.db.prepare('SELECT model,scope FROM harness_group_members WHERE consent_group=?').all(group)) {
        const selected = { ...scope, model: String(row.model) };
        this.clearGrant(selected, 'Workspace owner disabled the lab. Future runs use the installed harness.');
      }
    });
  }

  private clearGrant(scope: HarnessWorkspaceScope, reason: string) {
    const key = scopeKey(scope);
    const pointer = this.current(scope);
    this.rollout.stop(key, pointer.generation, reason);
    if (pointer.digest) this.switchVersion(scope, pointer, null, reason, false);
    this.db.prepare('DELETE FROM harness_pin_revisions WHERE task IN (SELECT task FROM harness_pins WHERE scope=?)').run(key);
    this.db.prepare('UPDATE harness_pins SET digest=NULL WHERE scope=?').run(key);
    this.db.prepare('DELETE FROM harness_version_grants WHERE scope=?').run(key);
  }

  /** Pin even the factory configuration, so a later activation cannot change a running task. */
  forTask(taskId: string, scope: HarnessWorkspaceScope, parentTaskId?: string, family = 'general', capability?:string): WorkspaceHarnessBundle {
    return this.transact(() => {
      const query = this.db.prepare('SELECT model,scope,digest FROM harness_pins WHERE task=?');
      const key = scopeKey(scope);
      const grant = this.db.prepare('SELECT expires FROM harness_version_grants WHERE scope=?').get(key);
      if (grant ? Number(grant.expires) <= Date.now() : this.current(scope).digest) {
        this.clearGrant(scope, 'Workspace experiment consent expired. Future runs use the installed harness.');
      }
      const pin = query.get(taskId);
      if (pin) {
        const pinned = pin.digest as string | null;
        return pin.model === scope.model && pin.scope === key && this.routedDigest(key,pinned,family,capability) === pinned ? this.bundle(pinned) : {};
      }
      const parent = parentTaskId ? query.get(parentTaskId) : undefined;
      const pointer = this.current(scope);
      let digest: string | null = pointer.digest;
      if (parentTaskId) digest = parent?.model === scope.model && parent.scope === key ? parent.digest as string | null : null;
      else if (digest && this.routedDigest(key,digest,family,capability) === digest && !this.rollout.enroll(key, pointer.generation, taskId, family)) digest = pointer.previous;
      digest = this.routedDigest(key,digest,family,capability);
      this.db.prepare('INSERT INTO harness_pins VALUES (?,?,?,?)').run(taskId, scope.model, key, digest);
      const revision = parentTaskId && parent?.digest === digest ? this.pinnedRevision(parentTaskId) : digest &&
        this.db.prepare('SELECT revision FROM harness_revisions WHERE scope=? AND digest=?').get(key, digest)?.revision;
      if (digest && typeof revision === 'string') this.db.prepare('INSERT INTO harness_pin_revisions VALUES(?,?)').run(taskId, revision);
      return this.bundle(digest);
    });
  }

  pinnedRevision(task: string): string | undefined {
    return this.db.prepare('SELECT revision FROM harness_pin_revisions WHERE task=?').get(task)?.revision as string | undefined;
  }

  hasPlaybookRoutes(scope: HarnessWorkspaceScope) {
    return !!this.db.prepare('SELECT 1 FROM harness_playbook_routes WHERE scope=? LIMIT 1').get(scopeKey(scope));
  }

  private routedDigest(scope:string, digest:string|null, family:string, capability?:string): string|null {
    const seen = new Set<string>();
    while (digest) {
      if (seen.has(digest)) return null;
      seen.add(digest);
      const rule = this.db.prepare('SELECT family,capability,parent FROM harness_playbook_routes WHERE scope=? AND digest=?').get(scope,digest);
      if (!rule || (rule.family === family && rule.capability === capability)) return digest;
      digest = rule.parent as string|null;
    }
    return null;
  }

  samplingTask(task: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM harness_samples s JOIN harness_rollouts r USING(scope,generation) WHERE task=? AND passed IS NULL AND r.state='sampling'").get(task);
  }

  startMeasurement(task: string, before: number | null) {
    return this.rollout.startMeasurement(task, before);
  }

  invalidatePin(task: string, scope: HarnessWorkspaceScope, changed: boolean) {
    this.transact(() => {
      const key = scopeKey(scope);
      const pin = this.db.prepare('SELECT digest FROM harness_pins WHERE task=? AND scope=?').get(task, key);
      if (!pin?.digest) return;
      const pointer = this.current(scope);
      if (changed && pointer.digest === pin.digest) {
        const detail = 'Model weights changed. Workspace approval must be renewed for the new model.';
        this.rollout.stop(key, pointer.generation, detail);
        this.switchVersion(scope, pointer, null, detail, false);
      }
      this.db.prepare('UPDATE harness_pins SET digest=NULL WHERE task=?').run(task);
      this.db.prepare('DELETE FROM harness_pin_revisions WHERE task=?').run(task);
      this.db.prepare('DELETE FROM harness_samples WHERE task=? AND passed IS NULL').run(task);
    });
  }

  recordOutcome(task: string, scope: HarnessWorkspaceScope, outcome: CanaryOutcome): void {
    this.transact(() => {
      const regression = this.rollout.finish(task, outcome);
      if (!regression || regression.scope !== scopeKey(scope)) return;
      const pointer = this.current(scope);
      if (pointer.generation !== regression.generation || !pointer.canRollback) return;
      const reason = 'Automatic rollback because ' + regression.fault + ' in the matched Build tasks.';
      this.rollout.stop(regression.scope, pointer.generation, reason);
      this.bundle(pointer.previous);
      this.switchVersion(scope, pointer, pointer.previous, reason, false);
    });
  }
}

let versions: WorkspaceVersions | undefined;
export function getWorkspaceVersions(): WorkspaceVersions {
  return versions ??= new WorkspaceVersions(path.join(app.getPath('userData'), 'workspace-harness.sqlite'));
}
