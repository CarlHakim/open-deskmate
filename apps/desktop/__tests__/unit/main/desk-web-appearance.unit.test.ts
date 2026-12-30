import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { content } from '@main/services/desk-web/content';
import type { WebContext } from '@main/services/desk-web/context';
import { currentAgentRevision, webChanged } from '@main/services/desk-web/events';
import { handleWeb } from '@main/services/desk-web/http';
import { deleteAgent, upsertAgent } from '@main/store/agents';

const state = vi.hoisted(() => ({ active: true, stores: [] as { clear(): void }[] }));
vi.mock('electron', () => ({ app: { getPath: () => process.cwd() } }));
vi.mock('electron-store', () => ({
  default: class {
    data: Record<string, unknown> = {};
    constructor(private options: { defaults?: object }) {
      this.clear();
      state.stores.push(this);
    }
    get(key: string) { return structuredClone(this.data[key]); }
    set(key: string, value: unknown) { this.data[key] = structuredClone(value); }
    clear() { this.data = structuredClone(this.options?.defaults ?? {}); }
  },
}));
vi.mock('@main/store/tokenUsage', () => ({}));
vi.mock('@main/store/buildTaskHistory', () => ({}));
vi.mock('@main/store/taskHistory', () => ({}));
vi.mock('@main/store/taskModelOverrides', () => ({}));
vi.mock('@main/store/appSettings', () => ({ getSelectedModel: () => ({ model: 'default' }) }));
vi.mock('@main/store/folderStore', () => ({}));
vi.mock('@main/store/schedules', () => ({ listSchedules: () => [] }));
vi.mock('@main/store/appConnectorExtensions', () => ({ listAppConnectorExtensionConfigs: () => [] }));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({ listGatewayConnectorExtensionConfigs: () => [] }));
vi.mock('@main/store/usageProjects', () => ({ listUsageProjects: () => [] }));
vi.mock('@main/services/usage-summary', () => ({ getUsageSummary: () => ({}) }));
vi.mock('@main/services/user-presence', () => ({}));
vi.mock('@main/services/agent-context', () => ({}));
vi.mock('@main/services/desk-web/prompts', () => ({ promptCatalog: () => ({}) }));
vi.mock('@main/services/desk-web/models', () => ({ webModelCatalog: () => [] }));
vi.mock('@main/services/desk-web/build-history', () => ({}));
vi.mock('@main/services/desk-web/workspaces', () => ({ contextFor: () => ctx }));
vi.mock('@main/services/desk-web/registry', () => ({
  registry: () => ({
    enabled: true,
    lookup: (token: string) => token === 'paired' && state.active ? { deviceId: 'phone' } : undefined,
    active: () => state.active,
  }),
}));

const ctx = {
  grants: [],
  projects: () => [],
  require(...grants: string[]) {
    if (!state.active || grants.length) throw Error('Forbidden');
  },
} as unknown as WebContext;
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const john = { id: 'john', name: 'John' };
const agent = async () => {
  const view = await content(ctx, 'catalog', {}) as { agents: Record<string, string>[] };
  return view.agents.find((a) => a.id === john.id)!;
};
const avatar = (avatarImageId: string, agentId = john.id) =>
  content(ctx, 'agent.avatar', { agentId, avatarImageId });

async function request(payload?: Record<string, unknown>, paired = true) {
  const req = Object.assign(Readable.from(payload ? [Buffer.from(JSON.stringify(payload))] : []), {
    method: payload ? 'POST' : 'GET',
    socket: { localPort: 18888 },
    headers: {
      host: '127.0.0.1:18888', origin: 'http://127.0.0.1:18888',
      cookie: paired ? 'odm_web=paired' : '', 'content-type': 'application/json', 'x-odm-web': '1',
    },
  });
  const res = Object.assign(new EventEmitter(), {
    setHeader: vi.fn(), writeHead: vi.fn(), write: vi.fn(), end: vi.fn(),
  });
  await handleWeb(req as unknown as IncomingMessage, res as unknown as ServerResponse,
    payload ? '/web/request' : '/web/events', true, null);
  return res;
}

