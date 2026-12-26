const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');

// The PR checkout is GitHub's test merge. Compare with its first (base) parent
// so large PRs and renames are handled without the API's changed-file limit.
function scope(files) {
  const installerFiles = [
    '.github/workflows/windows-upgrade.yml',
    'apps/desktop/package.json',
    'apps/desktop/scripts/upgrade-chat-provider.cjs',
    'apps/desktop/scripts/package.cjs',
    'apps/desktop/scripts/after-pack.cjs',
    'apps/desktop/src/main/ipc/harness-lab-handlers.ts',
    'apps/desktop/src/renderer/components/build/HarnessLabPanel.tsx',
    'packages/shared/src/types/harness-lab.ts',
  ];
  const upgrade = files.some(file => installerFiles.includes(file)
    || file.startsWith('apps/desktop/src/main/services/harness-lab/')
    || /^apps\/desktop\/scripts\/[^/]*win[^/]*$/.test(file)
    || /^apps\/desktop\/__tests__\/unit\/scripts\/[^/]*upgrade[^/]*\.unit\.test\.ts$/.test(file));
  const desktop = upgrade || files.some(file =>
    /^(?:apps\/desktop\/|packages\/|\.github\/scripts\/)/.test(file)
    || ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.node-version', '.github/workflows/ci.yml'].includes(file));
  return { desktop, upgrade };
}

if (require.main === module) {
  const isPR = process.env.GITHUB_EVENT_NAME === 'pull_request';
  const checks = isPR ? scope(execFileSync('git', [
    'diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD',
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).split('\0')) : { desktop: true, upgrade: false };
  for (const [name, value] of Object.entries(checks)) {
    appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + '\n');
  }
}
module.exports = scope;
