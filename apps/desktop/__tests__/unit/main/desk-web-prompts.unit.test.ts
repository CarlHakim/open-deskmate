import { beforeEach, describe, expect, it, vi } from 'vitest';
import { changePrompt, promptCatalog } from '@main/services/desk-web/prompts';
import type { WebContext } from '@main/services/desk-web/context';
import { deleteSavedPrompt, listSavedPrompts, upsertSavedPrompt } from '@main/store/savedPrompts';

vi.mock('electron-store', () => ({
  default: class {
    data = new Map<string, unknown>();
    get(key: string) {
      return structuredClone(this.data.get(key));
    }
    set(key: string, value: unknown) {
      this.data.set(key, structuredClone(value));
    }
  },
}));
function context(allow: boolean) {
  return {
    grants: allow ? ['chat'] : [],
    require: (...keys: string[]) => {
      if (!allow || !keys.includes('chat')) throw Error('Forbidden');
    },
  } as WebContext;
}
const ctx = context(true);
const first = () => promptCatalog(ctx).prompts[0];
const categories = () => promptCatalog(ctx).promptCategories!;
const change = (op: string, data: Record<string, unknown>) => changePrompt(ctx, op, data);
describe('Saved browser prompts', () => {
  beforeEach(() => {
    for (const prompt of listSavedPrompts()) deleteSavedPrompt(prompt.id);
    upsertSavedPrompt({
      id: 'key',
      title: 'Template',
      content: 'Keep me',
      category: 'Research',
      color: '#334455',
      updatedAt: '2021-01-01',
    });
  });
  it('keeps content and mutations unavailable without Chat', () => {
    expect(promptCatalog(context(false))).toEqual({ prompts: [] });
    for (const op of ['savePrompt', 'prompt.delete', 'prompt.category', 'prompt.import'])
      expect(() => changePrompt(context(false), op, {})).toThrow('Forbidden');
  });
  it('preserves styling, advances the update time and prevents stale changes or recreation', () => {
    const original = first();
    change('savePrompt', { ...original, text: 'My new version', category: 'Files', color: '#ff0011' });
    expect(listSavedPrompts()[0]).toMatchObject({
      content: 'My new version',
      category: 'Files',
      color: '#334455',
    });
    expect(listSavedPrompts()[0].updatedAt).not.toBe('2021-01-01');
    expect(() => change('savePrompt', { ...original, id: ' key ' })).toThrow('changed');
    expect(() => change('prompt.delete', { ...original, confirm: true })).toThrow('changed');
    expect(() => change('prompt.delete', first())).toThrow('Confirm');
    const latest = first();
    change('prompt.delete', { ...latest, confirm: true });
    expect(() => change('savePrompt', latest)).toThrow('deleted');
  });
  it('retains the original and imports a padded colliding ID only once', () => {
    const input = {
      prompts: [{ title: 'Template ', content: 'New content ', id: ' key ', category: 'Writing' }],
    };
    expect(change('prompt.import', input)).toEqual({ added: 1, conflicts: 1 });
    expect(change('prompt.import', input)).toEqual({ added: 0, conflicts: 0 });
    expect(listSavedPrompts()).toHaveLength(2);
    expect(listSavedPrompts().find((row) => row.id === 'key')?.content).toBe('Keep me');
    expect(first().category).toBe('Writing');
  });
  it('guards category edits, confirms affected items and moves prompts without deleting them', () => {
    const apply = (data: Record<string, unknown>) =>
      change('prompt.category', { version: categories().version, ...data });
    apply({ name: 'Weekly', action: 'create' });
    const old = categories().version;
    change('savePrompt', { ...first(), category: 'Weekly' });
    const rename = { name: 'Weekly', action: 'rename', target: 'Daily', confirm: true };
    expect(() => apply({ ...rename, version: old })).toThrow('changed');
    expect(() => apply({ ...rename, confirm: false })).toThrow('Confirm');
    expect(() => apply({ ...rename, name: 'Build' })).toThrow('custom');
    apply(rename);
    expect(first().category).toBe('Daily');
    apply({ name: 'Daily', action: 'delete', target: 'Research', confirm: true });
    expect(first().category).toBe('Research');
    expect(categories().custom).not.toContain('Daily');
  });
});
