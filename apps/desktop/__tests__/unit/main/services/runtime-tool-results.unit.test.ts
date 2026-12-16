import { describe, expect, it } from 'vitest';
import type { BuildGitSummary, BuildQualityCheckRun, BuildSessionSnapshot } from '@accomplish/shared';
import { gitToolResult, qualityToolResult, runtimeToolSnapshot } from '../../../../src/main/services/build-mode/runtime-tool-results';
import { observedToolOutcome } from '../../../../src/main/opencode/tool-outcome';

describe('Build runtime tool responses', () => {
  it('keeps large preview restart results readable and verifiable by the runner', () => {
    const verbose = 'diagnostics and preset details\n'.repeat(1200);
    const snapshot = { workspaceRoot: 'C:\\site', detection: { projectType: 'nextjs', evidence: [verbose] },
      runtime: { status: 'running', healthy: true, lastError: verbose, suggestedRepairPrompt: verbose } } as BuildSessionSnapshot;
    const output = JSON.stringify({ ok: true, snapshot: runtimeToolSnapshot(snapshot) });
    expect(Buffer.byteLength(output)).toBeLessThan(2048);
    expect(observedToolOutcome({ status: 'completed', output }, 'build-runtime-tools_restart_runtime').status).toBe('completed');
    expect(snapshot.runtime.suggestedRepairPrompt).toBe(verbose);
  });
  it('uses Git short status for every file and preserves conflicts and warnings', () => {
    const summary = {
      available: true, isRepository: true, branch: 'main', conflictedCount: 1,
      nextAction: { warnings: ['Resolve conflicts before committing.'] },
      files: [' M', 'MM', 'UU', '??'].map(([indexStatus, workingTreeStatus], i) => ({
        indexStatus, workingTreeStatus, relativePath: `file ${i}.ts`, addedLines: 5, deletedLines: 1,
      })),
    } as BuildGitSummary;
    expect(gitToolResult(summary)).toMatchObject({
      branch: 'main', conflictedCount: 1, nextAction: summary.nextAction,
      files: [' M file 0.ts', 'MM file 1.ts', 'UU file 2.ts', '?? file 3.ts'],
    });
    expect(gitToolResult(summary, true)).toBe(summary);
    expect(summary.files[0].addedLines).toBe(5);
    const unavailable = { ...summary, available: false, git: { available: false, error: 'Git unavailable' } };
    expect(gitToolResult(unavailable)).toBe(unavailable);
  });

  it('retains warnings, skipped tests, totals, and failure diagnostics without terminal color codes', () => {
    const output = [
      '\u001b[32m✓ lib/a.test.ts (3 tests) 45ms\u001b[39m',
      '✓ lib/b.test.ts (3 tests | 2 skipped) 17ms',
      'Warning: mock is deprecated',
      'Test Files  2 passed (2)',
    ].join('\n');
    const run: BuildQualityCheckRun = {
      id: 'run', agentId: 'agent', workspaceRoot: '/work', workspaceRelativePath: '.',
      status: 'failed', startedAt: '2026-01-01',
      checks: [
        { kind: 'test', status: 'success', summary: 'Passed', label: 'Test', output },
        { kind: 'lint', status: 'failed', summary: 'Failed', label: 'Lint', exitCode: 1,
          output: '\u001b[31mfile.ts:10: Unexpected token\u001b[39m', artifactPath: '/logs/lint.txt' },
      ],
    };
    const result = qualityToolResult(run);
    expect(result.status).toBe('failed');
    expect(result.checks[0].output).toBe(output.slice(output.indexOf('\n') + 1));
    expect(result.checks[1]).toMatchObject({
      exitCode: 1, output: 'file.ts:10: Unexpected token', artifactPath: '/logs/lint.txt',
    });
    expect(qualityToolResult(run, true)).toBe(run);
    expect(run.checks[0].output).toBe(output);
    run.checks[0].status = 'failed';
    expect(qualityToolResult(run).checks[0].output).toContain('lib/a.test.ts');
    run.checks[0].status = 'success';
    run.checks[0].output = '✓ lib/a.test.ts (3 tests) 45ms';
    expect(qualityToolResult(run).checks[0].output).toBe(run.checks[0].output);
  });
});
