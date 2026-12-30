import { createHash, randomUUID } from 'node:crypto';
import {
  createSavedPromptCategory,
  deleteSavedPrompt,
  deleteSavedPromptCategory,
  listSavedPromptCategories,
  listSavedPrompts,
  renameSavedPromptCategory,
  upsertSavedPrompt,
  type SavedPromptRecord,
} from '../../store/savedPrompts';
import { stringField, type WebContext } from './context';

const version = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// The PC store recreates these categories on every read.
const builtIn = new Set(['Build', 'Research', 'Automation', 'Files', 'Connectors', 'Troubleshooting']);
const category = (value: unknown) => stringField(value, 80).trim().replace(/\s+/g, ' ');

function categories(prompts: SavedPromptRecord[]) {
  const names = listSavedPromptCategories();
  return {
    names,
    custom: names.filter((name) => !builtIn.has(name)),
    version: version([names, prompts.map((p) => [p.id, p.category, p.updatedAt])]),
  };
}

export function promptCatalog(ctx: WebContext) {
  if (!ctx.grants.includes('chat')) return { prompts: [] };
  const rows = listSavedPrompts();
  return {
    prompts: rows.map((p) => ({
      id: p.id,
      title: p.title,
      text: p.content,
      category: p.category,
      description: p.description,
      version: version(p),
    })),
    promptCategories: categories(rows),
  };
}

function importPrompts(input: unknown, existing: SavedPromptRecord[]) {
  if (!Array.isArray(input) || input.length > 250) throw new Error('Import up to 250 prompts at once.');
  // Normalize before collision checks, exactly as the desktop store does.
  // A legacy ID padded with spaces must not overwrite an existing prompt.
  const rows = input.map((raw) => ({
    id: stringField(raw?.id).trim(),
    title: stringField(raw?.title, 250).trim(),
    content: stringField(raw?.content, 100000).trim(),
    category: raw?.category === undefined ? undefined : category(raw.category),
    description: raw?.description === undefined ? undefined : stringField(raw.description, 240, true),
  }));
  let added = 0,
    conflicts = 0;
  for (const row of rows) {
    if (existing.some((p) => p.content === row.content && p.title === row.title)) continue;
    if (existing.some((p) => p.id === row.id)) {
      row.title = row.title.slice(0, 239) + ' (imported)';
      if (existing.some((p) => p.content === row.content && p.title === row.title)) continue;
      row.id = randomUUID();
      conflicts++;
    }
    existing.push(upsertSavedPrompt(row));
    added++;
  }
  return { added, conflicts };
}

export function changePrompt(ctx: WebContext, op: string, input: Record<string, unknown>) {
  ctx.require('chat');
  const rows = listSavedPrompts();
  if (op === 'prompt.import') return importPrompts(input.prompts, rows);
  if (op === 'prompt.category') {
    const current = categories(rows);
    if (input.version !== current.version) throw Error('The library changed. Review the categories again.');
    const name = category(input.name);
    const exists = (value: string) => current.names.some((c) => c.toLowerCase() === value.toLowerCase());
    if (input.action === 'create') {
      if (exists(name)) throw Error('This category already exists.');
      createSavedPromptCategory(name);
    } else {
      if (!current.custom.includes(name) || input.confirm !== true)
        throw Error('Confirm changes to a custom category.');
      const target = category(input.target);
      if (input.action === 'rename' && !exists(target)) renameSavedPromptCategory(name, target);
      else if (input.action === 'delete' && current.names.includes(target) && name !== target)
        deleteSavedPromptCategory(name, target);
      else throw Error('Choose a valid category and destination.');
    }
    return true;
  }
  const id = input.id === undefined || input.id === '' ? undefined : stringField(input.id).trim();
  const previous = id ? rows.find((p) => p.id === id) : undefined;
  if (id && (!previous || version(previous) !== input.version))
    throw Error('This prompt changed or was deleted on the PC. Save a copy or reopen the latest version.');
  if (op === 'prompt.delete') {
    if (!id || input.confirm !== true) throw Error('Confirm prompt deletion.');
    return deleteSavedPrompt(id);
  }
  if (op !== 'savePrompt') throw Error('Unknown prompt action.');
  const selected = input.category === undefined ? previous?.category : category(input.category);
  if (selected && !listSavedPromptCategories().includes(selected)) throw Error('Choose an existing category.');
  const saved = upsertSavedPrompt({
    ...previous,
    id,
    updatedAt: undefined,
    category: selected,
    title: stringField(input.title, 250),
    content: stringField(input.text, 100000),
    description:
      input.description === undefined ? previous?.description : stringField(input.description, 240, true),
  });
  return { id: saved.id };
}
