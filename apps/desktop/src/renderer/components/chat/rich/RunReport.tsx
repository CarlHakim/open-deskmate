import { useMemo, useState } from 'react';
import { getAccomplish } from '@/lib/accomplish';
import { summarizeBuildProgress } from '@/lib/build-task-progress';
import { useRichAnswer } from './context';

export function RunReport({ id }: { id: string }) {
  const {
    messages,
    completed,
    mode,
    budgetId,
    checks,
    changes,
    outputs,
    check,
    review,
    previewProject,
    undo,
  } = useRichAnswer();
  const [tokens, set] = useState<{ scope: string; count: number }>();
  const [confirm, ask] = useState(false);
  const receipts = useMemo(() => {
    if (!completed) return;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.type === 'user') return;
      if (m.type === 'assistant') {
        if (m.id !== id) return;
        return summarizeBuildProgress(messages, false).checks;
      }
    }
  }, [completed, id, messages]);
  if (!receipts) return null;
  const rows = [
    ...receipts,
    ...(checks?.checks || []).map((c) => ({
      label: c.label,
      detail: c.summary,
      status: c.status === 'success' ? 'passed' : c.status,
    })),
    ...(outputs || []).map((f) => ({
      label: f.path,
      detail: f.detail,
      status: f.passed ? 'passed' : 'failed',
    })),
  ];
  if (!rows.length && !changes?.files.length) return null;
  const passed = rows.filter((c) => c.status === 'passed').length;
  return (
    <details
      className="not-prose my-2 rounded-lg border border-border bg-card p-2 text-xs text-card-foreground"
      onToggle={(e) => {
        if (!e.currentTarget.open || !budgetId) return;
        void getAccomplish()
          .getBuildTokenBudget(budgetId)
          .then((s) => set({ scope: budgetId, count: s.used }))
          .catch(() => {});
      }}
    >
      <summary className="cursor-pointer font-medium">
        {mode === 'build' ? 'Build report' : 'Verification report'}
        {changes?.files.length ? ' · ' + changes.files.length + ' files' : ''}
        {rows.length ? ' · ' + passed + '/' + rows.length + ' passed' : ' · No recorded checks'}
      </summary>
      <div className="mt-2 space-y-2">
        {changes && (
          <details>
            <summary className="cursor-pointer">
              Changed files · +{changes.totalAddedLines} −{changes.totalDeletedLines}
            </summary>
            {changes.files.map((f, i) => (
              <div key={i} className="break-all py-0.5">
                {f.relativePath}
              </div>
            ))}
          </details>
        )}
        {rows.map((row, i) => (
          <details key={i}>
            <summary className="cursor-pointer break-words">
              <b
                className={
                  row.status === 'passed'
                    ? 'text-emerald-700 dark:text-teal-300'
                    : row.status === 'failed'
                      ? 'text-destructive'
                      : 'text-muted-foreground'
                }
              >
                {row.status} ·{' '}
              </b>
              {row.label}
            </summary>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words">
              {row.detail || 'No further output recorded.'}
            </pre>
          </details>
        ))}
        {tokens && budgetId === tokens.scope && (
          <div>Task total · {tokens.count.toLocaleString()} tokens</div>
        )}
        <div className="flex flex-wrap gap-1">
          {previewProject && (
            <button className="ra-btn" onClick={previewProject}>
              Open preview
            </button>
          )}
          {review && (
            <button className="ra-btn" onClick={review}>
              Review changes
            </button>
          )}
          {check && (
            <button className="ra-btn" onClick={check}>
              Run checks
            </button>
          )}
          {undo && (
            <button
              className="ra-btn"
              onClick={() => {
                if (confirm) undo();
                ask(!confirm);
              }}
            >
              {confirm ? 'Confirm undo of this checkpoint' : 'Undo changes'}
            </button>
          )}
          {confirm && (
            <button className="ra-btn" onClick={() => ask(false)}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
