import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebDevice } from '@shared/types/desk-web';
import type { StoredTask } from '@main/store/taskHistory';

const state = vi.hoisted(() => ({ root: '', task: undefined as StoredTask | undefined }));
vi.mock('electron', () => ({ app: {} }));
vi.mock('@main/store/taskHistory', () => ({
  getTaskList: () => [],
  getTask: (id: string) => (state.task?.id === id ? state.task : undefined),
}));
vi.mock('@main/store/agents', () => ({ listAgents: () => [{ id: 'alice', name: 'Alice' }] }));
vi.mock('@main/services/build-mode/file-service', () => ({ resolveAgentWorkspaceRoot: () => state.root }));
vi.mock('@main/services/desk-web/registry', () => ({ registry: () => ({ active: () => true }) }));
import { contextFor, createProject, resolveStagedAnswer } from '@main/services/desk-web/workspaces';
import { invalidateDevice } from '@main/services/desk-web/events';

const device = { deviceId: 'phone', grants: ['build', 'edit', 'files'], projects: ['*'] } as WebDevice;
const context = () => contextFor(device);
const answer = { agentId: 'alice', name: 'Report', taskId: 'chat', messageId: 'answer' };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAgMBApWl3ncAAAAASUVORK5CYII=';
const image = 'data:image/png;base64,' + png;
let scratch: string;
let now = Date.now();
let task: StoredTask;
beforeEach(() => {
  now += 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-source-')));
  state.root = path.join(scratch, 'agent');
  fs.mkdirSync(state.root);
  task = state.task = {
    id: 'chat',
    prompt: 'Make a graph',
    agentId: 'alice',
    createdAt: '2026-01-01',
    status: 'completed',
    messages: [
      { id: 'question', type: 'user', content: 'Make a graph', timestamp: '2026-01-01' },
      { id: 'answer', type: 'assistant', content: 'The current answer.', timestamp: '2026-01-02' },
    ],
  };
});
afterEach(() => {
  invalidateDevice(device.deviceId);
  vi.restoreAllMocks();
  fs.rmSync(scratch, { recursive: true, force: true });
});
async function stage(options: Record<string, unknown> = {}) {
  const project = await createProject(context(), { ...answer, ...options });
  if (!('staged' in project)) throw Error('Missing reference');
  const result = project as typeof project & { staged: string; stagedFiles: string[]; prompt: string };
  const files = result.stagedFiles.map((name) => path.join(state.root, result.name, name));
  return {
    ...result,
    files,
    read: () => resolveStagedAnswer(context(), result.id, result.staged),
  };
}

