import { useState } from 'react';
import type { Checklist } from './assistance';

function AppendStep({ onAdd, create }: { onAdd: (text: string, name: string) => void; create?: boolean }) {
  const [name, title] = useState('');
  const [text, enter] = useState('');
  return (
    <form
      className="od-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || (create && !name.trim())) return;
        onAdd(text.trim(), name.trim());
        title('');
        enter('');
      }}
    >
      {create && (
        <input
          className="od-input grow"
          required
          maxLength={80}
          aria-label="Checklist name"
          placeholder="Checklist name"
          value={name}
          onChange={(e) => title(e.target.value)}
        />
      )}
      <input
        className="od-input grow"
        required
        maxLength={300}
        aria-label={create ? 'First step' : 'New step'}
        placeholder={create ? 'First step' : 'New step'}
        value={text}
        onChange={(e) => enter(e.target.value)}
      />
      <button className="od-btn" disabled={!text.trim() || (!!create && !name.trim())}>
        {create ? 'Add checklist' : 'Add step'}
      </button>
    </form>
  );
}

export function ChecklistEditor({
  lists,
  edit,
  busy,
  change,
}: {
  lists: Checklist[];
  edit: boolean;
  busy: boolean;
  change: (lists: Checklist[]) => void;
}) {
  const steps = lists.flatMap((list) => list.items);
  if (!lists.length && !edit) return null;
  return (
    <details className="od-block">
      <summary>
        Checklists
        {steps.length > 0 && ' · ' + steps.filter((s) => s.completed).length + ' of ' + steps.length + ' done'}
      </summary>
      <fieldset className="grid gap-3 min-w-0" disabled={busy || !edit}>
        {lists.map((list, i) => {
          const update = (items: Checklist['items']) =>
            change(lists.map((entry, n) => (n === i ? { ...entry, items } : entry)));
          return (
            <section key={i}>
              <h3>{list.name}</h3>
              {list.context && <p className="whitespace-pre-wrap break-words">{list.context}</p>}
              {list.items.map((row, index) => (
                <label key={index} className="od-option">
                  <input
                    type="checkbox"
                    checked={row.completed}
                    onChange={() =>
                      update(
                        list.items.map((step, n) => (n === index ? { ...step, completed: !row.completed } : step))
                      )
                    }
                  />
                  <span>
                    {row.text}
                    <small>{[row.dueDate?.slice(0, 10), ...row.assignees].filter(Boolean).join(' · ')}</small>
                  </span>
                </label>
              ))}
              {edit && list.items.length < 80 && (
                <AppendStep onAdd={(text) => update([...list.items, { text, completed: false, assignees: [] }])} />
              )}
            </section>
          );
        })}
        {edit && lists.length < 20 && (
          <AppendStep
            create
            onAdd={(text, name) => change([...lists, { name, items: [{ text, completed: false, assignees: [] }] }])}
          />
        )}
        {edit && <small>Save the item to keep your checklist changes.</small>}
      </fieldset>
    </details>
  );
}
