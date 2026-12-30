import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runBuildQualityChecks } from '@main/services/build-mode/quality-checks';

const fixture = vi.hoisted(() => ({ root: '', window: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.root }, BrowserWindow: fixture.window }));
vi.mock('@main/services/build-mode/dev-process-manager', () => ({
  buildDevProcessManager: {
    getSnapshot: async () => ({
      runtime: { status: 'running', previewUrl: 'http://untrusted.invalid/' },
      detection: { commands: {} },
    }),
  },
}));
vi.mock('@main/services/build-mode/file-service', () => ({ resolvePathInWorkspace: () => fixture.root }));
vi.mock('@main/store/buildModePresets', () => ({ listBuildModePresets: () => ({ presets: [] }) }));

describe('isolated Web quality evidence', () => {
  beforeEach(() => {
    fixture.root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-proof-')));
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(fixture.root, { force: true, recursive: true });
  });
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const check = (isolatedPreview: () => Promise<{ status: number; png: Buffer }>) =>
    runBuildQualityChecks(
      { agentId: 'example', kinds: ['preview'] },
      { expectedRoot: fixture.root, isolatedPreview }
    );

  it('stores the verified project screenshot and never opens a URL from desktop logs', async () => {
    const result = await check(async () => ({ status: 200, png: image }));
    expect(result.status).toBe('success');
    const evidence = result.checks[0];
    expect(evidence.artifactSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.readFileSync(evidence.artifactPath!)).toEqual(image);
    expect(fetch).not.toHaveBeenCalled();
    expect(fixture.window).not.toHaveBeenCalled();
  });
  it('fails closed on revocation, invalid screenshots or an unsuccessful HTTP status', async () => {
    expect(
      (
        await check(async () => {
          throw Error('Device revoked');
        })
      ).status
    ).toBe('failed');
    expect((await check(async () => ({ status: 500, png: image }))).status).toBe('failed');
    expect((await check(async () => ({ status: 200, png: Buffer.alloc(10) }))).status).toBe('failed');
    expect(fetch).not.toHaveBeenCalled();
    expect(fixture.window).not.toHaveBeenCalled();
    expect(fs.readdirSync(fixture.root)).toEqual([]);
  });
});
