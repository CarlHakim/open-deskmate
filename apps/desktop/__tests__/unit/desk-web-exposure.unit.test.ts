import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  disableTailscaleFunnel,
  disableTailscaleServe,
  enableTailscaleFunnel,
  enableTailscaleServe,
  getTailnetHostname,
} from '@main/services/tailscale';

// Only a simulated CLI is used. Never modify the host PC's network settings.
const mock = vi.hoisted(() => ({
  snapshot: {} as Record<string, unknown>,
  calls: [] as string[][],
  failPrivate: false,
  unchanged: false,
}));
vi.mock('child_process', () => ({
  execFile(
    _file: string,
    args: string[],
    options: { windowsHide: boolean },
    done: (error: Error | null, result?: { stdout: string }) => void
  ) {
    if (!options.windowsHide) throw Error('A visible CLI was requested.');
    mock.calls.push(args);
    if (args[1] === 'status' || args[0] === 'status') return done(null, { stdout: JSON.stringify(mock.snapshot) });
    if (mock.failPrivate && args[0] === 'serve') return done(Error('Private connection unavailable'));
    if (!mock.unchanged)
      mock.snapshot = args.includes('off')
        ? {}
        : {
            ...current(18888),
            AllowFunnel: { 'pc.example.invalid:443': args[0] === 'funnel' },
          };
    return done(null, { stdout: '' });
  },
}));

const current = (port: number) => ({
  Web: { 'pc.example.invalid:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:' + port } } } },
});

describe('Web gateway route ownership', () => {
  beforeEach(() => {
    mock.calls.length = 0;
    mock.snapshot = {};
    mock.failPrivate = false;
    mock.unchanged = false;
  });
  it('does not open public sharing on private failure', async () => {
    mock.failPrivate = true;
    await expect(enableTailscaleServe(18888)).rejects.toThrow('Private connection unavailable');
    expect(mock.calls).toEqual([
      ['serve', 'status', '--json'],
      ['serve', '--bg', '--yes', '--https=443', '18888'],
    ]);
  });
  it('rechecks the destination when disabling a route previously owned by the app', async () => {
    await enableTailscaleFunnel(18888);
    mock.snapshot = current(9000);
    await expect(disableTailscaleFunnel()).rejects.toThrow('another service');
    expect(mock.calls).toEqual([
      ['serve', 'status', '--json'],
      ['funnel', '--bg', '--yes', '--https=443', '18888'],
      ['serve', 'status', '--json'],
      ['serve', 'status', '--json'],
    ]);
  });
  it('only removes our own endpoint without resetting the network', async () => {
    await disableTailscaleServe();
    expect(mock.calls).toEqual([['serve', 'status', '--json']]);
    mock.snapshot = current(18888);
    await disableTailscaleServe();
    expect(mock.calls.at(-2)).toEqual(['serve', '--bg', '--yes', '--https=443', '18888', 'off']);
    expect(mock.calls.at(-1)).toEqual(['serve', 'status', '--json']);
  });
  it('does not present a stored hostname as a connected route', async () => {
    mock.snapshot = { BackendState: 'Stopped', Self: { DNSName: 'pc.example.invalid.' } };
    await expect(getTailnetHostname()).resolves.toBeNull();
    mock.snapshot.BackendState = 'Running';
    await expect(getTailnetHostname()).resolves.toBe('pc.example.invalid');
    mock.snapshot.Self = { Online: false, DNSName: 'pc.example.invalid.' };
    await expect(getTailnetHostname()).resolves.toBeNull();
  });
  it('refuses to call a leftover public listener private', async () => {
    mock.snapshot = { ...current(18888), AllowFunnel: { 'pc.example.invalid:443': true } };
    await expect(enableTailscaleServe(18888)).rejects.toThrow('public access');
    expect(mock.calls).toEqual([['serve', 'status', '--json']]);
  });
  it('verifies the effective route after the CLI returns success', async () => {
    mock.unchanged = true;
    await expect(enableTailscaleServe(18888)).rejects.toThrow('did not confirm');
    mock.snapshot = current(18888);
    await expect(enableTailscaleFunnel(18888)).rejects.toThrow('did not confirm');
    await expect(disableTailscaleServe()).rejects.toThrow('still forwards');
  });
});
