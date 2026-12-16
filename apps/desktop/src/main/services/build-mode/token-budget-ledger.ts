import { DatabaseSync } from 'node:sqlite';
import { validBuildBudget, type BuildBudgetPolicy, type BuildTokenBudgetStatus } from '@accomplish/shared';

export class BuildBudgetError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function assertTokens(value: number, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new BuildBudgetError('Invalid token count.', 400);
  }
}

/** One row per real model request, including requests still in flight at shutdown. */
export class BuildTokenBudgetLedger {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS build_budgets (
        scope TEXT PRIMARY KEY, allowance INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
        reserved INTEGER NOT NULL DEFAULT 0, cached_input INTEGER
      );
      CREATE TABLE IF NOT EXISTS build_policies (scope TEXT PRIMARY KEY, policy TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS build_increases (
        scope TEXT NOT NULL, seq INTEGER PRIMARY KEY, stamp TEXT NOT NULL, previous INTEGER NOT NULL, next INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS increases_scope ON build_increases(scope, seq);
      CREATE TABLE IF NOT EXISTS build_requests (
        scope TEXT NOT NULL, id TEXT NOT NULL, bound INTEGER NOT NULL, actual INTEGER, cached_input INTEGER,
        PRIMARY KEY (scope, id)
      );
    `);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of ['build_budgets', 'build_requests']) {
        const columns = this.db.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.some(column => column.name === 'cached_input')) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN cached_input INTEGER`);
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  initialize(scope: string, limit: number): void {
    if (typeof scope !== 'string' || scope.length === 0 || scope.length > 512) {
      throw new BuildBudgetError('Invalid Build task.', 400);
    }
    assertTokens(limit, 1);
    this.db.prepare('INSERT OR IGNORE INTO build_budgets (scope, allowance) VALUES (?, ?)').run(scope, limit);
  }

  snapshot(scope: string): BuildTokenBudgetStatus {
    const row = this.db.prepare('SELECT allowance, used, reserved, cached_input FROM build_budgets WHERE scope = ?')
      .get(scope);
    if (!row) throw new BuildBudgetError('Unknown Build task.', 404);
    const limit = Number(row.allowance);
    const used = Number(row.used);
    const reserved = Number(row.reserved);
    const saved = this.db.prepare('SELECT policy FROM build_policies WHERE scope = ?').get(scope);
    const policy = saved && { ...JSON.parse(String(saved.policy)), limit } as BuildBudgetPolicy;
    const increases = this.db.prepare('SELECT stamp, previous, next FROM build_increases WHERE scope = ? ORDER BY seq DESC LIMIT 50')
      .all(scope).map(item => ({ at: String(item.stamp), from: Number(item.previous), to: Number(item.next) }));
    return {
      ...(policy && { policy }),
      ...(increases.length ? { increases } : {}),
      limit, used, reserved, remaining: Math.max(0, limit - used - reserved),
      ...(row.cached_input === null ? {} : { cachedInput: Number(row.cached_input) }),
    };
  }

  setLimit(scope: string, value: number | BuildBudgetPolicy): BuildTokenBudgetStatus {
    const policy: BuildBudgetPolicy = typeof value === 'number' ? { mode: 'fixed', limit: value } : value;
    if (!validBuildBudget(policy)) throw new BuildBudgetError('Invalid Build token limit or automatic increase.', 400);
    return this.update(scope, () => {
      this.db.prepare('UPDATE build_budgets SET allowance = ? WHERE scope = ?').run(policy.limit, scope);
      if (typeof value === 'number') this.db.prepare('DELETE FROM build_policies WHERE scope = ?').run(scope);
      else this.db.prepare('INSERT OR REPLACE INTO build_policies VALUES (?, ?)').run(scope, JSON.stringify(policy));
    });
  }

  reserve(scope: string, requestId: string, bound: number): BuildTokenBudgetStatus {
    assertTokens(bound, 1);
    return this.update(scope, () => {
      const { remaining, limit, used, reserved, policy } = this.snapshot(scope);
      const required = used + reserved + bound;
      assertTokens(required, 1);
      if (bound > remaining && policy?.mode === 'auto' && required <= policy.maximum!) {
        const next = Math.min(policy.maximum!, limit + Math.ceil((required - limit) / policy.increment!) * policy.increment!);
        this.db.prepare('UPDATE build_budgets SET allowance = ? WHERE scope = ?').run(next, scope);
        this.db.prepare('INSERT INTO build_increases (scope,stamp,previous,next) VALUES (?,?,?,?)')
          .run(scope, new Date().toISOString(), limit, next);
      } else if (bound > remaining && policy?.mode !== 'warn' && policy?.mode !== 'unlimited') {
        throw new BuildBudgetError(`Build paused. The next request needs up to ${bound.toLocaleString('en-US')} tokens, with ${remaining.toLocaleString('en-US')} available. Raise the task limit to resume.`, 409);
      }
      const inserted = this.db.prepare('INSERT OR IGNORE INTO build_requests (scope, id, bound) VALUES (?, ?, ?)')
        .run(scope, requestId, bound);
      // A repeated grant could authorize a second outbound request for the same reservation.
      if (!inserted.changes) throw new BuildBudgetError('Request ID has already been used.', 409);
      this.db.prepare('UPDATE build_budgets SET reserved = reserved + ? WHERE scope = ?').run(bound, scope);
    });
  }

  settle(scope: string, requestId: string, actual: number, cachedInput?: number): BuildTokenBudgetStatus {
    assertTokens(actual, 0);
    if (cachedInput !== undefined) {
      assertTokens(cachedInput, 0);
      if (cachedInput > actual) throw new BuildBudgetError('Cached input exceeds total usage.', 400);
    }
    return this.update(scope, () => {
      const request = this.db.prepare('SELECT bound, actual, cached_input FROM build_requests WHERE scope = ? AND id = ?')
        .get(scope, requestId);
      if (!request) throw new BuildBudgetError('Unknown Build request.', 404);
      if (request.actual !== null && request.actual !== actual) throw new BuildBudgetError('Request usage already settled.', 409);
      if (cachedInput !== undefined && request.cached_input !== null && request.cached_input !== cachedInput) {
        throw new BuildBudgetError('Cached input already settled.', 409);
      }
      if (request.actual === null) {
        this.db.prepare('UPDATE build_requests SET actual = ? WHERE scope = ? AND id = ?').run(actual, scope, requestId);
        this.db.prepare('UPDATE build_budgets SET used = used + ?, reserved = reserved - ? WHERE scope = ?')
          .run(actual, request.bound, scope);
      }
      if (cachedInput !== undefined && request.cached_input === null) {
        this.db.prepare('UPDATE build_requests SET cached_input = ? WHERE scope = ? AND id = ?').run(cachedInput, scope, requestId);
        this.db.prepare('UPDATE build_budgets SET cached_input = COALESCE(cached_input, 0) + ? WHERE scope = ?')
          .run(cachedInput, scope);
      }
    });
  }

  private update(scope: string, apply: () => void): BuildTokenBudgetStatus {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      apply();
      const result = this.snapshot(scope);
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
