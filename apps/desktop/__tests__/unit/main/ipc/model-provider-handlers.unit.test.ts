import { expect, it, vi } from 'vitest';
import type { ProviderConfig } from '@accomplish/shared';
import { registerModelProviderHandlers } from '@main/ipc/model-provider-handlers';

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<ProviderConfig[]>>());
vi.mock('@main/ipc/register-handler', () => ({ handle: handlers.set.bind(handlers) }));
vi.mock('@main/opencode/subscriptions', () => ({ isPlan: () => false, connectedSubscriptions: () => [] }));
vi.mock('@main/store/appSettings', () => ({ getOllamaConfig: () => undefined }));
vi.mock('@main/services/toolsets', () => ({ getDefaultToolsetIdsForOllamaToolMode: () => [] }));
vi.mock('electron-store', () => ({
  default: class {
    data: Record<string, unknown> = {};
    get(key: string) { return structuredClone(this.data[key]); }
    set(key: string, value: unknown) { this.data[key] = structuredClone(value); }
  },
}));

it('replaces only the edited provider list and leaves other providers and additive saves intact', async () => {
  registerModelProviderHandlers();
  const save = (id: string, ids: string[], replaceModels = false) => handlers.get('model-providers:upsert')!({}, {
    id, name: id, baseUrl: 'https://example.com/v1', requiresApiKey: false, replaceModels,
    models: ids.map(model => ({ id: model, displayName: model })),
  });
  const read = async (id: string, catalog = 'custom:list') => {
    const providers = await handlers.get('model-providers:' + catalog)!({});
    return providers.find(provider => provider.id === id)?.models.map(model => model.id);
  };
  await save('alpha', ['one', 'two']);
  await save('beta', ['two']);
  await save('alpha', ['three']);
  expect(await read('alpha')).toEqual(['one', 'two', 'three']);
  await save('alpha', ['three', 'one'], true);
  expect(await read('alpha')).toEqual(['three', 'one']);
  expect(await read('alpha', 'list')).toEqual(['three', 'one']);
  expect(await read('beta')).toEqual(['two']);
  await expect(save('alpha', [], true)).rejects.toThrow('at least one model');
  expect(await read('alpha')).toEqual(['three', 'one']);
});
