import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { HarnessExperimentSeries } from '@accomplish/shared';

export interface SeriesRecord extends HarnessExperimentSeries {
  solver: string;
  appVersion: string;
  policy: string;
  consentUntil: number;
  baseline?: string;
  startingBaseline?: string;
  startingGeneration: number;
  workspaceGeneration?: number;
  grantDigest: string;
  modelRevision?: string;
  inflight?: string;
  attempted: string[];
}
interface DeploymentGrant { revision: string; generation: number; digest: string | null; expires: number; appVersion: string; policy: string }
export function seriesGrantDigest(rec: SeriesRecord, key: string, model: string) {
  return createHash('sha256').update(JSON.stringify([rec.id, key, model, rec.solver, rec.appVersion, rec.policy,
  rec.consentUntil, rec.startingBaseline, rec.startingGeneration, rec.maxTokens, rec.maxGenerations, rec.noGainLimit])).digest('hex');
}
export class ExperimentSeriesStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS experiment_series(id TEXT PRIMARY KEY, scope TEXT NOT NULL, model TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS experiment_series_scope ON experiment_series(scope,model);
      CREATE TABLE IF NOT EXISTS experiment_series_trials(series TEXT NOT NULL,trial TEXT NOT NULL,PRIMARY KEY(series,trial));
      CREATE TABLE IF NOT EXISTS series_deployment(scope TEXT, model TEXT, payload TEXT, PRIMARY KEY(scope,model));`);
    // No unattended spending on launch. Require an explicit resume against the saved reservations.
    db.prepare(`UPDATE experiment_series SET payload=json_set(payload,'$.state','paused','$.reason','The app closed. Review progress before resuming.')
      WHERE json_extract(payload,'$.state')='running'`).run();
  }
  latest(key: string, model: string): SeriesRecord | undefined {
    const row = this.db.prepare('SELECT payload FROM experiment_series WHERE scope=? AND model=? ORDER BY rowid DESC LIMIT 1').get(key, model);
    return row && JSON.parse(String(row.payload));
  }
  present(series: SeriesRecord): HarnessExperimentSeries {
    const { id, state, maxTokens, maxGenerations, noGainLimit, noGains, spent, reserved, reason, winner, steps } = series;
    return { id, state, maxTokens, maxGenerations, noGainLimit, noGains, spent, reserved, reason, winner, steps };
  }
  save(key: string, model: string, series: SeriesRecord) {
    this.db.prepare('INSERT INTO experiment_series VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')
      .run(series.id, key, model, JSON.stringify(series));
  }
  create(key: string, model: string, options: Pick<SeriesRecord, 'solver' | 'appVersion' | 'policy' | 'consentUntil' | 'baseline' | 'startingGeneration' | 'maxTokens' | 'noGainLimit' | 'maxGenerations'>) {
    const old = this.latest(key, model);
    if (old && ['running', 'paused'].includes(old.state)) throw new Error('Cancel or finish the existing series before preparing another.');
    const record: SeriesRecord = {
      ...options, id: randomUUID(), grantDigest: '', startingBaseline: options.baseline, state: 'prepared', attempted: [], steps: [], noGains: 0,
      spent: 0, reserved: 0, reason: 'Review the total allowance and stop conditions before starting.'
    };
    record.grantDigest = seriesGrantDigest(record, key, model);
    this.save(key, model, record);
    return record;
  }
  deployment(key: string, model: string): DeploymentGrant | undefined {
    const row = this.db.prepare('SELECT payload FROM series_deployment WHERE scope=? AND model=?').get(key, model);
    return row && JSON.parse(String(row.payload));
  }
  setDeployment(key: string, model: string, grant?: DeploymentGrant) {
    if (grant) this.db.prepare('INSERT OR REPLACE INTO series_deployment VALUES(?,?,?)').run(key, model, JSON.stringify(grant));
    else this.db.prepare('DELETE FROM series_deployment WHERE scope=? AND model=?').run(key, model);
  }
  revoke(key: string) {
    this.db.prepare('DELETE FROM series_deployment WHERE scope=?').run(key);
    this.db.prepare(`UPDATE experiment_series SET payload=json_set(payload,'$.state','cancelled','$.reason','Workspace consent was revoked.')
      WHERE scope=? AND json_extract(payload,'$.state') IN ('prepared','running','paused')`).run(key);
  }
}
