import { beforeEach, describe, expect, it, vi } from 'vitest';
import { content } from '@main/services/desk-web/content';
import { setWebTaskWindow } from '@main/services/desk-web/tasks-window';
import type { WebContext } from '@main/services/desk-web/context';
import type { Folders } from '../../../src/renderer/desk-web/web-state';
import {
  clearFolderStore,
  createFolder,
  getFolder,
  getTaskFolder,
  setTaskFolder,
  updateFolder,
} from '@main/store/folderStore';

vi.mock('electron', () => ({ app: {} }));
const state = vi.hoisted(() => ({ send: vi.fn(), write: vi.fn() }));
// Use the actual folder store and an isolated in-memory backend.
vi.mock('electron-store', () => ({
  default: class {
    data = new Map<string, unknown>();
    get(key: string) {
      return structuredClone(this.data.get(key));
    }
    set(key: string | Record<string, unknown>, value?: unknown) {
      state.write(key);
      const entries = typeof key === 'string' ? { [key]: value } : key;
      for (const [name, data] of Object.entries(entries)) this.data.set(name, structuredClone(data));
    }
    clear() {
      this.data.clear();
    }
  },
}));
vi.mock('@main/store/agents', () => ({ listAgents: () => [{ id: 'one' }, { id: 'two' }] }));
vi.mock('@main/store/tokenUsage', () => ({}));
vi.mock('@main/store/buildTaskHistory', () => ({}));
vi.mock('@main/store/taskModelOverrides', () => ({}));
vi.mock('@main/store/appSettings', () => ({}));
vi.mock('@main/store/taskHistory', () => ({
  getTaskList: () => [
    { id: 'visible', agentId: 'one' },
    { id: 'outside', agentId: 'one', buildMode: true },
    { id: 'build', agentId: 'one', buildMode: true },
  ],
}));
vi.mock('@main/store/savedPrompts', () => ({}));
vi.mock('@main/store/schedules', () => ({}));
vi.mock('@main/store/appConnectorExtensions', () => ({}));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({}));
vi.mock('@main/store/usageProjects', () => ({}));
vi.mock('@main/services/model-providers', () => ({}));
vi.mock('@main/services/usage-summary', () => ({
  getUsageSummary: (period: string) => ({ period, currency: 'GBP', cost: 2 }),
}));
vi.mock('@main/services/user-presence', () => ({}));
vi.mock('@main/services/desk-web/workspaces', () => ({
  visibleTask: (ctx: WebContext, id: string) => {
    const task = { id, agentId: 'one', buildMode: id === 'build', privacyMode: id === 'private' ? 'incognito' : 'normal' };
    if (id === 'missing' || !ctx.visible(task as Parameters<WebContext['visible']>[0])) throw Error('Unavailable');
    return task;
  },
}));
vi.mock('@main/services/agent-context', () => ({}));

function web(grants = ['history']) {
  return {
    grants,
    visible: (t: { id: string }) => t.id !== 'outside',
    require(...keys: string[]) {
      if (keys.some((key) => !grants.includes(key))) throw new Error('Denied');
    },
  } as WebContext;
}
const one = { agentId: 'one' };
const read = async () => (await content(web(), 'folders', one)) as Folders;

