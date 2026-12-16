import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeBuildTokenBudget, getBuildTokenBudget, getBuildTokenBudgetEnv, setBuildTokenBudget,
} from '@main/services/build-mode/token-budget';

const paths = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => paths.userData } }));

type Env = Record<string, string>;

function command(env: Env, path: string, requestId: string, tokens: number, cachedInput?: number) {
  return fetch(env.OPENDESKMATE_BUILD_BUDGET_URL + path, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.OPENDESKMATE_BUILD_BUDGET_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ requestId, tokens, cachedInput }),
  });
}

describe('Build task token allowance', () => {
  beforeEach(() => {
    paths.userData = mkdtempSync(join(tmpdir(), 'build-budget-'));
  });

  afterEach(() => {
    closeBuildTokenBudget();
    rmSync(paths.userData, { recursive: true, force: true });
  });

  it('raises once per needed step, persists increases, and atomically enforces the maximum across helpers', async () => {
    const env = await getBuildTokenBudgetEnv('auto');
    setBuildTokenBudget('auto', { mode: 'auto', limit: 100, increment: 100, maximum: 350 });
    expect((await command(env, '/reserve', 'first', 220)).status).toBe(200);
    expect(getBuildTokenBudget('auto')).toMatchObject({ limit: 300, reserved: 220 });
    const results = await Promise.all(['child','parent'].map(id => command(env, '/reserve', id, 100)));
    expect(results.map(r => r.status).sort()).toEqual([200,409]);
    closeBuildTokenBudget();
    expect(getBuildTokenBudget('auto')).toMatchObject({ limit: 350, reserved: 320, policy: { mode: 'auto', maximum: 350 },
      increases: [{ from: 300, to: 350 }, { from: 100, to: 300 }] });
    expect(() => setBuildTokenBudget('auto', { mode: 'auto', limit: 50, maximum: 1, increment: 0 })).toThrow();
  });

  it.each(['warn','unlimited'] as const)('keeps accounting and duplicate protection in %s mode', async mode => {
    const env = await getBuildTokenBudgetEnv(mode);
    setBuildTokenBudget(mode, { mode, limit: 5 });
    expect((await command(env, '/reserve', 'model', 7000)).status).toBe(200);
    expect((await command(env, '/reserve', 'model', 7000)).status).toBe(409);
    await command(env, '/settle', 'model', 120, 80);
    expect(getBuildTokenBudget(mode)).toMatchObject({ used: 120, reserved: 0, cachedInput: 80, policy: { mode } });
    setBuildTokenBudget(mode, 125);
    expect((await command(env, '/reserve', 'blocked', 6)).status).toBe(409);
  });

  it('grants only one concurrent request for the remaining allowance and settles once', async () => {
    const root = await getBuildTokenBudgetEnv('build-a', 20_000);
    const child = await getBuildTokenBudgetEnv('build-a');
    const attempts = await Promise.all([
      command(root, '/reserve', 'parent', 12_000), command(child, '/reserve', 'child', 12_000),
    ]);
    expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
    const id = attempts[0].ok ? 'parent' : 'child';
    expect(getBuildTokenBudget('build-a')).toEqual({ limit: 20_000, reserved: 12_000, remaining: 8_000, used: 0 });
    expect((await command(root, '/settle', id, 6_000)).status).toBe(200);
    expect((await command(child, '/settle', id, 6_000)).status).toBe(200);
    expect((await command(child, '/settle', id, 5_000)).status).toBe(409);
    expect((await command(child, '/reserve', id, 1_000)).status).toBe(409);
    expect(getBuildTokenBudget('build-a')).toEqual({ limit: 20_000, reserved: 0, remaining: 14_000, used: 6_000 });
  });

  it('retains unresolved reservations over restart and isolates unrelated task keys', async () => {
    const initial = await getBuildTokenBudgetEnv('build-a', 10_000);
    expect((await command(initial, '/reserve', 'in-flight', 8_000)).status).toBe(200);
    closeBuildTokenBudget();
    const resumed = await getBuildTokenBudgetEnv('build-a', 500_000);
    const other = await getBuildTokenBudgetEnv('build-b', 10_000);
    expect((await command(resumed, '/reserve', 'retry', 5_000)).status).toBe(409);
    expect((await command(other, '/settle', 'in-flight', 0)).status).toBe(404);
    expect((await command({ ...resumed, OPENDESKMATE_BUILD_BUDGET_KEY: initial.OPENDESKMATE_BUILD_BUDGET_KEY }, '/reserve', 'retry', 1)).status).toBe(403);
    expect(setBuildTokenBudget('build-a', 15_000)).toEqual({ limit: 15_000, reserved: 8_000, remaining: 7_000, used: 0 });
    expect((await command(resumed, '/reserve', 'retry', 5_000)).status).toBe(200);
    expect((await command(other, '/reserve', 'retry', 10_000)).status).toBe(200);
    expect((await command(resumed, '/reserve', 'negative', -5)).status).toBe(400);
    expect((await command(resumed, '/limit', 'bad', 900_000)).status).toBe(404);
  });

  it('upgrades a ledger and accepts one cached breakdown per settled request across restarts', async () => {
    const old = new DatabaseSync(join(paths.userData, 'build-token-budgets.sqlite'));
    old.exec(`
      CREATE TABLE build_budgets (
        scope TEXT PRIMARY KEY, allowance INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
        reserved INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE build_requests (
        scope TEXT NOT NULL, id TEXT NOT NULL, bound INTEGER NOT NULL, actual INTEGER,
        PRIMARY KEY (scope, id)
      );
      INSERT INTO build_budgets VALUES ('build-a', 1000, 43, 50);
      INSERT INTO build_requests VALUES ('build-a', 'old', 100, 43), ('build-a', 'pending', 50, NULL);
    `);
    old.close();

    const env = await getBuildTokenBudgetEnv('build-a');
    expect(getBuildTokenBudget('build-a')).toEqual({ limit: 1000, used: 43, reserved: 50, remaining: 907 });
    expect((await command(env, '/settle', 'old', 43, 44)).status).toBe(400);
    expect((await command(env, '/settle', 'old', 43, 30)).status).toBe(200);
    expect((await command(env, '/settle', 'old', 43)).status).toBe(200);
    expect((await command(env, '/settle', 'old', 43, 31)).status).toBe(409);
    expect((await command(env, '/settle', 'pending', 15, 5)).status).toBe(200);
    closeBuildTokenBudget();
    const reopened = await getBuildTokenBudgetEnv('build-a');
    expect((await command(reopened, '/settle', 'old', 43, 30)).status).toBe(200);
    expect(getBuildTokenBudget('build-a')).toEqual({ limit: 1000, used: 58, cachedInput: 35, reserved: 0, remaining: 942 });

    const uncached = await getBuildTokenBudgetEnv('uncached', 10);
    await command(uncached, '/reserve', 'new', 10);
    expect((await command(uncached, '/settle', 'new', 3, 0)).status).toBe(200);
    expect(getBuildTokenBudget('uncached')).toEqual({ limit: 10, used: 3, cachedInput: 0, reserved: 0, remaining: 7 });
  });
});
