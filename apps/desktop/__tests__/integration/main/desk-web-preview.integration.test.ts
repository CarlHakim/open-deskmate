import { it, expect } from 'vitest';
import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

it.runIf(process.platform === 'win32')(
  'isolates an interactive preview in real Electron and verifies the Windows listener',
  async () => {
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'odm-preview-'));
    try {
      const fixture = path.join(scratch, 'preview.cjs');
      await build({
        entryPoints: [fileURLToPath(new URL('./desk-web-preview.fixture.ts', import.meta.url))],
        platform: 'node',
        format: 'cjs',
        bundle: true,
        outfile: fixture,
        external: ['electron'],
        plugins: [
          {
            name: 'isolated-project',
            setup(builder) {
              builder.onResolve({ filter: /\/build-mode\/dev-process-manager$/ }, () => ({
                path: 'test-runtime',
                namespace: 'fixture',
              }));
              builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
                contents: 'export const buildDevProcessManager={getPreviewTarget:()=>globalThis.previewTarget};',
              }));
            },
          },
        ],
      });
      const electron = createRequire(import.meta.url)('electron') as string;
      const env = { ...process.env, ODM_TEST_NODE: process.execPath };
      delete env.ELECTRON_RUN_AS_NODE;
      const { stdout } = await promisify(execFile)(electron, ['--user-data-dir=' + scratch, fixture], {
        env,
        cwd: scratch,
        windowsHide: true,
        timeout: 60000,
      });
      expect(stdout).toContain('Isolated preview verified');
      expect(stdout).toContain('Preview stream input, disconnect and revocation verified');
      const timings = stdout.match(/^Preview timings (\{[^\r\n]+\})/m)?.[1];
      expect(timings).toBeTruthy();
      const samples = JSON.parse(timings!);
      expect(samples.inputMs).toHaveLength(3);
      expect(samples.frameMs).toHaveLength(3);
      expect(samples.streamClickMs).toEqual(expect.any(Number));
      console.info('Isolated Windows preview (ms)', samples);
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    }
  },
  85000
);