describe('paired conversation folders and PC usage', () => {
  beforeEach(() => {
    clearFolderStore();
    state.write.mockReset();
    state.send.mockReset();
    setWebTaskWindow(() => ({
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: state.send },
    }) as any);
  });

  it('creates a project and files its chat in one save with a usable version, then moves and unfiles it', async () => {
    const original = createFolder({ name: 'Existing', usageProjectId: 'private' }, 'one');
    setTaskFolder('visible', original.id);
    state.write.mockClear();
    const created = await content(web(), 'folder.create', {
      ...one, name: 'Research', icon: 'Book', taskId: 'visible', usageProjectId: 'ignore',
    }) as Folders['folders'][number];
    expect(state.write).toHaveBeenCalledOnce();
    expect(getTaskFolder('visible')).toBe(created.id);
    expect(getFolder(created.id)?.usageProjectId).toBeNull();
    const view = await read();
    expect(view.folders.find((f) => f.id === created.id)).toEqual(created);
    expect(view.assignments).toEqual({ visible: created.id });
    expect(state.send.mock.calls).toEqual([['folder:changed']]);
    const move = (folderId: string | null) =>
      content(web(), 'folder.assign', { ...one, folderId, taskId: 'visible' });
    await move(original.id);
    expect(getTaskFolder('visible')).toBe(original.id);
    await move(null);
    expect(getTaskFolder('visible')).toBeNull();
    expect(state.send).toHaveBeenCalledTimes(3);
    expect(getFolder(original.id)?.usageProjectId).toBe('private');
  });

  it('leaves the previous project assignment intact and sends no event when the atomic write fails', async () => {
    const previous = createFolder({ name: 'Keep' }, 'one');
    setTaskFolder('visible', previous.id);
    const initial = await read();
    state.write.mockImplementationOnce(() => { throw Error('Store locked'); });
    await expect(content(web(), 'folder.create', { ...one, taskId: 'visible', name: 'New' }))
      .rejects.toThrow('Store locked');
    expect(await read()).toEqual(initial);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('rejects invalid chat targets and stale permissions before changing either record', async () => {
    const file = (ctx: WebContext, taskId: unknown, agentId = 'one') =>
      content(ctx, 'folder.create', { agentId, taskId, name: 'Research' });
    for (const id of ['build', 'private', 'outside', 'missing', null, '', 123])
      await expect(file(web(['history', 'build']), id)).rejects.toThrow();
    await expect(file(web(), 'visible', 'two')).rejects.toThrow('this agent');
    await expect(file(web([]), 'visible')).rejects.toThrow('Denied');
    const stale = web();
    stale.visible = () => { stale.grants.length = 0; return true; };
    await expect(file(stale, 'visible')).rejects.toThrow('Denied');
    expect(state.write).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
    expect(await read()).toEqual({ folders: [], assignments: {} });
  });

  it('validates existing destinations and preserves the existing Build assignment permission check', async () => {
    const foreign = createFolder({ name: 'Private' }, 'two');
    const own = createFolder({ name: 'Existing' }, 'one');
    const input = { ...one, taskId: 'visible', folderId: foreign.id };
    await expect(content(web(), 'folder.assign', input)).rejects.toThrow('Unknown folder');
    await expect(content(web([]), 'folder.assign', { ...input, folderId: null })).rejects.toThrow('Denied');
    await expect(content(web(), 'folder.assign', { ...input, taskId: 'private', folderId: null })).rejects.toThrow();
    expect(state.send).not.toHaveBeenCalled();
    await content(web(['history', 'build']), 'folder.assign', { ...input, taskId: 'build', folderId: own.id });
    expect(getTaskFolder('build')).toBe(own.id);
  });

  it('creates a styled folder and only allows metadata updates for its current agent and version', async () => {
    await content(web(), 'folder.create', {
      ...one,
      name: ' Projects ',
      icon: 'Briefcase',
      color: '#5c9eff',
    });
    const original = (await read()).folders[0];
    expect(original).toMatchObject({ name: 'Projects', icon: 'Briefcase', color: '#5c9eff' });
    updateFolder(original.id, { usageProjectId: 'keep', assigneeIds: ['private'] });
    const data = {
      ...one,
      folderId: original.id,
      version: original.version,
      name: 'New',
      color: null,
      icon: 'Music',
    };
    await expect(content(web(), 'folder.update', data)).rejects.toThrow('changed');
    const refreshed = (await read()).folders[0];
    expect(refreshed).not.toHaveProperty('assigneeIds');
    const edit = { ...data, version: refreshed.version };
    await expect(content(web(), 'folder.update', { ...edit, agentId: 'two' })).rejects.toThrow();
    await expect(content(web([]), 'folder.update', edit)).rejects.toThrow('Denied');
    await content(web(), 'folder.update', { ...edit, usageProjectId: 'malicious' });
    expect(getFolder(original.id)).toMatchObject({
      name: 'New',
      icon: 'Music',
      usageProjectId: 'keep',
      assigneeIds: ['private'],
    });
    expect(getFolder(original.id)?.color).toBeUndefined();
  });

  it('requires confirmation and a current set of assignments before removing only the folder', async () => {
    const { id } = createFolder({ name: 'Example' }, 'one');
    const remove = { ...one, folderId: id, version: (await read()).folders[0].version };
    await expect(content(web(), 'folder.delete', remove)).rejects.toThrow('Confirm');
    await content(web(), 'folder.assign', { ...one, folderId: id, taskId: 'visible' });
    await expect(content(web(), 'folder.delete', { ...remove, confirm: true })).rejects.toThrow('changed');
    await content(web(), 'folder.delete', {
      ...remove,
      version: (await read()).folders[0].version,
      confirm: true,
    });
    expect(getTaskFolder('visible')).toBeNull();
    expect(getFolder(id)).toBeUndefined();
  });

  it('hides off-project assignments, rejects cross-agent assignment and protects Build folders', async () => {
    const { id } = createFolder({ name: 'Example' }, 'one');
    const remove = async () =>
      content(web(), 'folder.delete', {
        ...one,
        folderId: id,
        version: (await read()).folders[0].version,
        confirm: true,
      });
    const assign = { folderId: id, taskId: 'visible' };
    await expect(content(web(), 'folder.assign', { ...assign, agentId: 'two' })).rejects.toThrow();
    await expect(content(web(), 'folder.assign', { ...one, ...assign, taskId: 'build' })).rejects.toThrow('Denied');
    setTaskFolder('outside', id);
    expect((await read()).assignments).toEqual({});
    await expect(remove()).rejects.toThrow('outside');
    setTaskFolder('outside', null);
    setTaskFolder('build', id);
    await expect(remove()).rejects.toThrow('Denied');
    expect(getFolder(id)?.name).toBe('Example');
  });

  it('rejects invalid names, colours, icons and missing agents', async () => {
    for (const data of [{ name: ' ' }, { icon: '<script>' }, { color: 'url(a)' }, { agentId: 'missing' }]) {
      await expect(content(web(), 'folder.create', { ...one, name: 'Example', ...data })).rejects.toThrow();
    }
    expect((await read()).folders).toEqual([]);
  });

  it('reads only day, week or month summaries in the configured currency', async () => {
    for (const period of ['day', 'week', 'month']) {
      expect(await content(web([]), 'usage', { period })).toEqual({ period, currency: 'GBP', cost: 2 });
    }
    await expect(content(web(), 'usage', { period: 'year' })).rejects.toThrow('period');
  });
});
