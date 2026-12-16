import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildActionRecovery, hasLegacyBuildEffect, loadBuildRecoveryState,
  recordBuildShellOutcome, recoveryCheckKey,
} from '../../../../src/main/opencode/build-action-recovery';

const setupPath = '$env:PATH="$env:NODE_BIN_PATH;$env:PATH"; ';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const session = 'native-session';
const cwd = 'C:\\work\\project';
const check = (command: string) => ({ command, workdir: cwd });
const failed = { status: 'completed', exitCode: 1 } as const;

describe('Windows Build check recovery', () => {
  let directory: string;
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'win-check-recovery-')); });
  afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

  function oldFailure(call: string, command: string) {
    const dir = path.join(directory, 'action-recovery', hash(session));
    const id = hash(JSON.stringify([session, call]));
    const raw = hash(JSON.stringify([command, cwd]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'admitted-' + id), '\n' + raw);
    fs.writeFileSync(path.join(dir, 'effect-' + id), '');
    return { dir, id };
  }

  it('identifies a package check independently of the bundled Node PATH setup and displayed line count', () => {
    const plain = recoveryCheckKey(check('npm test'));
    expect(plain).toEqual(hash(JSON.stringify([['npm', 'test'], cwd])));
    for (const command of [
      setupPath + 'npm test 2>&1 | Select-Object -Last 35',
      'npm test 2>&1 | Select-Object -Last 30',
      'npm test|select-object -last 30',
      '$Env:Path = "$env:NODE_BIN_PATH;$env:Path"; npm test',
    ]) expect(recoveryCheckKey(check(command))).toBe(plain);
    expect(recoveryCheckKey(check(setupPath + 'npm run typecheck 2>&1 | Select-Object -Last 40'))).not.toEqual(plain);
    expect(recoveryCheckKey({ ...check('npm test'), workdir: 'C:\\work' })).not.toEqual(plain);
  });

  it('rejects other setup, pipeline stages, exit overrides, chained commands and different redirection', () => {
    for (const command of [
      '$env:PATH="C:\\tools;$env:PATH"; npm test', setupPath + 'npm test; npm publish',
      'npm test 2>&1 | Select-Object -Last 35; exit 0',
      'npm test 2>&1 | Select-Object -Last 35 | Do-Something',
      'npm test | Select-Object -Last (Get-Count)', 'npm test 2> output.txt',
      'npm test\nnpm run deploy', 'npm test; exit $LASTEXITCODE',
    ]) expect(recoveryCheckKey(check(command))).toBeUndefined();
  });

  it('honors a v0.6.6 repair after replay of both original exits and permits exactly one rerun of each check', () => {
    const tests = setupPath + 'npm test 2>&1 | Select-Object -Last 35';
    const types = setupPath + 'npm run typecheck 2>&1 | Select-Object -Last 40';
    const first = oldFailure('test', tests);
    const second = oldFailure('types', types);
    const ids = [first.id, second.id].sort();
    fs.writeFileSync(path.join(first.dir, 'repaired-' + hash(JSON.stringify(ids))), '');

    expect(hasLegacyBuildEffect(directory, session, 'test')).toBe(true);
    expect(hasLegacyBuildEffect(directory, session, 'never-executed')).toBe(false);
    const guard = buildActionRecovery(directory, directory, () => undefined);
    const retry = check(tests.replace('-Last 35', '-Last 30'));
    expect(() => guard.before(session, 'premature', 'bash', retry)).toThrow('held');
    recordBuildShellOutcome(directory, session, 'test', 'bash', check(tests), { status: 'error' });
    expect(loadBuildRecoveryState(directory, session).ambiguous).toEqual(ids);

    recordBuildShellOutcome(directory, session, 'test', 'bash', check(tests), failed);
    recordBuildShellOutcome(directory, session, 'types', 'bash', check(types), failed);
    expect(hasLegacyBuildEffect(directory, session, 'test')).toBe(false);
    expect(loadBuildRecoveryState(directory, session).ambiguous).toEqual([]);
    guard.before(session, 'retry-tests', 'bash', retry);
    expect(() => guard.before(session, 'duplicate', 'bash', retry)).toThrow('held');
    guard.after(session, 'retry-tests', 'bash', { metadata: { exit: 0 } });
    guard.before(session, 'retry-types', 'bash', check(types));
    guard.after(session, 'retry-types', 'bash', { metadata: { exit: 0 } });
    expect(loadBuildRecoveryState(directory, session)).toEqual({ ambiguous: [], failedChecks: [] });
  });

  it('preserves an unmatched old effect even when the reported command would have the same check key', () => {
    const command = setupPath + 'npm test 2>&1 | Select-Object -Last 35';
    oldFailure('original', command);
    recordBuildShellOutcome(directory, session, 'original', 'bash', check('npm test'), failed);
    expect(hasLegacyBuildEffect(directory, session, 'original')).toBe(true);
    expect(loadBuildRecoveryState(directory, session).failedChecks).toEqual([]);
  });
});
