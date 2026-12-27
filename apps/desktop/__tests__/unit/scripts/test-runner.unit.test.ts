import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const runner = fileURLToPath(new URL('../../../scripts/test-runner.cjs', import.meta.url));

it.each([0, 7])('removes only the run directory and returns status %i', status => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'runner-')));
  try {
    const sibling = join(parent, 'odm-test-other');
    writeFileSync(sibling, 'keep');
    const result = spawnSync(process.execPath, [runner, 'scratch', '-'], {
      encoding: 'utf8',
      cwd: parent,
      env: { ...process.env, TEMP: parent, TMP: parent, TMPDIR: parent },
      input: `
        const fs = require('node:fs');
        const path = require('node:path');
        const dir = require('node:os').tmpdir();
        console.log(JSON.stringify([dir, process.cwd(), process.env.ODM_TEST_DIR]));
        fs.mkdirSync(path.join(dir, 'profile', 'Cache'), {recursive: true});
        fs.writeFileSync('test.log', 'scratch');
        process.exitCode = ${status};
      `,
    });
    expect(result.status, result.stderr).toBe(status);
    const [dir, cwd, owned] = JSON.parse(result.stdout);
    expect(dirname(dir)).toBe(resolve(parent));
    expect(cwd).toBe(dir);
    expect(owned).toBe(dir);
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(sibling)).toBe(true);
    expect(existsSync(join(parent, 'test.log'))).toBe(false);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