describe('Web agent appearance', () => {
  beforeEach(() => {
    state.active = true;
    for (const store of state.stores) store.clear();
  });

  it('only includes selected appearance fields and a small version key in the paired catalog', async () => {
    upsertAgent({
      ...john, avatar: 'character:v1:quantum-cat', avatarColor: '#4db6ac', avatarImageDataUrl: png,
      appearance: { chatBackgroundId: 'graphite-workspace', accentColor: '#ff00ff', answerStyle: 'private' },
      workspaceRoot: 'C:/private', systemPromptAppend: 'Personal notes', description: 'Private profile',
    });
    const row = await agent();
    expect(JSON.parse(JSON.stringify(row))).toEqual({
      ...john, model: 'default', avatar: 'character:v1:quantum-cat', avatarColor: '#4db6ac',
      chatBackgroundId: 'graphite-workspace', avatarImageId: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect((await agent()).avatarImageId).toBe(row.avatarImageId);
    await expect(avatar(row.avatarImageId)).resolves.toBe(png);
    upsertAgent({ ...john, avatar: 'builder:v1:short:beard:cap:armor:goggles', avatarImageDataUrl: undefined });
    expect((await agent()).avatar).toBe('builder:v1:short:beard:cap:armor:goggles');
    await expect(avatar(row.avatarImageId)).rejects.toThrow('no longer');
  });

  it('only serves an exact, up-to-date agent image to a still paired device and never caches the response', async () => {
    upsertAgent({ ...john, avatarImageDataUrl: png });
    upsertAgent({ id: 'kate', name: 'Kate', avatarImageDataUrl: png });
    const { avatarImageId } = await agent();
    const payload = { op: 'agent.avatar', input: { agentId: john.id, avatarImageId } };
    expect((await request(payload, false)).writeHead).toHaveBeenCalledWith(401, expect.anything());
    const paired = await request(payload);
    expect(paired.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Cache-Control': 'no-store' }));
    expect(paired.end).toHaveBeenCalledWith(JSON.stringify(png));
    await expect(avatar(avatarImageId, 'kate')).rejects.toThrow('no longer');
    await expect(avatar(avatarImageId, 'JOHN')).rejects.toThrow('no longer');
    upsertAgent({ ...john, avatarImageDataUrl: gif });
    await expect(avatar(avatarImageId)).rejects.toThrow('no longer');
    const next = (await agent()).avatarImageId;
    await expect(avatar(next)).resolves.toBe(gif);
    state.active = false;
    await expect(avatar(next)).rejects.toThrow('Forbidden');
    state.active = true;
    deleteAgent(john.id);
    await expect(avatar(next)).rejects.toThrow('no longer');
  });

  it.each([
    'file:///C:/Users/private.png', 'https://example.test/agent.png', 'data:image/svg+xml;base64,PHN2Zy8+',
    'data:image/png;base64,PHN2Zy8+', 'data:image/jpeg;base64,????', png.replace('png', 'jpeg'),
  ])('does not advertise profile paths, CSS or malformed image data (%s)', async (avatarImageDataUrl) => {
    upsertAgent({
      ...john, avatar: 'C:/private', avatarColor: 'url(secret)', avatarImageDataUrl,
      appearance: { chatBackgroundId: '../../file.png' },
    });
    expect(JSON.parse(JSON.stringify(await agent()))).toEqual({ ...john, model: 'default' });
    await expect(avatar('0'.repeat(32))).rejects.toThrow('no longer');
  });

  it('sends an initial catalog revision, then only changes it for updates visible to Web', async () => {
    vi.useFakeTimers();
    const stream = await request();
    try {
      const revisions = () => stream.write.mock.calls.map(([text]) => JSON.parse(text.split('data: ')[1]));
      const initial = currentAgentRevision();
      expect(revisions()).toEqual([{ revision: expect.any(Number), agentRevision: initial }]);
      upsertAgent({ ...john, avatar: 'Robot' });
      vi.advanceTimersByTime(400);
      expect(revisions().at(-1).agentRevision).toBe(initial + 1);
      upsertAgent({ ...john, systemPromptAppend: 'private' });
      webChanged();
      vi.advanceTimersByTime(400);
      expect(revisions().at(-1).agentRevision).toBe(initial + 1);
      upsertAgent({ ...john, appearance: { chatBackgroundId: 'robot-workshop' } });
      upsertAgent({ ...john, avatarImageDataUrl: png });
      vi.advanceTimersByTime(400);
      expect(revisions()).toHaveLength(4);
      expect(revisions().at(-1).agentRevision).toBe(initial + 3);
      expect(JSON.stringify(revisions())).not.toMatch(/private|robot-workshop|image\/png/);
      deleteAgent(john.id);
      vi.advanceTimersByTime(400);
      expect(revisions().at(-1).agentRevision).toBe(initial + 4);
    } finally {
      stream.emit('close');
      vi.useRealTimers();
    }
  });
});
