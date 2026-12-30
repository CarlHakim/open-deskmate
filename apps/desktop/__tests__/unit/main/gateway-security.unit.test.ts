import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GatewayConfig } from '@accomplish/shared';
import {
  DEFAULT_GATEWAY_PORT,
  checkGatewayPortChange,
  gatewayPort,
  listenerReady,
  listenerStarting,
  listenerStatus,
  listenerStopped,
  validGatewayPort,
} from '@main/services/gateway-listener';
import { getGatewaySecurityEvents, logGatewaySecurity } from '@main/services/gateway-security';
import { queueGatewayUpdate, updateGatewayConfig } from '@main/services/gateway-settings';
import { getGatewayConfig, setGatewayConfig } from '@main/store/gatewayConfig';

const settings = vi.hoisted(() => new Map<string, unknown>());
const audit = vi.hoisted(() => ({ listStoredAuditEvents: vi.fn(), recordAuditEvent: vi.fn() }));
const routes = vi.hoisted(() => ({ disableTailscaleServe: vi.fn(), disableTailscaleFunnel: vi.fn() }));
vi.mock('@main/store/auditEvents', () => audit);
vi.mock('@main/services/tailscale', () => routes);
vi.mock('electron-store', () => ({
  default: class {
    constructor(private config: { defaults: Record<string, unknown> }) {}
    get(key: string) {
      return settings.has(key) ? settings.get(key) : this.config.defaults[key];
    }
    set(key: string, value: unknown) {
      settings.set(key, value);
    }
  },
}));

beforeEach(() => {
  settings.clear();
  audit.listStoredAuditEvents.mockReset();
  audit.recordAuditEvent.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Gateway listener', () => {
  it.each([1024, 22781, 65535])('accepts a user-selected port of %s', port => {
    expect(validGatewayPort(port)).toBe(true);
    expect(setGatewayConfig({ ...getGatewayConfig(), port }).port).toBe(port);
  });

  it.each([-1, 0, 1023, 65536, 2345.5, NaN, Infinity, '4467', true, null])(
    'rejects invalid port %s without partially saving other settings',
    value => {
      settings.set('port', value);
      const current = getGatewayConfig();
      expect(current.port).toBe(DEFAULT_GATEWAY_PORT);
      expect(validGatewayPort(value)).toBe(false);
      expect(() => checkGatewayPortChange(value as number, DEFAULT_GATEWAY_PORT, false)).toThrow();
      expect(() => setGatewayConfig({ ...current, port: value as number, authMode: 'password' })).toThrow();
      expect(getGatewayConfig()).toEqual(current);
    },
  );

  it('only allows a different port after sharing has been turned off', () => {
    expect(() => checkGatewayPortChange(22334, 22334, true)).not.toThrow();
    expect(() => checkGatewayPortChange(22335, 22334, true)).toThrow(/Tailscale/);
    expect(() => checkGatewayPortChange(22335, 22334, false)).not.toThrow();
  });

  it('keeps the live port and bind host until restart, even across legacy settings writes', () => {
    listenerStarting(0, '127.0.0.1');
    expect(listenerStatus().listening).toBe(false);
    listenerReady(55012);
    const saved = setGatewayConfig({ ...getGatewayConfig(), port: 23333 });
    expect(setGatewayConfig({ ...saved, port: undefined, authMode: 'token' }).port).toBe(23333);
    expect(gatewayPort()).toBe(55012);
    expect(listenerStatus()).toMatchObject({ listening: true, bindHost: '127.0.0.1' });
    listenerStopped();
    expect(listenerStatus().listening).toBe(false);
    listenerStarting(getGatewayConfig().port!, '0.0.0.0');
    listenerReady(23333);
    expect(gatewayPort()).toBe(23333);
    expect(listenerStatus()).toMatchObject({ listening: true, bindHost: '0.0.0.0' });
  });

  it('retains the bind failure through close, redacts unknown errors and resets on restart', () => {
    listenerStarting(22444, '127.0.0.1');
    listenerStopped('EADDRINUSE');
    listenerStopped();
    expect(listenerStatus()).toMatchObject({
      listening: false, listenerError: expect.stringMatching(/using this port/),
    });
    listenerStopped('sensitive listener diagnostic');
    expect(listenerStatus().listenerError).toBeTruthy();
    expect(listenerStatus().listenerError).not.toContain('sensitive');
    listenerStarting(22445, '127.0.0.1');
    expect(listenerStatus().listenerError).toBeUndefined();
    listenerReady(22445);
    expect(listenerStatus().listening).toBe(true);
  });
});

