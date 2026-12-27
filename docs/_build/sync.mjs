import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const run = (...args) => execFileSync('git', args, { cwd, stdio: 'inherit' });
const read = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
run('status', '-sb', '-uall');
run('branch', '-vv');
if (read('branch', '--show-current') !== 'main') throw Error('Switch to main before running sync:main');
run('fetch', 'origin', '--tags');
const [ahead, behind] = read('rev-list', '--left-right', '--count', 'HEAD...origin/main').split(/\s+/).map(Number);
console.log('Local main is %d ahead and %d behind origin/main', ahead, behind);
if (behind) {
  run('log', '--oneline', 'HEAD..origin/main');
  run('diff', '--name-status', 'HEAD...origin/main');
  if (ahead) throw Error('Main has diverged. Review the commits before synchronising.');
  run('merge', '--ff-only', '--no-overwrite-ignore', 'origin/main');
  run('status', '-sb', '-uall');
}
// New release assets can appear even if main has not moved.
execFileSync(process.execPath, ['docs/_build/refresh.mjs'], { cwd, stdio: 'inherit' });
