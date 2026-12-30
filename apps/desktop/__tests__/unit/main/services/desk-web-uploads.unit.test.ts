import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { protectedUploads, uploadLifetime, WebUploadStore } from '@main/services/desk-web/upload-store';
import type { StoredTask } from '@main/store/taskHistory';

const state = vi.hoisted(() => ({ profile: '', temp: '', tasks: [] as StoredTask[] }));
vi.mock('electron', () => ({
  app: { getPath: (key: string) => (key === 'userData' ? state.profile : state.temp) },
}));
vi.mock('@main/store/taskHistory', () => ({
  getTasks: () => state.tasks,
  getTaskList: () => state.tasks,
  getTask: (id: string) => state.tasks.find((t) => t.id === id),
}));
vi.mock('@main/store/agents', () => ({ listAgents: () => [{ id: 'test', name: 'Test' }] }));
vi.mock('@main/services/build-mode/file-service', () => ({
  resolveAgentWorkspaceRoot: () => path.join(state.profile, 'workspace'),
}));
vi.mock('@main/services/build-mode/stage-answer', () => ({}));
vi.mock('@main/services/desk-web/registry', () => ({ registry: () => ({ active: () => true }) }));
vi.mock('@main/services/desk-web/events', () => ({ onDeviceClosed: vi.fn() }));
import {
  contextFor,
  downloadFile,
  saveLegacyWebUpload,
  startWebUploadCleanup,
  uploadFile,
} from '@main/services/desk-web/workspaces';
import type { WebDevice } from '@shared/types/desk-web';

let scratch: string;
let now: number;
const restore = () =>
  new WebUploadStore(
    state.profile,
    state.temp,
    () => protectedUploads(state.tasks),
    () => now
  );
const contents = Buffer.from('test attachment');
const device = { deviceId: 'phone', grants: ['upload'] } as WebDevice;
beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-uploads-')));
  state.profile = path.join(scratch, 'profile');
  state.temp = path.join(scratch, 'temp');
  fs.mkdirSync(state.profile);
  fs.mkdirSync(state.temp);
  state.tasks = [];
  now = Date.now();
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(scratch, { force: true, recursive: true });
});

