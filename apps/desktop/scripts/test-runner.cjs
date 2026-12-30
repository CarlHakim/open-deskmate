const { spawn } = require('node:child_process');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

async function run([tool, ...args]) {
  const packages = { vitest: 'vitest', playwright: '@playwright/test' };
  if (Object.hasOwn(packages, tool)) {
    const manifest = require.resolve(packages[tool] + '/package.json');
    args.unshift(path.resolve(path.dirname(manifest), require(manifest).bin[tool]));
  } else if (tool !== 'node' && tool !== 'scratch') {
    throw new Error('Expected vitest, playwright, node or scratch');
  }

  // Never sweep shared temp paths or the checkout. Concurrent runs own separate trees.
  // Windows runners can supply an 8.3 alias for TEMP. Web project access
  // deliberately rejects aliases, so create fixtures under the full path.
  const base = process.platform === 'win32' ? await realpath(tmpdir()) : tmpdir();
  const dir = await mkdtemp(path.join(base, 'odm-test-'));
  try {
    const env = {
      ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir,
      ODM_TEST_DIR: dir, ODM_TEST_CWD: process.cwd(),
    };
    const child = spawn(process.execPath, args, {
      cwd: tool === 'scratch' ? dir : process.cwd(),
      env, stdio: 'inherit',
    });
    const interrupt = () => child.kill('SIGINT');
    const terminate = () => child.kill('SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    try {
      process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', code => resolve(code ?? 1));
      });
    } finally {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error('[test-runner]', error);
  process.exitCode ||= 1;
});
