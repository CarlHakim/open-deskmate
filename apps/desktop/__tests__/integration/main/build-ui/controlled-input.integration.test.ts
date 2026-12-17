import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'vite';
import { expect, it } from 'vitest';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));

it.runIf(process.platform === 'win32')('types into a React field and clicks an SVG chart column in a real preview window', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'build-ui-controlled-input-'));
  const server = createServer();
  try {
    // Load the app's React version into Chromium, as a normal preview would.
    await build({ configFile: false, publicDir: false, logLevel: 'error', esbuild: { jsx: 'automatic', jsxDev: false }, build: {
      outDir: dir, emptyOutDir: false, lib: { entry: path.join(fixtures, 'history.tsx'), name: 'HistoryFixture', formats: ['iife'], fileName: () => 'history.js' },
    }, define: { 'process.env.NODE_ENV': JSON.stringify('production') } });
    const javascript = await readFile(path.join(dir, 'history.js'));
    server.on('request', (req, res) => {
      if (req.url === '/history.js') res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(javascript);
      else res.writeHead(200, { 'Content-Type': 'text/html' }).end('<div id="root"></div><script src="/history.js"></script>');
    });
    const port = await new Promise<number>(resolve => server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as import('node:net').AddressInfo).port)));

    // The test owns its preview URL. The test runner, BrowserWindow and DOM actions
    // are the same ones Build invokes. Unused tools and their services are tree-shaken.
    await build({ configFile: false, publicDir: false, logLevel: 'error', plugins: [{
      name: 'fixture-preview-url',
      enforce: 'pre',
      resolveId: id => id === './dev-process-manager' ? '\0fixture-preview-url' : undefined,
      load: id => id === '\0fixture-preview-url'
        ? `export const buildDevProcessManager = { getSnapshot: () => ({runtime: {previewUrl: "http://127.0.0.1:${port}/"}}) };` : undefined,
    }], build: {
      outDir: dir, emptyOutDir: false, target: 'node22', ssr: path.join(fixtures, 'preview-check.ts'),
      rollupOptions: {
        external: (id, importer) => id === 'electron' || Boolean(importer?.endsWith('/runtime-tools.ts') && id.startsWith('.') && id !== './dev-process-manager'),
        treeshake: { moduleSideEffects: false }, output: { format: 'es', entryFileNames: 'preview-check.mjs' },
      },
    } });
    const env = { ...process.env, BUILD_UI_TEST_RESULT: path.join(dir, 'result.json') };
    delete env.ELECTRON_RUN_AS_NODE;
    const electron = createRequire(import.meta.url)('electron') as string;
    await promisify(execFile)(electron, [`--user-data-dir=${path.join(dir, 'profile')}`, path.join(dir, 'preview-check.mjs')], { env, windowsHide: true, timeout: 40_000 });
    const result = JSON.parse(await readFile(env.BUILD_UI_TEST_RESULT, 'utf8'));
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.steps.map((step: { action: string; ok: boolean }) => [step.action, step.ok]), JSON.stringify(result)).toEqual([
      ['expect_text', true], ['type', true], ['expect_text', true], ['click', true], ['expect_text', true], ['click', true], ['expect_text', true],
    ]);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}, 60_000);
