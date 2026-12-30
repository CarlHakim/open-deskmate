import { useRef, useState } from 'react';
import { Brain, RefreshCw, Undo2 } from 'lucide-react';
import type { WebCall } from './api';

type Props = { agentId: string; call: WebCall };
type Status = 'automatic' | 'applied' | 'staged' | 'reverted';
type Change = {
  id: string;
  file: string;
  createdAt: string;
  status: Status;
  beforeBytes: number;
  afterBytes: number;
};
type Review = Pick<Change, 'id' | 'file' | 'status'> & {
  version: string;
  before: string | null;
  after: string | null;
  canChange: boolean;
};
const statuses: Record<Status, string> = {
  automatic: 'Automatic',
  applied: 'Applied',
  staged: 'Awaiting review',
  reverted: 'Reverted',
};

export function Memory({ agentId, call }: Props) {
  return <MemoryHistory key={agentId} agentId={agentId} call={call} />;
}

function MemoryHistory({ agentId, call }: Props) {
  const [changes, setChanges] = useState<Change[]>();
  const [review, setReview] = useState<Review>();
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh and check this change on the PC.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const load = async () => {
    setReview(undefined);
    const result = await call<{ changes: Change[] }>('memory.list', { agentId });
    setChanges(result.changes);
  };
  const select = (item: Change) =>
    run(async () => {
      setReview(undefined);
      const result = await call<Review>('memory.list', { agentId, changeId: item.id });
      setReview(result);
    });
  const modify = (op: 'apply' | 'rollback') =>
    run(async () => {
      if (!review) return;
      const discard = review.status === 'staged' && op === 'rollback';
      const question = discard
        ? 'Discard this proposal without changing the saved file?'
        : op === 'apply'
          ? 'Apply the proposed version on the PC?'
          : review.before === null
            ? 'Undo this addition? The memory file will be removed if it has no newer edits.'
            : 'Restore the earlier version on the PC? Newer edits will block the rollback.';
      if (!window.confirm(review.file + '\n' + question)) return;
      await call('memory.' + op, { agentId, changeId: review.id, version: review.version, confirm: op });
      setNotice(discard ? 'Proposal discarded.' : op === 'apply' ? 'Memory updated.' : 'Memory change undone.');
      await load();
    });
  const shown = changes?.filter((c) => !filter || c.status === filter);
  return (
    <section className="od-block" aria-label="Agent memory review">
      <div className="od-row">
        <Brain size={18} />
        <strong className="grow">Agent memory</strong>
        <button className="od-btn" disabled={busy || !agentId} onClick={() => void run(load)}>
          {changes ? (
            <>
              <RefreshCw size={16} />
              Refresh
            </>
          ) : (
            'Review changes'
          )}
        </button>
      </div>
      <p>Review saved changes for this agent. Open an entry to compare both versions before making a decision.</p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {changes && (
        <>
          <div className="od-row">
            <select
              className="od-input grow"
              aria-label="Filter memory changes"
              value={filter}
              disabled={busy}
              onChange={(event) => {
                setFilter(event.target.value);
                setReview(undefined);
              }}
            >
              <option value="">All changes</option>
              {Object.entries(statuses).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <button
              className="od-quiet"
              disabled={busy}
              onClick={() => {
                setReview(undefined);
                setChanges(undefined);
                setFilter('');
              }}
            >
              Hide history
            </button>
          </div>
          {!shown?.length && <p>No matching changes are available for this workspace.</p>}
          {shown?.map((c) => (
            <div className="od-event" key={c.id}>
              <button
                className="od-plain od-entry"
                disabled={busy}
                aria-expanded={review?.id === c.id}
                onClick={() => {
                  if (review?.id === c.id) setReview(undefined);
                  else void select(c);
                }}
              >
                <span>
                  {c.file} · {statuses[c.status]}
                  <small>
                    {new Date(c.createdAt).toLocaleString()} · {c.beforeBytes} → {c.afterBytes} bytes
                  </small>
                </span>
              </button>
              {review?.id === c.id && (
                <>
                  <strong>Before</strong>
                  <pre>{review.before === null ? 'No file' : review.before || 'Empty file'}</pre>
                  <strong>{review.status === 'staged' ? 'Proposed' : 'After'}</strong>
                  <pre>{review.after === null ? 'File removed' : review.after || 'Empty file'}</pre>
                  {review.status !== 'reverted' &&
                    (review.canChange ? (
                      <div className="od-row">
                        {review.status === 'staged' && (
                          <button className="od-btn primary" disabled={busy} onClick={() => void modify('apply')}>
                            Apply proposal
                          </button>
                        )}
                        <button className="od-btn" disabled={busy} onClick={() => void modify('rollback')}>
                          <Undo2 size={16} />
                          {review.status === 'staged' ? 'Discard proposal' : 'Undo change'}
                        </button>
                      </div>
                    ) : (
                      <small>Approve or undo changes in Settings on your PC.</small>
                    ))}
                </>
              )}
            </div>
          ))}
          <small>
            Only changes from this agent’s approved workspace appear here. Review older or unavailable entries on
            the PC.
          </small>
        </>
      )}
    </section>
  );
}
