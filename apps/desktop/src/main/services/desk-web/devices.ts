import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  webPermissions,
  webProfiles,
  type WebAdmin,
  type WebAdminRequest,
  type WebDevice,
  type WebProject,
} from '@shared/types/desk-web';
import { invalidateDevice } from './events';

type RecordOnDisk = WebDevice & { digest: string };
export interface RegistryState {
  enabled: boolean;
  protected: boolean;
  devices: RecordOnDisk[];
  audit: WebAdmin['audit'];
}
export const emptyRegistry = (): RegistryState => ({ enabled: false, protected: false, devices: [], audit: [] });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const digits = (length: number) => String(randomInt(10 ** length)).padStart(length, '0');
export const publicDevice = ({ digest: _digest, ...rest }: RecordOnDisk): WebDevice => rest;

export class DeviceRegistry {
  private pairing?: {
    code: string;
    until: number;
    attempts: number;
    pending?: NonNullable<WebAdmin['pending']> & { digest: string };
  };
  constructor(
    private state: RegistryState,
    private save: (value: RegistryState) => void,
    private now = Date.now
  ) {}
  get enabled() {
    return this.state.enabled;
  }
  get protected() {
    return this.state.protected;
  }

  private livePairing() {
    if (this.pairing && this.pairing.until <= this.now()) this.pairing = undefined;
    return this.pairing;
  }
  pair(code: string, name: string) {
    const p = this.livePairing();
    if (
      !p ||
      p.pending ||
      ++p.attempts > 6 ||
      !/^\d{8}$/.test(code) ||
      !timingSafeEqual(Buffer.from(hash(p.code)), Buffer.from(hash(code)))
    ) {
      throw new Error('Invalid, expired or already used code. Get a fresh code on the PC.');
    }
    const token = randomBytes(32).toString('hex');
    p.pending = {
      id: randomUUID(),
      name: name.trim().slice(0, 60) || 'New browser',
      check: digits(6),
      digest: hash(token),
    };
    return { token, check: p.pending.check };
  }
  pending(token: string) {
    return !!token && this.livePairing()?.pending?.digest === hash(token);
  }
  lookup(token: string): WebDevice | undefined {
    if (!this.enabled || !token) return;
    const digest = hash(token);
    const device = this.state.devices.find((d) => d.digest === digest);
    if (!device || device.expires <= this.now()) return;
    if (device.lastSeen + 60000 < this.now()) {
      device.lastSeen = this.now();
      this.save(this.state);
    }
    return publicDevice(device);
  }
  active(device: WebDevice) {
    return (
      this.enabled &&
      this.state.devices.some(
        (d) =>
          d.deviceId === device.deviceId &&
          d.expires > this.now() &&
          d.grants === device.grants &&
          d.projects === device.projects
      )
    );
  }
  audit(device: string, action: string) {
    const state = {
      ...this.state,
      audit: [{ time: this.now(), device, action }, ...this.state.audit].slice(0, 80),
    };
    this.save(state);
    this.state = state;
  }
  admin(input: WebAdminRequest, projects: WebProject[]): WebAdmin {
    const p = this.livePairing();
    const next = { ...this.state, devices: this.state.devices.filter((d) => d.expires > this.now()) };
    const invalid: string[] = [];
    const name = 'id' in input ? next.devices.find((d) => d.deviceId === input.id)?.name : undefined;
    switch (input.op) {
      case 'status':
        break;
      case 'enable':
        next.enabled = true;
        next.protected = true;
        break;
      case 'disable':
        next.enabled = false;
        this.pairing = undefined;
        invalid.push(...next.devices.map((d) => d.deviceId));
        next.devices = [];
        break;
      case 'code':
        if (!this.enabled) throw new Error('Enable OpenDeskMate Web first.');
        this.pairing = { code: digits(8), until: this.now() + 3 * 60000, attempts: 0 };
        break;
      case 'cancel':
        this.pairing = undefined;
        break;
      case 'approve':
      case 'update': {
        const prior = next.devices.find((d) => d.deviceId === input.id);
        const pending = input.op === 'approve' ? p?.pending : undefined;
        if (!this.enabled || (input.op === 'approve' ? !pending || pending.id !== input.id : !prior))
          throw new Error('This device request has already been handled or expired.');
        if (
          !Object.hasOwn(webProfiles, input.profile) ||
          !Array.isArray(input.grants) ||
          !input.grants.every((g) => typeof g === 'string' && Object.hasOwn(webPermissions, g)) ||
          !Array.isArray(input.projects) ||
          !input.projects.every((id) => id === '*' || projects.some((item) => item.id === id))
        )
          throw new Error('Review the selected access and workspaces.');
        if (input.grants.includes('trusted') && !input.projects.includes('*'))
          throw new Error('Unrestricted execution requires access to all projects.');
        next.devices = next.devices.filter((d) => d.deviceId !== input.id);
        next.devices.push({
          deviceId: input.id,
          name: pending?.name ?? prior!.name,
          digest: pending?.digest ?? prior!.digest,
          lastSeen: prior?.lastSeen ?? this.now(),
          expires: prior?.expires ?? this.now() + 90 * 86400000,
          profile: input.profile,
          grants: [...new Set(input.grants)],
          projects: [...new Set(input.projects)],
        });
        if (prior) invalid.push(input.id);
        break;
      }
      case 'revoke':
        next.devices = next.devices.filter((d) => d.deviceId !== input.id);
        invalid.push(input.id);
        break;
      default:
        throw new Error('Unknown device operation.');
    }
    if (input.op !== 'status') {
      next.audit = [
        { time: this.now(), device: name ?? p?.pending?.name ?? 'PC', action: input.op },
        ...next.audit,
      ].slice(0, 80);
      this.save(next);
      this.state = next;
      if (input.op === 'approve') this.pairing = undefined;
      invalid.forEach(invalidateDevice);
    }
    const current = this.livePairing();
    return {
      enabled: next.enabled,
      devices: next.devices.map(publicDevice),
      audit: next.audit,
      projects,
      code: current && !current.pending && current.attempts < 6 ? current.code : undefined,
      until: current?.until,
      pending: current?.pending
        ? { id: current.pending.id, name: current.pending.name, check: current.pending.check }
        : undefined,
    };
  }
}
