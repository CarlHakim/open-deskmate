import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildRepeatGuard } from '../../../../src/main/opencode/build-repeat-guard';
import { describeRepeatedResult } from '../../../../src/main/opencode/tool-outcome';
import { wasBuildActionHeld } from '../../../../src/main/opencode/build-action-recovery';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'build-repeat-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it('holds a repeat with its quoted diagnostic while keeping different inputs, sessions and repaired attempts available', () => {
  const guard = buildRepeatGuard(dir);
  const input = { filePath: 'module.ts' };
  for (let i = 0; i < 3; i++) {
    const callID = String(i);
    guard.before('main', callID, 'read', input);
    guard.observe('main', { type: 'tool', callID, tool: 'read', state: { status: 'error', input, error: 'ENOENT module.ts API_KEY=private-token' } });
  }
  guard.userTurn('main', 'request-1');
  const held = () => guard.before('main', 'repeat', 'read', input);
  expect(held).toThrow(/Previous failure.*ENOENT module\.ts \[redacted\]/);
  expect(held).not.toThrow(/private-token/);
  expect(wasBuildActionHeld(dir, 'main', 'repeat')).toBe(true);
  guard.before('sibling', 'other-agent', 'read', input);
  guard.before('main', 'other-file', 'read', { filePath: 'alternate.ts' });
  guard.before('main', 'edit', 'edit', input);
  guard.observe('main', { type: 'tool', tool: 'edit', callID: 'edit', state: { status: 'completed', input, output: 'Created module.ts.' } });
  guard.before('main', 'after-repair', 'read', input);
});

it('points to a previously successful result and resets on a new user request', () => {
  const guard = buildRepeatGuard(dir);
  for (let i = 0; i < 3; i++) {
    guard.before('main', String(i), 'read', {});
    guard.userTurn('main', 'request-1');
    guard.observe('main', { type: 'tool', tool: 'read', callID: String(i), state: { status: 'completed', output: 'abc' } });
  }
  expect(() => guard.before('main', 'again', 'read', {})).toThrow('Reuse that result.');
  guard.userTurn('main', 'request-2');
  guard.before('main', 'new-request', 'read', {});
});

it('reports failed UI assertions, earlier effects, project diagnostics and native exit codes without quoting complete logs', () => {
  const ui = JSON.stringify({ steps: [
    { action: 'type', ok: true }, { action: 'expect_text', ok: false, detail: 'Text "1 filter active" was not found.' },
  ] });
  expect(describeRepeatedResult('build-runtime-tools_run_ui_interaction_test', ui, true)).toContain('Step 2 (expect_text) failed. Text "1 filter active" was not found. Earlier completed actions: type.');
  const checks = JSON.stringify([{ type: 'text', text: JSON.stringify({ checks: [{ kind: 'typecheck', status: 'failed', output: 'Compiler started\nindex.ts: error TS2322' }] }) }]);
  expect(describeRepeatedResult('build-runtime-tools_run_quality_checks', checks, true)).toBe('typecheck check failed. index.ts: error TS2322');
  expect(describeRepeatedResult('bash', 'starting\nmissing config file', true, 2)).toBe('Exit code 2. missing config file');
});
