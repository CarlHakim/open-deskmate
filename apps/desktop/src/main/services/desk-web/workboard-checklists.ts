import { randomUUID } from 'node:crypto';
import type { UsageProjectWorkItem, UsageProjectWorkItemChecklistList } from '@accomplish/shared';
import { stringField } from './context';

export function itemLists(item: UsageProjectWorkItem): UsageProjectWorkItemChecklistList[] {
  // The desktop also saves a flattened copy for older readers.
  if (item.checklistLists?.length) return item.checklistLists;
  return item.checklist?.length
    ? [{ id: 'legacy', name: 'Checklist', items: item.checklist, createdAt: item.createdAt }]
    : [];
}

// Bound to a reviewed item revision. Append and check only. Preserve IDs,
// assignments, dates, context and annotations on the PC.
export function checklistUpdate(item: UsageProjectWorkItem, input: unknown) {
  if (input === undefined) return {};
  const previous = itemLists(item);
  if (!Array.isArray(input) || input.length < previous.length || input.length > 20)
    throw Error('Keep all existing checklists and use up to 20 lists.');
  const now = new Date().toISOString();
  const checklistLists = input.map((list, i): UsageProjectWorkItemChecklistList => {
    const before = previous[i];
    const name = stringField(list?.name, 80).trim();
    if (
      (before && before.name !== name) ||
      !Array.isArray(list.items) ||
      list.items.length < (before?.items.length ?? 1) ||
      list.items.length > 80
    )
      throw Error('Keep existing checklist entries and use up to 80 steps per list.');
    const items = list.items.map((row: { text: unknown; completed: unknown }, n: number) => {
      const step = before?.items[n];
      const text = stringField(row?.text, 300).trim();
      if ((step && step.text !== text) || typeof row.completed !== 'boolean')
        throw Error('Keep the original checklist text and choose a completion state.');
      if (!step) return { id: randomUUID(), text, completed: row.completed, createdAt: now };
      return row.completed === step.completed ? step : { ...step, completed: row.completed, updatedAt: now };
    });
    if (!before) return { id: randomUUID(), name, items, createdAt: now };
    return items.every((step: unknown, n: number) => step === before.items[n])
      ? before
      : { ...before, updatedAt: now, items };
  });
  return { checklistLists, checklist: checklistLists.flatMap((list) => list.items) };
}
