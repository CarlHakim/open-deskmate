import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { emptyRegistry, DeviceRegistry, type RegistryState } from '@main/services/desk-web/devices';
import { invalidateDevice, onDeviceClosed } from '@main/services/desk-web/events';
import { allowedOrigin, handleWeb } from '@main/services/desk-web/http';
import { actionResult, once } from '@main/services/desk-web/dispatch';

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }));
vi.mock('@main/services/desk-web/registry', () => ({ registry: () => registry }));
vi.mock('@main/services/desk-web/workspaces', () => ({ contextFor: vi.fn() }));

let registry: DeviceRegistry;
let server: Server;
const url = 'http://127.0.0.1:18888';
function pair(name: string) {
  const code = registry.admin({ op: 'code' }, []).code!;
  const pending = registry.pair(code, name);
  const review = registry.admin({ op: 'status' }, []).pending!;
  registry.admin({ op: 'approve', id: review.id, grants: [], profile: 'Monitor', projects: [] }, []);
  return { token: pending.token, device: registry.lookup(pending.token)! };
}
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

describe('OpenDeskMate Web device grants', () => {
  it('uses single-use codes, only authorises after PC review and never persists a raw browser secret', () => {
    let now = Date.now();
    let disk: RegistryState = emptyRegistry();
    registry = new DeviceRegistry(
      disk,
      (next) => (disk = structuredClone(next)),
      () => now
    );
    expect(registry.admin({ op: 'status' }, []).enabled).toBe(false);
    registry.admin({ op: 'enable' }, []);
    const code = registry.admin({ op: 'code' }, []).code!;
    const pending = registry.pair(code, 'Phone');
    expect(registry.lookup(pending.token)).toBeUndefined();
    expect(() => registry.pair(code, 'Copy')).toThrow();
    const review = registry.admin({ op: 'status' }, []).pending!;
    expect(review.check).toEqual(pending.check);
    expect(JSON.stringify(review)).not.toContain('digest');
    expect(() =>
      registry.admin({ op: 'approve', id: 'other', profile: 'Trusted', grants: ['trusted'], projects: ['*'] }, [])
    ).toThrow();
    registry.admin({ op: 'approve', id: review.id, profile: 'Chat', grants: ['chat'], projects: [] }, []);
    expect(JSON.stringify(disk)).not.toContain(pending.token);
    registry = new DeviceRegistry(
      disk,
      () => {},
      () => now
    );
    expect(registry.lookup(pending.token)?.grants).toEqual(['chat']);
    now += 91 * 86400000;
    expect(registry.lookup(pending.token)).toBeUndefined();
  });
  it('expires codes, scopes access per device and closes old subscriptions on grant changes', () => {
    let now = 1000;
    registry = new DeviceRegistry(
      emptyRegistry(),
      () => {},
      () => now
    );
    registry.admin({ op: 'enable' }, []);
    const code = registry.admin({ op: 'code' }, []).code!;
    now += 181000;
    expect(() => registry.pair(code, 'Late')).toThrow();
    const phone = pair('Phone'),
      laptop = pair('Laptop');
    const closed = vi.fn();
    const off = onDeviceClosed(closed);
    registry.admin(
      { op: 'update', id: phone.device.deviceId, profile: 'Chat', grants: ['chat'], projects: [] },
      []
    );
    expect(registry.active(phone.device)).toBe(false);
    expect(registry.lookup(phone.token)?.grants).toEqual(['chat']);
    expect(closed).toHaveBeenCalledWith(phone.device.deviceId);
    registry.admin({ op: 'revoke', id: phone.device.deviceId }, []);
    expect(registry.lookup(phone.token)).toBeUndefined();
    expect(registry.active(laptop.device)).toBe(true);
    registry.admin({ op: 'disable' }, []);
    expect(registry.active(laptop.device)).toBe(false);
    expect(registry.protected).toBe(true);
    off();
  });
  it('shares the result of a repeated action but rejects a different payload', async () => {
    const invoke = vi.fn(async () => ({ taskId: randomUUID() }));
    const key = randomUUID();
    const [a, b] = await Promise.all([once('a', key, 'one', invoke), once('a', key, 'one', invoke)]);
    expect(invoke).toHaveBeenCalledOnce();
    expect(a).toEqual(b);
    expect(() => once('a', key, 'another', invoke)).toThrow();
    await once('b', key, 'one', invoke);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  it('recovers only an existing same-device action and drops it on expiry or a grant change', async () => {
    const key = randomUUID();
    const device = randomUUID();
    await expect(actionResult(device, key)).rejects.toThrow('No recent result');
    let finish!: (value: string) => void;
    const invoke = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    const original = once(device, key, 'start', invoke);
    const waiting = actionResult(device, key);
    await expect(actionResult('another', key)).rejects.toThrow('No recent result');
    finish('existing task');
    await expect(original).resolves.toBe('existing task');
    await expect(waiting).resolves.toBe('existing task');
    expect(invoke).toHaveBeenCalledOnce();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
    try {
      await expect(actionResult(device, key)).rejects.toThrow('No recent result');
    } finally {
      clock.mockRestore();
    }
    const next = randomUUID();
    const accepted = once(device, next, 'start', invoke);
    const pending = actionResult(device, next);
    await Promise.resolve();
    invalidateDevice(device);
    finish('accepted before revocation');
    await expect(accepted).resolves.toBe('accepted before revocation');
    await expect(pending).rejects.toThrow('Access or history changed');
    await expect(actionResult(device, next)).rejects.toThrow('No recent result');
  });
  it('only accepts configured HTTPS proxy hosts over loopback', () => {
    const req = (address: string, host: string) =>
      ({ socket: { remoteAddress: address }, headers: { host, 'x-forwarded-proto': 'https' } }) as IncomingMessage;
    expect(allowedOrigin(req('127.0.0.1', 'owner.ts.net'), false, 'owner.ts.net')).toBe('https://owner.ts.net');
    expect(allowedOrigin(req('127.0.0.1', 'other.ts.net'), false, 'owner.ts.net')).toBeNull();
    expect(allowedOrigin(req('192.168.3.2', 'owner.ts.net'), false, 'owner.ts.net')).toBeNull();
    expect(allowedOrigin(req('127.0.0.1', 'other.test'), true, null)).toBeNull();
  });
  it('checks the live HTTP origin before pairing, blocks unauthenticated calls and revokes an HTTP-only cookie', async () => {
    registry = new DeviceRegistry(emptyRegistry(), () => {});
    registry.admin({ op: 'enable' }, []);
    server = createServer((req, res) => void handleWeb(req, res, req.url!, true, null));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const host = '127.0.0.1:' + (server.address() as AddressInfo).port;
    const send = (route: string, input: Record<string, string>, cookie = '', origin = 'http://' + host) =>
      new Promise<{ status: number; cookie: string; body: string }>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: (server.address() as AddressInfo).port,
            path: '/web/' + route,
            method: 'POST',
            headers: {
              Host: host,
              Origin: origin,
              Cookie: cookie,
              'Content-Type': 'application/json',
              'X-ODM-Web': '1',
            },
          },
          (res) => {
            let body = '';
            res.on('data', (data) => (body += data));
            res.on('end', () =>
              resolve({ status: res.statusCode!, cookie: res.headers['set-cookie']?.[0] ?? '', body })
            );
          }
        );
        req.on('error', reject);
        req.end(JSON.stringify({ input }));
      });
    const input = { name: 'Phone', code: registry.admin({ op: 'code' }, []).code! };
    expect((await send('pair', input, '', 'https://other.invalid')).status).toBe(403);
    expect((await send('request', {})).status).toBe(401);
    const pending = await send('pair', input);
    expect(pending.status).toBe(200);
    expect(pending.cookie).toContain('HttpOnly; SameSite=Strict');
    const cookie = pending.cookie.split(';')[0];
    expect((await send('session', {}, cookie)).status).toBe(202);
    const review = registry.admin({ op: 'status' }, []).pending!;
    expect(JSON.parse(pending.body).check).toBe(review.check);
    registry.admin({ op: 'approve', id: review.id, grants: [], profile: 'Monitor', projects: [] }, []);
    const session = await send('session', {}, cookie);
    expect(JSON.parse(session.body).name).toBe('Phone');
    expect((await send('logout', {}, cookie)).status).toBe(200);
    expect((await send('session', {}, cookie)).status).toBe(401);
  });
});