describe('Gateway settings updates', () => {
  const livePort = 21987;
  const disconnected = vi.fn(() => getGatewayConfig());
  const applied: GatewayConfig[] = [];
  const apply = async () => { applied.push(getGatewayConfig()); };
  const save = (changes: Partial<GatewayConfig>) =>
    updateGatewayConfig({ ...getGatewayConfig(), ...changes }, disconnected, apply);
  const actions = () => audit.recordAuditEvent.mock.calls.map(([event]) => event.action);

  beforeEach(() => {
    routes.disableTailscaleServe.mockReset().mockResolvedValue(undefined);
    routes.disableTailscaleFunnel.mockReset().mockResolvedValue(undefined);
    disconnected.mockClear();
    applied.length = 0;
    listenerStarting(livePort, '127.0.0.1');
    listenerReady(livePort);
    setGatewayConfig({ ...getGatewayConfig(), port: livePort });
  });

  it('only logs a port change when the saved value changes, including legacy writes', async () => {
    await save({ enableTaskGrouping: false });
    await save({ port: livePort + 1 });
    await save({ port: livePort + 1, authMode: 'password' });
    await save({ port: undefined, recordConnectorDiscovery: false });
    expect(actions()).toEqual(['configuration', 'port', 'configuration', 'configuration']);
    expect(getGatewayConfig()).toMatchObject({
      port: livePort + 1, enableTaskGrouping: false, recordConnectorDiscovery: false,
    });
    expect(gatewayPort()).toBe(livePort);
    expect(disconnected).not.toHaveBeenCalled();
    expect(applied).toHaveLength(4);
  });

  it('keeps sharing off while a saved port is pending, even for older clients omitting the port', async () => {
    await save({ port: livePort + 1 });
    await expect(save({ tailscaleMode: 'serve' })).rejects.toThrow(/Restart/);
    await expect(save({ tailscaleMode: 'funnel', port: undefined })).rejects.toThrow(/Restart/);
    await expect(save({ tailscaleMode: 'serve', port: livePort })).rejects.toThrow(/Tailscale/);
    expect(actions()).toEqual(['port']);
    expect(getGatewayConfig().tailscaleMode).toBe('off');
    listenerStarting(livePort + 1, '127.0.0.1');
    listenerReady(livePort + 1);
    await expect(save({ tailscaleMode: 'serve' })).resolves.toMatchObject({
      port: livePort + 1, tailscaleMode: 'serve', authMode: 'token',
    });
  });

  it('removes private sharing before saving public sharing and enforces password authentication', async () => {
    const previous = setGatewayConfig({ ...getGatewayConfig(), tailscaleMode: 'serve', authMode: 'token' });
    await expect(save({ tailscaleMode: 'funnel' })).resolves.toMatchObject({
      tailscaleMode: 'funnel', authMode: 'password', allowTailscale: false,
    });
    expect(routes.disableTailscaleServe).toHaveBeenCalledWith(livePort);
    expect(routes.disableTailscaleFunnel).not.toHaveBeenCalled();
    expect(disconnected).toHaveReturnedWith(previous);
    expect(applied).toEqual([getGatewayConfig()]);
    expect(actions()).toEqual(['configuration']);
  });

  it('serializes a port edit behind successful disconnection and uses the running port for removal', async () => {
    const previous = setGatewayConfig({
      ...getGatewayConfig(), tailscaleMode: 'funnel', authMode: 'password', allowTailscale: false,
    });
    const off = { tailscaleMode: 'off', authMode: 'none' } as const;
    await Promise.all([save(off), save({ ...off, port: livePort + 2 })]);
    expect(routes.disableTailscaleFunnel).toHaveBeenCalledTimes(1);
    expect(routes.disableTailscaleFunnel).toHaveBeenCalledWith(livePort);
    expect(disconnected).toHaveReturnedWith(previous);
    expect(actions()).toEqual(['configuration', 'port']);
    expect(applied.map(config => config.port)).toEqual([livePort, livePort + 2]);
    expect(getGatewayConfig()).toMatchObject({ ...off, port: livePort + 2 });
  });

  it('keeps existing protections on failed disconnect and revalidates rapid edits against them', async () => {
    const previous = setGatewayConfig({
      ...getGatewayConfig(), tailscaleMode: 'funnel', authMode: 'password', allowTailscale: false,
    });
    let fail!: (error: Error) => void;
    const removal = new Promise<void>((_, reject) => { fail = reject; });
    routes.disableTailscaleFunnel.mockReturnValueOnce(removal);
    const off = { tailscaleMode: 'off', authMode: 'none' } as const;
    const refresh = vi.fn(async () => getGatewayConfig());
    const disconnect = expect(save(off)).rejects.toThrow(/previous access settings/);
    const portEdit = expect(save({ ...off, port: livePort + 1 })).rejects.toThrow(/Turn off Tailscale/);
    const credentials = queueGatewayUpdate(refresh);
    await Promise.resolve();
    fail(new Error('private command output'));
    expect(routes.disableTailscaleFunnel).toHaveBeenCalledWith(livePort);
    expect(refresh).not.toHaveBeenCalled();
    await Promise.all([disconnect, portEdit]);
    expect(await credentials).toEqual(previous);
    expect(getGatewayConfig()).toEqual(previous);
    expect(disconnected).not.toHaveBeenCalled();
    expect(applied).toHaveLength(0);
    expect(actions()).toEqual(['sharingFailure']);
    expect(JSON.stringify(audit.recordAuditEvent.mock.calls)).not.toContain('private command output');
    await expect(save(off)).resolves.toMatchObject(off);
    expect(actions()).toEqual(['sharingFailure', 'configuration']);
  });
});

