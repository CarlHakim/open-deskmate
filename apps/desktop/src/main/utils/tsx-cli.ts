import { existsSync } from 'node:fs';
import path from 'node:path';

// Different bundled skills can have different tsx entry points.
export function resolveTsxCli(skill: string): string | null {
  const dist = path.join(skill, 'node_modules', 'tsx', 'dist');
  for (const file of ['cli.mjs', 'cli.cjs', 'cli.js']) {
    const candidate = path.join(dist, file);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function requireTsxCli(skill: string): string {
  const cli = resolveTsxCli(skill);
  if (!cli) throw new Error('Missing local tsx runtime for ' + path.basename(skill));
  return cli;
}
