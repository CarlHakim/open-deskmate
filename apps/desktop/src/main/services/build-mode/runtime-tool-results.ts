import { stripVTControlCharacters } from 'node:util';
import type { BuildGitSummary, BuildQualityCheckRun, BuildRuntimeToolStatus, BuildSessionSnapshot } from '@accomplish/shared';

export function runtimeToolSnapshot(snapshot: BuildSessionSnapshot): BuildRuntimeToolStatus['snapshot'] {
  const { agentId, workspaceRoot, workspaceRelativePath, detection, runtime } = snapshot;
  return {
    agentId, workspaceRoot, workspaceRelativePath,
    detection: { projectType: detection.projectType, runtimeAdapterId: detection.runtimeAdapterId,
      previewStrategy: detection.previewStrategy, packageManager: detection.packageManager },
    runtime: {
      status: runtime.status, mode: runtime.mode, buildStatus: runtime.buildStatus, pid: runtime.pid,
      port: runtime.port, previewUrl: runtime.previewUrl, activeCommand: runtime.activeCommand?.slice(0, 512),
      startedAt: runtime.startedAt, stoppedAt: runtime.stoppedAt, restartCount: runtime.restartCount,
      crashCount: runtime.crashCount, autoRestart: runtime.autoRestart, healthy: runtime.healthy,
      lastExitCode: runtime.lastExitCode, lastExitSignal: runtime.lastExitSignal, lastHealthCheckAt: runtime.lastHealthCheckAt,
      healthMessage: runtime.healthMessage?.slice(0, 300), lastError: runtime.lastError?.slice(0, 600),
    },
  };
}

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
