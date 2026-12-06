import { stripVTControlCharacters } from 'node:util';
import type { BuildGitSummary, BuildQualityCheckRun } from '@accomplish/shared';

// Project only the response sent to the model. UI snapshots and stored runs stay intact.
export function gitToolResult(summary: BuildGitSummary, detailed = false) {
  if (detailed || !summary.available || !summary.isRepository) return summary;
  return {
    available: true,
    isRepository: true,
    branch: summary.branch,
    shortCommit: summary.shortCommit,
    upstream: summary.upstream,
    syncStatus: summary.syncStatus,
    syncDetail: summary.syncDetail,
    ahead: summary.ahead,
    behind: summary.behind,
    dirty: summary.dirty,
    changedFileCount: summary.changedFileCount,
    stagedCount: summary.stagedCount,
    unstagedCount: summary.unstagedCount,
    untrackedCount: summary.untrackedCount,
    conflictedCount: summary.conflictedCount,
    totalAddedLines: summary.totalAddedLines,
    totalDeletedLines: summary.totalDeletedLines,
    nextAction: summary.nextAction,
    // Git short status carries both staged and unstaged changes, even for the same file.
    files: summary.files.map(file => `${file.indexStatus}${file.workingTreeStatus} ${file.relativePath}`),
  };
}

export function qualityToolResult(run: BuildQualityCheckRun, detailed = false) {
  if (detailed) return run;
  return {
    status: run.status,
    checks: run.checks.map(check => {
      let output = check.output && stripVTControlCharacters(check.output);
      // Only collapse known passing Vitest file rows when the aggregate is present.
      // Keep failures, skipped tests, warnings, and unknown report formats.
      if (check.kind === 'test' && check.status === 'success' && output && /^\s*Test Files\s+\d+ passed/m.test(output)) {
        output = output.split('\n')
          .filter(line => !/^\s*✓ .+ \(\d+ tests?\) \d+ms\s*$/.test(line))
          .join('\n');
      }
      return {
        kind: check.kind,
        status: check.status,
        command: check.command,
        exitCode: check.exitCode,
        summary: check.summary,
        artifactPath: check.artifactPath,
        output,
      };
    }),
  };
}