describe('Gateway security activity', () => {
  it('limits denial logging per channel for one minute and handles a backwards clock', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    logGatewaySecurity('blocked');
    logGatewaySecurity('blockedWeb');
    logGatewaySecurity('blockedSocket');
    now.mockReturnValue(159_999);
    logGatewaySecurity('blocked');
    logGatewaySecurity('blockedWeb');
    logGatewaySecurity('blockedSocket');
    expect(audit.recordAuditEvent).toHaveBeenCalledTimes(3);
    now.mockReturnValue(160_000);
    logGatewaySecurity('blocked');
    now.mockReturnValue(90_000);
    logGatewaySecurity('blocked');
    expect(audit.recordAuditEvent.mock.calls.map(([event]) => event.action)).toEqual([
      'blocked', 'blockedWeb', 'blockedSocket', 'blocked', 'blocked',
    ]);
    expect(audit.recordAuditEvent.mock.calls.every(([event]) => event.status === 'warning')).toBe(true);
  });

  it('records only fixed metadata for credential changes and failures, without throttling them', () => {
    logGatewaySecurity('token');
    logGatewaySecurity('token');
    logGatewaySecurity('sharingFailure');
    const base = { category: 'settings', source: 'gateway-security' };
    const saved = { ...base, action: 'token', title: 'API access token saved or replaced', status: 'success' };
    expect(audit.recordAuditEvent.mock.calls).toEqual([
      [saved], [saved],
      [{ ...base, action: 'sharingFailure', title: 'Tailscale sharing failed', status: 'error' }],
    ]);
  });

  it('returns at most 100 known gateway events in stored order, dropping stored text and metadata', () => {
    const event = {
      source: 'gateway-security', action: 'blockedWeb', status: 'warning',
      timestamp: '2026-03-16T12:00:00Z', title: 'private URL', summary: 'private body',
      metadata: { remote: 'private address' }, taskId: 'private task',
    };
    audit.listStoredAuditEvents.mockReturnValue([
      { ...event, id: 'foreign', source: 'other' },
      { ...event, id: 'unknown', action: 'constructor' },
      ...Array.from({ length: 105 }, (_, index) => ({ ...event, id: String(index) })),
    ]);
    expect(getGatewaySecurityEvents()).toEqual(Array.from({ length: 100 }, (_, index) => ({
      id: String(index), timestamp: event.timestamp, title: 'Web request denied', status: 'warning',
    })));
  });

  it('keeps store failure distinct from empty history without leaking storage errors', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unavailable = () => { throw new Error('private storage path'); };
    audit.listStoredAuditEvents.mockReturnValueOnce([]).mockImplementation(unavailable);
    audit.recordAuditEvent.mockImplementation(unavailable);
    expect(getGatewaySecurityEvents()).toEqual([]);
    expect(getGatewaySecurityEvents()).toBeUndefined();
    expect(() => logGatewaySecurity('passwordRemoved')).not.toThrow();
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private');
  });
});
