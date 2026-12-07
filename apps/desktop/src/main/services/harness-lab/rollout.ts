import type { DatabaseSync } from 'node:sqlite';

// Each candidate task is compared with one ordinary task of the same family
// using the previously active version. Trials never trigger extra model calls.
const sampleSize = 3;
export const canaryPolicy = 'Compare three pairs of Build tasks with matching output types. Use the previous version for other tasks until the comparison finishes. Restore it if two pairs regress on deliverables, or all three double in time or tokens (at least 10 seconds or 1,024 tokens extra per task).';
export type CanaryOutcome = { passed: boolean; elapsedMs: number; tokens?: number };

export class HarnessRollout {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS harness_rollouts (scope TEXT, generation INTEGER, state TEXT NOT NULL, detail TEXT NOT NULL, PRIMARY KEY(scope,generation));
      CREATE TABLE IF NOT EXISTS harness_samples (task TEXT PRIMARY KEY, scope TEXT NOT NULL, generation INTEGER NOT NULL,
        family TEXT NOT NULL, arm TEXT NOT NULL, passed INTEGER, elapsed INTEGER, tokens INTEGER);
      CREATE INDEX IF NOT EXISTS harness_sample_scope ON harness_samples(scope,generation);
    `);
    const columns = db.prepare('PRAGMA table_info(harness_samples)').all();
    for (const name of ['began', 'spent_before']) {
      if (!columns.some(column => column.name === name)) db.exec('ALTER TABLE harness_samples ADD COLUMN ' + name + ' INTEGER');
    }
  }
  startMeasurement(task: string, before: number | null) {
    this.db.prepare('UPDATE harness_samples SET began=?, spent_before=? WHERE task=? AND began IS NULL').run(Date.now(), before, task);
    const row = this.db.prepare('SELECT began,spent_before FROM harness_samples WHERE task=?').get(task);
    return row && { began: Number(row.began), before: typeof row.spent_before === 'number' ? row.spent_before : undefined };
  }
  start(scope: string, generation: number) {
    this.db.prepare("INSERT INTO harness_rollouts VALUES(?,?,'sampling',?)").run(scope, generation, canaryPolicy);
  }
  detail(scope: string): string | undefined {
    return this.db.prepare('SELECT detail FROM harness_rollouts WHERE scope=? ORDER BY generation DESC LIMIT 1').get(scope)?.detail as string | undefined;
  }
  stop(scope: string, generation: number, detail: string) {
    this.db.prepare("UPDATE harness_rollouts SET state='stopped', detail=? WHERE scope=? AND generation=?").run(detail, scope, generation);
  }
  enroll(scope: string, generation: number, task: string, family: string): boolean {
    const state = this.db.prepare('SELECT state FROM harness_rollouts WHERE scope=? AND generation=?').get(scope, generation)?.state;
    if (state !== 'sampling') return state !== 'stopped';
    if (!family) return false;
    const rows = this.db.prepare('SELECT family,arm FROM harness_samples WHERE scope=? AND generation=?').all(scope, generation);
    const candidates = rows.filter(row => row.arm === 'candidate');
    const needControl = candidates.filter(row => row.family === family).length > rows.filter(row => row.family === family && row.arm === 'control').length;
    if (!needControl && candidates.length >= sampleSize) return false;
    this.db.prepare('INSERT INTO harness_samples(task,scope,generation,family,arm) VALUES(?,?,?,?,?)')
      .run(task, scope, generation, family, needControl ? 'control' : 'candidate');
    return !needControl;
  }
  /** Called after the task verifier, in the same transaction as any pointer rollback. */
  finish(task: string, result: CanaryOutcome): { scope: string; generation: number; fault: string } | undefined {
    const sample = this.db.prepare('SELECT scope,generation FROM harness_samples WHERE task=? AND passed IS NULL').get(task);
    if (!sample) return;
    const scope = String(sample.scope), generation = Number(sample.generation);
    if (this.db.prepare('SELECT state FROM harness_rollouts WHERE scope=? AND generation=?').get(scope, generation)?.state !== 'sampling') return;
    this.db.prepare('UPDATE harness_samples SET passed=?, elapsed=?, tokens=? WHERE task=?')
      .run(Number(result.passed), Math.max(0, Math.round(result.elapsedMs)), result.tokens ?? null, task);
    const rows = this.db.prepare('SELECT * FROM harness_samples WHERE scope=? AND generation=? ORDER BY rowid').all(scope, generation);
    if (rows.length !== 2 * sampleSize || rows.some(row => row.passed === null)) return;
    const controls = rows.filter(row => row.arm === 'control');
    let errors = 0, slow = 0, costly = 0;
    for (const candidate of rows.filter(row => row.arm === 'candidate')) {
      const ix = controls.findIndex(control => control.family === candidate.family);
      if (ix < 0) return;
      const [control] = controls.splice(ix, 1);
      if (!candidate.passed && control.passed) errors++;
      if (Number(candidate.elapsed) >= Math.max(2 * Number(control.elapsed), Number(control.elapsed) + 10_000)) slow++;
      if (candidate.tokens !== null && control.tokens !== null && Number(candidate.tokens) >=
        Math.max(2 * Number(control.tokens), Number(control.tokens) + 1024)) costly++;
    }
    const fault = errors >= 2 ? 'required deliverables failed' : slow === sampleSize ? 'elapsed time doubled' :
      costly === sampleSize ? 'token usage doubled' : undefined;
    if (fault) return { scope, generation, fault };
    this.db.prepare("UPDATE harness_rollouts SET state='passed', detail=? WHERE scope=? AND generation=?")
      .run('Three matched task pairs completed within the rollout thresholds.', scope, generation);
  }
}
