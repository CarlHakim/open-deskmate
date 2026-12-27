import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const docs = fileURLToPath(new URL('../', import.meta.url));
const site = join(docs, '_site');
const [mode, ...args] = process.argv.slice(2);
if (![undefined, '--release', '--publish'].includes(mode)) throw Error('Unexpected refresh option');
const version = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')).version;
const tag = 'v' + version('../../apps/desktop/package.json');
const env = { ...process.env };
delete env.RELEASES_FILE;
delete env.EXPECTED_WINDOWS_TAG;
if (mode) {
  if (tag !== 'v' + version('../../package.json')) throw Error('Root and desktop versions differ');
  env.EXPECTED_WINDOWS_TAG = tag;
}
if (mode === '--publish') {
  if (args[0] !== tag || args.some((a) => /^(-R|--repo|--draft|--verify-tag)/.test(a) || a === '-d')) {
    throw Error('Supply ' + tag + ' and gh release create arguments for a public release in this repository');
  }
  for (const kind of ['installer', 'portable']) {
    const name = 'OpenDeskmate-' + tag.slice(1) + '-win-x64-' + kind + '.exe';
    if (!args.some((arg) => basename(arg) === name && existsSync(arg))) throw Error('Missing ' + name);
  }
}
execSync('npm ci --ignore-scripts --no-audit --no-fund', { cwd, stdio: 'inherit' });
if (mode === '--publish') {
  execFileSync('gh', ['release', 'create', '--repo', 'CarlHakim/open-deskmate', '--verify-tag', ...args],
    { cwd: join(docs, '..'), stdio: 'inherit' });
  console.log('Published', tag, 'on GitHub. If verification fails, retry with pnpm release:verify.');
}
const stage = mkdtempSync(join(docs, '.preview-'));
const previous = join(stage, 'previous');
env.ODM_SITE_STAGE = stage;
try {
  for (const script of ['build.mjs', 'check.mjs']) {
    execFileSync(process.execPath, [script], { cwd, env, stdio: 'inherit' });
  }
  if (existsSync(site)) renameSync(site, previous);
  try {
    renameSync(join(stage, 'site'), site);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, site);
    throw error;
  }
  if (existsSync(previous)) rmSync(previous, { recursive: true, force: true });
} finally {
  if (!existsSync(previous)) rmSync(stage, { recursive: true, force: true });
}
