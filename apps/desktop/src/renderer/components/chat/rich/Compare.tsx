import { diffLines, diffWordsWithSpace } from 'diff';
import { useMemo, useState } from 'react';

export function Compare({
  before,
  after,
  lines = false,
  apply,
  label = 'Use selected changes',
}: {
  before: string;
  after: string;
  lines?: boolean;
  apply?: (text: string) => void;
  label?: string;
}) {
  const changes = useMemo(() => {
    const limits = { timeout: 100, maxEditLength: 1000 };
    return lines ? diffLines(before, after, limits) : diffWordsWithSpace(before, after, limits);
  }, [before, after, lines]);
  const [rejected, set] = useState(new Set<number>());
  const [split, side] = useState(false);
  if (!changes)
    return <p>These versions are too different for inline review. Open each source to compare.</p>;
  let group = 0;
  const parts = changes.map((part, index) => {
    const edit = part.added || part.removed;
    if (edit && (index === 0 || !(changes[index - 1].added || changes[index - 1].removed))) group++;
    return { ...part, group: edit ? group : 0 };
  });
  const result = parts
    .map((p) => (!p.group || (rejected.has(p.group) ? p.removed : p.added) ? p.value : ''))
    .join('');
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="ra-btn" onClick={() => side(!split)}>
          {split ? 'Inline diff' : 'Split diff'}
        </button>
        {group ? (
          <span>
            {group - rejected.size} of {group} changes selected
          </span>
        ) : (
          <span>Identical</span>
        )}
      </div>
      <div className={split ? 'grid grid-cols-2 gap-2' : ''}>
        {(split ? ['Before', 'After'] : ['Changes']).map((view) => (
          <div key={view} className="min-w-0 whitespace-pre-wrap break-words rounded border p-2 font-mono">
            {split && <b className="mb-1 block font-sans">{view}</b>}
            {parts.map((p, i) => {
              if (!p.group) return p.value;
              if ((view === 'Before' && p.added) || (view === 'After' && p.removed)) return null;
              const id = p.group;
              return (
                <button
                  type="button"
                  key={i}
                  aria-pressed={!rejected.has(id)}
                  title={rejected.has(id) ? 'Accept change' : 'Reject change'}
                  onClick={() => {
                    const next = new Set(rejected);
                    if (!next.delete(id)) next.add(id);
                    set(next);
                  }}
                  className={
                    (p.added
                      ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-500/15 text-red-800 line-through dark:text-red-300') +
                    ' max-w-full whitespace-pre-wrap text-left align-baseline aria-[pressed=false]:opacity-40'
                  }
                >
                  {p.value}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {group > 0 && (
        <>
          <p className="text-muted-foreground">Click a change to accept or reject it.</p>
          <button type="button" className="ra-btn" onClick={() => void navigator.clipboard.writeText(result)}>
            Copy result
          </button>
          {apply && (
            <button
              className="ra-btn"
              type="button"
              disabled={before === result}
              onClick={() => apply(result)}
            >
              {label}
            </button>
          )}
        </>
      )}
    </div>
  );
}
