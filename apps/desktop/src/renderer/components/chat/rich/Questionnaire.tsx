import { useState } from 'react';
import { getAccomplish } from '@/lib/accomplish';
import { attachFilesToActivePrompt, getActivePromptAttachmentTarget } from '@/lib/prompt-insertion';
import { useRichAnswer } from './context';
import type { Fields } from './answer-data';

type Field = {
  label: string;
  type: string;
  options?: string[];
  value?: string | number;
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
  when?: { field: string; equals: string };
};
const kinds = [
  'text',
  'number',
  'textarea',
  'date',
  'time',
  'color',
  'range',
  'rating',
  'select',
  'radio',
  'checkbox',
  'multiple',
  'file',
];
function validField(f: Field) {
  return (
    f &&
    typeof f.label === 'string' &&
    f.label.trim() &&
    f.label.length <= 100 &&
    kinds.includes(f.type) &&
    [f.min, f.max, f.step].every((n) => n === undefined || Number.isFinite(n)) &&
    (f.step === undefined || f.step > 0) &&
    (f.min === undefined || f.max === undefined || f.min <= f.max) &&
    (f.when === undefined ||
      (f.when && typeof f.when.field === 'string' && typeof f.when.equals === 'string')) &&
    (f.value === undefined || typeof f.value === 'string' || Number.isFinite(f.value)) &&
    (!['multiple', 'radio', 'select'].includes(f.type) ||
      (Array.isArray(f.options) &&
        f.options.length &&
        f.options.length <= 40 &&
        f.options.every((o) => typeof o === 'string' && o.trim() && o.length <= 180) &&
        new Set(f.options).size === f.options.length))
  );
}

export function validForm(data: Fields) {
  return (
    Array.isArray(data.fields) &&
    data.fields.length > 0 &&
    data.fields.length <= 24 &&
    data.fields.every(validField) &&
    new Set(data.fields.map((f) => f.label)).size === data.fields.length
  );
}

export function Questionnaire({ data }: { data: Fields }) {
  const { draft, mode } = useRichAnswer();
  const fields = data.fields as Field[];
  const [values, set] = useState<Record<number, string[]>>({});
  const [status, notify] = useState('');
  function read(f: Field, i: number): string[] {
    if (values[i]) return values[i];
    if (f.type === 'file' || f.type === 'multiple' || f.type === 'checkbox') return [];
    return [String(f.value ?? (f.type === 'range' ? (f.min ?? 0) : f.type === 'color' ? '#000000' : ''))];
  }
  const visible = new Map<string, string[]>();
  fields.forEach((f, i) => {
    if (!f.when || visible.get(f.when.field)?.includes(f.when.equals)) visible.set(f.label, read(f, i));
  });
  const control = 'w-full rounded-md border border-input bg-background px-2 py-1 text-sm';
  return (
    <form
      className="space-y-3 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (!draft) return;
        if (
          fields.some(
            (f) => visible.has(f.label) && f.required && !visible.get(f.label)?.some((v) => v.trim())
          )
        ) {
          notify('Complete the required fields.');
          return;
        }
        const files = fields.filter((f) => f.type === 'file').flatMap((f) => visible.get(f.label) ?? []);
        if (
          files.length &&
          (getActivePromptAttachmentTarget()?.mode !== mode || !attachFilesToActivePrompt(files))
        ) {
          notify('The composer cannot accept files right now.');
          return;
        }
        draft(
          'My answers for ' +
            data.title +
            '\n' +
            Array.from(
              visible,
              ([label, items]) =>
                label +
                ': ' +
                (items.join(', ') ||
                  (fields.find((f) => f.label === label)?.type === 'checkbox' ? 'No' : '—'))
            ).join('\n')
        );
        notify('Added to your draft for review.');
      }}
    >
      {fields.map((f, i) => {
        const current = visible.get(f.label);
        if (!current) return null;
        const update = (value: string[]) => {
          set((prev) => ({ ...prev, [i]: value }));
          notify('');
        };
        const multiple = f.type === 'multiple' || f.type === 'checkbox';
        const options =
          f.type === 'rating' ? ['1', '2', '3', '4', '5'] : f.type === 'checkbox' ? ['Yes'] : f.options;
        const label = f.label + (f.required ? ' *' : '');
        return (
          <fieldset key={i} className="min-w-0 space-y-1">
            <legend className="mb-1 font-medium">{label}</legend>
            {f.type === 'file' ? (
              <>
                <button
                  type="button"
                  className="ra-btn"
                  onClick={async () => {
                    try {
                      const chosen = await getAccomplish().selectFiles();
                      if (chosen.length) update(chosen);
                    } catch {
                      notify('Could not select files.');
                    }
                  }}
                >
                  Choose attachments
                </button>
                {current.map((path) => (
                  <button
                    type="button"
                    className="ra-btn"
                    key={path}
                    onClick={() => update(current.filter((p) => p !== path))}
                  >
                    {path.split(/[\\/]/).pop()} ×
                  </button>
                ))}
              </>
            ) : multiple || f.type === 'rating' || f.type === 'radio' ? (
              <div className="flex flex-wrap gap-3">
                {options?.map((o) => (
                  <label key={o} className="flex items-center gap-1">
                    <input
                      type={multiple ? 'checkbox' : 'radio'}
                      checked={current.includes(o)}
                      onChange={() =>
                        update(
                          !multiple
                            ? [o]
                            : current.includes(o)
                              ? current.filter((x) => x !== o)
                              : [...current, o]
                        )
                      }
                    />
                    {o}
                  </label>
                ))}
              </div>
            ) : f.type === 'select' ? (
              <select
                aria-label={f.label}
                className={control}
                value={current[0]}
                onChange={(e) => update([e.target.value])}
              >
                <option value="">Select…</option>
                {options?.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea
                maxLength={2000}
                aria-label={f.label}
                className={control}
                value={current[0]}
                onChange={(e) => update([e.target.value])}
              />
            ) : (
              <>
                <input
                  type={f.type}
                  aria-label={f.label}
                  maxLength={500}
                  min={f.min}
                  max={f.max}
                  step={f.step ?? (f.type === 'number' ? 'any' : undefined)}
                  className={control}
                  value={current[0]}
                  onChange={(e) => update([e.target.value])}
                />
                {f.type === 'range' && current[0]}
              </>
            )}
          </fieldset>
        );
      })}
      <div className="flex items-center gap-2">
        <button type="submit" className="ra-btn" disabled={!draft}>
          Add answers to draft
        </button>
        <button
          type="button"
          className="ra-btn"
          onClick={() => {
            set({});
            notify('');
          }}
        >
          Reset
        </button>
      </div>
      <p role="status">{status || 'Review your draft before sending. Do not enter passwords or secrets.'}</p>
    </form>
  );
}
