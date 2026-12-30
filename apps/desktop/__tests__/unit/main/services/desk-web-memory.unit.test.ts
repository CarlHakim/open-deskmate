import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { memory } from '@main/services/desk-web/memory';
import { clearMemoryChangeHistory, recordMemoryChange, getMemoryChange } from '@main/store/memoryChangeHistory';
import type { WebContext } from '@main/services/desk-web/context';

const state = vi.hoisted(() => ({ root: '', agentId: 'test' }));
// Keep the real desktop snapshot comparisons and file writes. Replace only
// persistent settings and external providers, with no user profile access.
vi.mock('electron-store', () => ({
  default: class {
    data = new Map();
    get(key: string) {
      return this.data.get(key);
    }
    set(key: string, value: unknown) {
      this.data.set(key, value);
    }
  },
}));
vi.mock('@main/store/appSettings', () => ({}));
vi.mock('@main/store/secureStorage', () => ({}));
vi.mock('@main/services/summarizer', () => ({}));
vi.mock('@main/services/model-providers', () => ({}));
vi.mock('@main/services/openai-compatible', () => ({}));
vi.mock('@main/services/agent-context', () => ({
  getAgentContext: () => ({ agentId: state.agentId, workspaceRoot: state.root }),
}));
vi.mock('@main/store/taskHistory', () => ({
  getTask: (id: string) => ({ agentId: 'test', id, privacyMode: id === 'private' ? 'incognito' : 'normal' }),
}));

const all = ['history', 'trusted', 'files', 'approve', 'edit'];
function context(grants = all, project = state.root) {
  return {
    active: () => true,
    grants,
    projects: () => [{ agentId: 'test', id: 'p' }],
    project: () => ({ agentId: 'test', root: project }),
    visible: (task: { id: string }) => task.id !== 'hidden',
    require(...required: string[]) {
      for (const key of required) if (!grants.includes(key)) throw Error('Missing ' + key);
    },
  } as unknown as WebContext;
}
const call = (op: string, input: Record<string, unknown> = {}, ctx = context()) =>
  memory(ctx, op, { agentId: 'test', ...input });
const create = (name = 'USER.md', taskId?: string, agentId = 'test') =>
  recordMemoryChange({
    kind: 'user',
    mode: 'replace',
    status: 'staged',
    agentId,
    filePath: path.join(state.root, name),
    taskId,
    beforeExists: true,
    beforeContent: 'original',
    afterExists: true,
    afterContent: 'proposed',
  });
const text = () => fs.readFileSync(path.join(state.root, 'USER.md'), 'utf8');
const read = async (id: string) =>
  (await call('list', { changeId: id })) as { version: string; canChange: boolean };
beforeEach(() => {
  state.root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-memory-')));
  clearMemoryChangeHistory();
  fs.writeFileSync(path.join(state.root, 'USER.md'), 'original');
});
afterEach(() => fs.rmSync(state.root, { force: true, recursive: true }));

describe('trusted memory review', () => {
  it('lists only authorised agent metadata and loads text only for the selected change', async () => {
    const approved = create('USER.md', 'visible');
    create('USER.md', 'private');
    create('USER.md', 'hidden');
    create('USER.md', undefined, 'other');
    create('other.md');
    create('../outside.md');
    const list = (await call('list')) as { changes: unknown[] };
    expect(list.changes).toHaveLength(1);
    expect(list.changes[0]).toMatchObject({ id: approved.id, file: 'USER.md' });
    expect(JSON.stringify(list)).not.toContain('proposed');
    expect(JSON.stringify(list)).not.toContain('filePath');
    expect(await read(approved.id)).toMatchObject({ before: 'original', after: 'proposed', canChange: true });
    await expect(call('list', { agentId: 'missing' })).rejects.toThrow(/agent/);
    await expect(call('list', {}, context(all, path.join(state.root, 'nested')))).rejects.toThrow(/workspace/);
  });
  it.each(['trusted', 'history', 'files'])('requires %s for the list and details', async (key) => {
    const item = create();
    const ctx = context(all.filter((k) => k !== key));
    await expect(call('list', {}, ctx)).rejects.toThrow(key);
    await expect(call('list', { changeId: item.id }, ctx)).rejects.toThrow(key);
  });
  it.each(['approve', 'edit'])('requires %s for both mutations', async (key) => {
    const item = create();
    const ctx = context(all.filter((k) => k !== key));
    const input = { changeId: item.id, version: (await read(item.id)).version };
    await expect(call('list', input, ctx)).resolves.toMatchObject({ canChange: false });
    for (const op of ['apply', 'rollback'])
      await expect(call(op, { ...input, confirm: op }, ctx)).rejects.toThrow(key);
    expect(text()).toBe('original');
  });
  it('applies and rolls back through the desktop store only after reviewing the current version', async () => {
    const item = create();
    const input = { changeId: item.id, version: (await read(item.id)).version };
    await expect(call('apply', input)).rejects.toThrow(/Confirm/);
    await expect(call('apply', { ...input, confirm: 'apply', version: 'stale' })).rejects.toThrow(/review/);
    await expect(call('apply', { ...input, confirm: 'apply' })).resolves.toMatchObject({ status: 'applied' });
    expect(text()).toBe('proposed');
    await expect(call('rollback', { ...input, confirm: 'rollback' })).rejects.toThrow(/review/);
    await call('rollback', { ...input, version: (await read(item.id)).version, confirm: 'rollback' });
    expect(text()).toBe('original');
    expect(getMemoryChange(item.id)?.status).toBe('reverted');
  });
  it('keeps newer local edits and never allows an override, including a forged allowDirty request', async () => {
    const item = create();
    const input = { changeId: item.id, version: (await read(item.id)).version };
    fs.writeFileSync(item.filePath, 'edited on PC');
    await expect(call('apply', { ...input, allowDirty: true, confirm: 'apply' })).rejects.toThrow(/newer|recent/);
    expect(text()).toBe('edited on PC');
    expect(getMemoryChange(item.id)?.status).toBe('staged');
    await call('rollback', { ...input, confirm: 'rollback' });
    expect(text()).toBe('edited on PC');
    expect(getMemoryChange(item.id)?.status).toBe('reverted');
  });
  it('blocks a hard link added after review', async () => {
    const item = create();
    const { version } = await read(item.id);
    fs.linkSync(item.filePath, path.join(state.root, 'other'));
    await expect(call('apply', { changeId: item.id, version, confirm: 'apply' })).rejects.toThrow(/review/);
    expect(text()).toBe('original');
  });
});
