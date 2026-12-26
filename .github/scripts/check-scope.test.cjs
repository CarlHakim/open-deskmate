const assert = require('node:assert/strict');
const scope = require('./check-scope.cjs');
assert.deepEqual(scope(['README.md', 'docs/_build/build.mjs']), { desktop: false, upgrade: false });
for (const path of ['pnpm-lock.yaml', 'apps/desktop/src/main/index.ts', 'packages/shared/src/types/task.ts']) {
  assert.deepEqual(scope([path, 'README.md']), { desktop: true, upgrade: false });
}
for (const path of ['apps/desktop/package.json', 'apps/desktop/scripts/build-windows-release.cjs',
  'apps/desktop/src/main/services/harness-lab/session.ts', '.github/workflows/windows-upgrade.yml']) {
  assert.deepEqual(scope([path]), { desktop: true, upgrade: true });
}
