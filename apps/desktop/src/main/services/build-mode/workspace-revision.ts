import { spawnSync } from 'node:child_process';

/** A committed, clean worktree is a reproducible identity for a project-wide test. */
export function cleanWorkspaceRevision(cwd: string): string | undefined {
  const options = { encoding: 'utf8' as const, windowsHide: true, timeout: 2500, maxBuffer: 128_000 };
  const status = spawnSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', '--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal'], options);
  if (status.status !== 0 || status.stdout?.trim()) return;
  const head = spawnSync('git', ['-C', cwd, 'rev-parse', '--verify', 'HEAD'], options);
  const revision = head.stdout?.trim();
  return head.status === 0 && /^[a-f0-9]{40,64}$/.test(revision) ? revision : undefined;
}