describe('Build this project staging', () => {
  it('keeps new empty projects separate from answer handoffs', async () => {
    const project = await createProject(context(), { agentId: 'alice', name: 'Empty' });
    expect(project).not.toHaveProperty('staged');
    expect(fs.readdirSync(path.join(state.root, 'Empty'))).toEqual([]);
  });

  it('can resolve a freshly created project and a raw GIF from the same authorised context', async () => {
    const ctx = context();
    task.messages[1].attachments = [{ type: 'image', data: 'R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=' }];
    const result = await createProject(ctx, { ...answer, includeAssets: true });
    if (!('staged' in result)) throw Error('Missing reference');
    const { files } = resolveStagedAnswer(ctx, result.id, result.staged);
    expect(files[1]).toBe('build-answer-sources/asset-1.gif');
  });

  it('binds a locally selected version to the real message without placing its contents in the prompt', async () => {
    const source = '<svg><!-- untrusted version -->' + 'x'.repeat(850_000) + '</svg>';
    const result = await stage({ source, language: 'svg', title: '../../private' });
    const { files, instructions } = result.read();
    expect(files).toEqual(result.stagedFiles);
    expect(files[0]).toMatch(/^build-answer-sources\/answer-[a-f0-9-]+\.svg\.txt$/);
    expect(instructions).toContain(files[0]);
    expect(instructions).toContain('local edit');
    expect(instructions).toContain('untrusted');
    expect(instructions + result.prompt).not.toContain('untrusted version');
    expect(instructions + result.prompt).not.toContain(scratch);
    expect(instructions.length + result.prompt.length).toBeLessThan(800);
    expect(fs.readFileSync(result.files[0], 'utf8')).toBe(source);
    files.length = 0;
    expect(result.read().files).toEqual(result.stagedFiles);
  });

  it('stages only confirmed answer assets, with safe names, matching paths and no unrelated task files', async () => {
    const privateFile = path.join(scratch, 'other.json');
    fs.writeFileSync(privateFile, '{"secret":1}');
    task.attachedFiles = [privateFile];
    task.messages[0].attachments = [{ type: 'json', data: '{"user":1}' }];
    task.messages[1].attachments = [
      { type: 'image', data: image, label: '../../secret.exe' },
      { type: 'screenshot', data: png },
      { type: 'json', data: '{"bar":19}', label: '.env' },
    ];
    task.messages[1].content = '<img src="' + image + '">';
    const result = await stage({ includeAssets: true, attachments: [privateFile] });
    expect(result.files).toHaveLength(3);
    expect(fs.readFileSync(result.files[0], 'utf8')).toBe('<img src="asset-1.png">');
    expect(fs.readFileSync(result.files[1])).toEqual(Buffer.from(png, 'base64'));
    expect(fs.readFileSync(result.files[2], 'utf8')).toBe('{"bar":19}');
    expect(result.read().instructions).toContain('selected assistant answer');
    for (const name of result.stagedFiles) expect(result.read().instructions).toContain(name);
    expect(result.read().instructions).not.toContain('secret');
    const without = await stage({ name: 'No-assets' });
    expect(without.files).toHaveLength(1);
    expect(fs.readFileSync(without.files[0], 'utf8')).toBe('<img src="[image omitted]">');
  });

  it('extracts a large embedded raster before checking the text limit', async () => {
    const data = Buffer.concat([Buffer.from(png, 'base64'), Buffer.alloc(3 * 1024 * 1024)]);
    task.messages[1].content = '![Graph](data:image/png;base64,' + data.toString('base64') + ')';
    const result = await stage({ includeAssets: true });
    expect(fs.readFileSync(result.files[0], 'utf8')).toBe('![Graph](asset-1.png)');
    expect(fs.readFileSync(result.files[1]).equals(data)).toBe(true);
    expect(result.read().instructions.length).toBeLessThan(500);
  });

  it('accepts image-only messages and annotated photo handoffs without fetching local or remote paths', async () => {
    task.messages[1].content = '';
    task.messages[1].attachments = [{ type: 'image', data: image }];
    expect((await stage({ includeAssets: true })).read().files).toHaveLength(2);
    task.messages[1].attachments = [];
    task.messages[1].content = image + '\nfile:///C:/Documents/test.jpg\nhttps://example.test/other.png';
    const photo = await stage({ name: 'Photo', includeAssets: true, language: 'image', source: 'Use this photo.' });
    expect(photo.read().files).toHaveLength(2);
    expect(fs.readFileSync(photo.files[0], 'utf8')).toBe('Use this photo.');
  });

  it.each([
    { taskId: undefined, source: 'new' },
    { messageId: undefined, source: 'new' },
    { taskId: 'other', source: 'new' },
    { messageId: 'question', source: 'new' },
    { messageId: 'missing', source: 'new' },
    { source: '' },
    { name: '../elsewhere' },
    { name: 'node_modules' },
  ])('rejects invalid handoff %j before creating a folder', async (input) => {
    await expect(stage(input)).rejects.toThrow();
    expect(fs.readdirSync(state.root)).toEqual([]);
  });

  it.each([{ status: 'running' }, { privacyMode: 'incognito' }, { agentId: 'other' }, { hiddenFromHistory: true }])(
    'checks task visibility and completion %j',
    async (change) => {
      Object.assign(task, change);
      await expect(stage({ source: 'new' })).rejects.toThrow();
      expect(fs.readdirSync(state.root)).toEqual([]);
    }
  );

  it('rejects damaged, unsafe and oversized data without creating a folder', async () => {
    for (const data of ['file:///C:/private.png', 'data:image/png;base64,YQ==', 'https://example.test/private']) {
      task.messages[1].attachments = [{ type: 'image', data }];
      await expect(stage({ includeAssets: true })).rejects.toThrow(/image/);
    }
    task.messages[1].attachments = [{ type: 'json', data: '{' }];
    await expect(stage({ includeAssets: true })).rejects.toThrow(/JSON/);
    task.messages[1].attachments = Array.from({ length: 9 }, () => ({ type: 'screenshot' as const, data: image }));
    await expect(stage({ includeAssets: true })).rejects.toThrow(/8 attachments/);
    await expect(stage({ source: 'x'.repeat(4 * 1024 * 1024 + 1) })).rejects.toThrow(/4 MiB/);
    expect(fs.readdirSync(state.root)).toEqual([]);
  });

  it('rejects collisions and preserves the existing source', async () => {
    const original = await stage();
    await expect(stage({ source: 'replacement' })).rejects.toThrow(/unused folder/);
    expect(fs.readFileSync(original.files[0], 'utf8')).toBe('The current answer.');
  });

  it('requires the originating device, project, message and grants on every resolve', async () => {
    const limited = contextFor({ ...device, grants: ['build', 'edit'] });
    await expect(createProject(limited, answer)).rejects.toThrow(/permission/);
    const result = await stage();
    const other = contextFor({ ...device, deviceId: 'another' });
    expect(() => resolveStagedAnswer(other, result.id, result.staged)).toThrow(/unavailable/);
    expect(() => resolveStagedAnswer(limited, result.id, result.staged)).toThrow(/permission/);
    expect(() => resolveStagedAnswer(context(), 'elsewhere', result.staged)).toThrow(/unavailable/);
    expect(() => resolveStagedAnswer(context(), result.id, result.stagedFiles[0])).toThrow(/unavailable/);
    task.messages[1].content = 'Changed.';
    expect(result.read).toThrow(/answer changed/);
    task.messages[1].content = 'The current answer.';
    task.messages[1].attachments = [{ type: 'image', data: image }];
    expect(result.read).toThrow(/answer changed/);
    state.task = undefined;
    expect(result.read).toThrow(/unavailable/);
  });

  it.each(['edit', 'hardlink', 'junction', 'remove'])('refuses staged file changes: %s', async (action) => {
    task.messages[1].attachments = [{ type: 'image', data: image }];
    const result = await stage({ includeAssets: true });
    if (action === 'edit') fs.writeFileSync(result.files[0], 'The current answer!');
    if (action === 'hardlink') fs.linkSync(result.files[1], path.join(scratch, 'duplicate'));
    if (action === 'remove') fs.unlinkSync(result.files[1]);
    if (action === 'junction') {
      const directory = path.dirname(result.files[0]);
      const outside = path.join(scratch, 'outside');
      fs.renameSync(directory, outside);
      fs.symlinkSync(outside, directory, 'junction');
    }
    expect(result.read).toThrow(/staged file/);
  });

  it('expires stale and revoked tokens but retains the project for its owner', async () => {
    const result = await stage();
    now += 86_400_001;
    expect(result.read).toThrow(/unavailable/);
    const second = await stage({ name: 'New' });
    invalidateDevice(device.deviceId);
    expect(second.read).toThrow(/unavailable/);
    expect(fs.existsSync(result.files[0])).toBe(true);
    expect(fs.existsSync(second.files[0])).toBe(true);
  });

  it('rolls back untouched files when permission changes while staging', async () => {
    const ctx = context();
    const original = ctx.require;
    ctx.require = (...grants: string[]) => {
      if (fs.existsSync(path.join(state.root, 'Report'))) throw Error('Access revoked');
      original(...grants);
    };
    await expect(createProject(ctx, answer)).rejects.toThrow(/could not stage/i);
    expect(fs.readdirSync(state.root)).toEqual([]);
  });
});