describe('temporary attachment ownership', () => {
  it('recovers receipts on restart, never scans other profiles or legacy-looking folders', () => {
    const first = restore();
    const item = first.save('note.txt', contents, 'phone');
    const base = path.join(state.temp, 'opendeskmate-web-uploads');
    const other = path.join(scratch, 'another-profile');
    fs.mkdirSync(other);
    const unrelated = new WebUploadStore(
      other,
      state.temp,
      () => new Set(),
      () => now
    ).save('keep.txt', contents, 'another');
    const unknown = path.join(base, '727df1a9-15df-46ea-8df9-584c297ef429');
    fs.mkdirSync(unknown);
    fs.writeFileSync(path.join(unknown, 'unknown.txt'), contents);
    const receipt = fs.readFileSync(path.join(state.profile, 'web-upload-receipts', item.id), 'utf8');
    expect(receipt).not.toContain('note.txt');
    expect(receipt).not.toContain('phone');
    expect(receipt).not.toContain('test attachment');
    const restarted = restore();
    expect(restarted.find('another', item.id)).toBeUndefined();
    expect(restarted.find('phone', item.id)).toBe(item.file);
    now += uploadLifetime + 1;
    restore().cleanup();
    expect(fs.existsSync(path.dirname(item.file))).toBe(false);
    expect(fs.existsSync(unrelated.file)).toBe(true);
    expect(fs.readFileSync(path.join(unknown, 'unknown.txt'))).toEqual(contents);
    expect(fs.readdirSync(path.join(state.profile, 'web-upload-receipts'))).toEqual([]);
  });

  it.each(['running', 'waiting_permission', 'queued', 'pending', 'budget', 'review'])(
    'preserves %s references while blocking new expired attachments',
    (status) => {
      const item = restore().save('input.txt', contents, 'phone');
      const task = { id: 'a', status, attachedFiles: [item.file] } as StoredTask;
      if (status === 'budget' || status === 'review') {
        task.status = 'interrupted';
        task.buildMode = true;
        task.result =
          status === 'budget'
            ? { status: 'interrupted', error: 'Build paused. The next request needs up to 100 tokens.' }
            : { status: 'interrupted', buildRecoveryReview: { id: 'review', kind: 'action-effects' } };
      }
      state.tasks.push(task);
      now += uploadLifetime + 1;
      const restarted = restore();
      restarted.cleanup();
      expect(fs.existsSync(item.file)).toBe(true);
      expect(restarted.find('phone', item.id)).toBeUndefined();
      expect(restarted.find('phone', item.id, item.file)).toBe(item.file);
      expect(restarted.find('another', item.id, item.file)).toBeUndefined();
      state.tasks = [{ ...task, status: 'completed', result: undefined }];
      now += 3600000;
      restarted.cleanup();
      expect(fs.existsSync(item.file)).toBe(false);
    }
  );

  it('gives an accepted handoff time to create a desktop task and revocation immediately closes access', () => {
    const store = restore();
    const item = store.save('before.txt', contents, 'phone');
    now += uploadLifetime - 1;
    expect(store.find('phone', item.id)).toBe(item.file);
    store.revoke('phone');
    expect(store.find('phone', item.id)).toBeUndefined();
    now += 2;
    store.cleanup();
    expect(fs.existsSync(item.file)).toBe(true);
    now += 3600000;
    store.cleanup();
    expect(fs.existsSync(item.file)).toBe(false);
  });

  it('skips replaced files, hard links and redirected directories both live and after restart', () => {
    const store = restore();
    const copy = store.save('changed.txt', contents, 'phone');
    const link = store.save('linked.txt', contents, 'phone');
    const junction = store.save('redirected.txt', contents, 'phone');
    fs.writeFileSync(copy.file, 'changed externally');
    fs.linkSync(link.file, path.join(scratch, 'second-link'));
    const external = path.join(scratch, 'external');
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(external, 'redirected.txt'), 'keep me');
    const dir = path.dirname(junction.file);
    fs.renameSync(dir, dir + '-parked');
    fs.symlinkSync(external, dir, 'junction');
    expect(store.find('phone', junction.id)).toBeUndefined();
    expect(store.find('phone', link.id)).toBeUndefined();
    expect(store.find('phone', copy.id)).toBeUndefined();
    now += uploadLifetime + 1;
    store.cleanup();
    restore().cleanup();
    expect(fs.readFileSync(copy.file, 'utf8')).toBe('changed externally');
    expect(fs.existsSync(link.file)).toBe(true);
    expect(fs.readFileSync(path.join(external, 'redirected.txt'), 'utf8')).toBe('keep me');
  });

  it('does not follow a redirected receipt or staging root', () => {
    const outside = path.join(scratch, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(state.temp, 'opendeskmate-web-uploads'), 'junction');
    expect(() => restore().save('note.txt', contents)).toThrow();
    expect(fs.readdirSync(outside)).toEqual([]);
    const profile = path.join(scratch, 'other');
    fs.mkdirSync(profile);
    state.profile = profile;
    fs.symlinkSync(outside, path.join(state.profile, 'web-upload-receipts'), 'junction');
    expect(() => restore().save('note.txt', contents)).toThrow();
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('never removes unrelated files inside a verified staging folder', () => {
    const store = restore();
    const item = store.save('note.txt', contents);
    const other = path.join(path.dirname(item.file), 'unexpected.txt');
    fs.writeFileSync(other, 'keep me');
    now += uploadLifetime + 1;
    restore().cleanup();
    expect(fs.existsSync(item.file)).toBe(false);
    expect(fs.readFileSync(other, 'utf8')).toBe('keep me');
  });

  it('removes a stale receipt after Windows has already reclaimed the upload', () => {
    const item = restore().save('note.txt', contents);
    fs.unlinkSync(item.file);
    now += uploadLifetime + 1;
    restore().cleanup();
    expect(fs.existsSync(path.dirname(item.file))).toBe(false);
    expect(fs.readdirSync(path.join(state.profile, 'web-upload-receipts'))).toEqual([]);
  });

  it('does not trust an altered receipt directing cleanup outside staging', () => {
    const item = restore().save('note.txt', contents);
    const pathToReceipt = path.join(state.profile, 'web-upload-receipts', item.id);
    const metadata = JSON.parse(fs.readFileSync(pathToReceipt, 'utf8'));
    fs.writeFileSync(pathToReceipt, JSON.stringify({ ...metadata, id: '../outside' }));
    now += uploadLifetime + 1;
    restore().cleanup();
    expect(fs.readFileSync(item.file)).toEqual(contents);
  });

  it('preserves project downloads after expiry and rejects protected directories referenced by stale tasks', () => {
    const workspace = path.join(state.profile, 'workspace');
    const project = path.join(workspace, 'project');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(path.join(project, '.ssh'));
    fs.writeFileSync(path.join(project, 'answer.txt'), contents);
    state.tasks = [
      { id: 'one', agentId: 'test', status: 'completed', buildMode: true, buildWorkspaceRelativePath: 'project' },
      {
        id: 'two',
        agentId: 'test',
        status: 'completed',
        buildMode: true,
        buildWorkspaceRelativePath: 'project/.ssh',
      },
    ] as StoredTask[];
    const ctx = contextFor({ ...device, projects: ['*'], grants: ['files'] });
    const item = restore().save('source.txt', contents, 'phone');
    now += uploadLifetime + 1;
    restore().cleanup();
    expect(fs.existsSync(item.file)).toBe(false);
    expect(downloadFile(ctx, { taskId: 'one', path: 'answer.txt' })).toEqual({
      name: 'answer.txt',
      data: contents.toString('base64'),
    });
    expect(ctx.visible(state.tasks[1])).toBe(false);
  });

  it('cleans new legacy and paired uploads hourly and stops the timer with the server', () => {
    vi.useFakeTimers();
    const ctx = contextFor(device);
    const item = uploadFile(ctx, { name: 'photo.png', data: contents.toString('base64') });
    const file = ctx.upload(item.id);
    const legacy = saveLegacyWebUpload('notes.txt', contents);
    expect(ctx.ownsUpload?.(legacy)).toBe(false);
    const stop = startWebUploadCleanup();
    vi.advanceTimersByTime(uploadLifetime + 3600000);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(legacy)).toBe(false);
    stop();
    const preserved = saveLegacyWebUpload('another.txt', contents);
    vi.advanceTimersByTime(uploadLifetime + 3600000);
    expect(fs.existsSync(preserved)).toBe(true);
    startWebUploadCleanup()();
    expect(fs.existsSync(preserved)).toBe(false);
  });
});
