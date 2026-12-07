import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { runBuildQualityChecks } from '@main/services/build-mode/quality-checks';

const state = vi.hoisted(() => ({ running: false, healthy: undefined as boolean | undefined, previewUrl: '' }));
vi.mock('@main/services/build-mode/dev-process-manager', () => ({ buildDevProcessManager: {
  getSnapshot: async () => ({ runtime: { status: state.running ? 'running' : 'stopped', healthy: state.healthy,
    previewUrl: state.previewUrl }, detection: { commands: {} } }),
} }));
vi.mock('@main/services/build-mode/file-service', () => ({ resolvePathInWorkspace: () => process.cwd() }));
vi.mock('@main/store/buildModePresets', () => ({ listBuildModePresets: () => ({ presets: [] }) }));
vi.mock('electron', () => ({ app: {}, BrowserWindow: class { loadURL() { throw Error('Capture is unavailable'); } isDestroyed() { return true; } } }));

describe('required runtime checks', () => {
  beforeEach(() => { state.running = true; state.healthy = true; state.previewUrl = ''; });
  afterEach(() => vi.unstubAllGlobals());
  it('keeps optional skips legal and refuses a required unavailable check', async () => {
    expect((await runBuildQualityChecks({ agentId: 'owner' })).status).toBe('success');
    const required = await runBuildQualityChecks({ agentId: 'owner', kinds: ['runtime-health', 'test'] });
    expect(required.status).toBe('failed');
    expect(required.checks).toMatchObject([{kind: 'runtime-health', status: 'success'}, {kind: 'test', status: 'skipped'}]);
  });
  it.each([false, undefined])('rejects a running process without a successful health probe (%s)', async healthy => {
    state.healthy = healthy;
    expect((await runBuildQualityChecks({ agentId: 'owner', kinds: ['runtime-health'] })).status).toBe('failed');
  });
  it('requires an actual screenshot even after a successful HTTP response', async () => {
    state.previewUrl = 'http://localhost:3000';
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 })));
    const run = await runBuildQualityChecks({ agentId: 'owner', kinds: ['preview'] });
    expect(run.status).toBe('failed');
    expect(run.checks[0]).toMatchObject({ status: 'failed', summary: expect.stringContaining('screenshot was unavailable') });
  });
});
