import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

interface Transition {
  action: string;
  actor: 'workspace user' | 'trial controller';
  parentRevision: string | null;
  policyDigest: string;
  evidenceDigest: string | null;
  trialId: string | null;
  candidateDigest: string | null;
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export class TrialAudit {
  constructor(private readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS lab_audit(scope TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(scope,seq));' +
      'CREATE TABLE IF NOT EXISTS lab_audit_heads(scope TEXT PRIMARY KEY, seq INTEGER NOT NULL, digest TEXT NOT NULL);');
  }
  append(scope: string, event: Transition) {
    const externalTransaction = this.db.isTransaction;
    if (!externalTransaction) this.db.exec('BEGIN IMMEDIATE');
    try {
      const last = this.db.prepare('SELECT seq,digest FROM lab_audit_heads WHERE scope=?').get(scope);
      const seq = Number(last?.seq ?? 0) + 1;
      const body = JSON.stringify({ scope, seq, previous: last?.digest ?? null, time: new Date().toISOString(), ...event });
      const digest = hash(body);
      this.db.prepare('INSERT INTO lab_audit VALUES(?,?,?,?)').run(scope, seq, body, digest);
      this.db.prepare('INSERT OR REPLACE INTO lab_audit_heads VALUES(?,?,?)').run(scope, seq, digest);
      if (!externalTransaction) this.db.exec('COMMIT');
    } catch (error) {
      if (!externalTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  exportVerified(scope: string): string {
    const rows = this.db.prepare('SELECT seq,body,digest FROM lab_audit WHERE scope=? ORDER BY seq').iterate(scope);
    const events: Array<{ body: string; digest: string }> = [];
    let previous: string | null = null;
    for (const row of rows) {
      const body = String(row.body);
      const data = JSON.parse(body);
      if (row.seq !== events.length + 1 || data.seq !== row.seq || data.scope !== scope || data.previous !== previous || hash(body) !== row.digest)
        throw new Error('Audit verification failed: a transition is missing or changed.');
      previous = String(row.digest);
      events.push({ body, digest: previous });
    }
    const head = this.db.prepare('SELECT seq,digest FROM lab_audit_heads WHERE scope=?').get(scope);
    if (Number(head?.seq ?? 0) !== events.length || (head?.digest ?? null) !== previous)
      throw new Error('Audit verification failed: the last transition does not match the recorded head.');
    return JSON.stringify({ schema: 1, algorithm: 'SHA-256 of each UTF-8 body, chained through previous', head: previous, events }, null, 2);
  }
}
