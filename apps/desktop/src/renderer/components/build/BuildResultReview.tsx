import { useState } from 'react';
import type { Task } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAccomplish } from '@/lib/accomplish';

export function BuildResultReview({ task, agentId, onDecision, onRepair }: {
  task: Task; agentId: string; onDecision: (updated: Task) => void; onRepair: (feedback: string) => void;
}) {
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const receipt = task.result?.buildReview;
  if (!receipt || receipt.status === 'accepted') return null;
  async function decide(accept: boolean) {
    if (!receipt || busy) return;
    setBusy(true);
    setError('');
    try { onDecision(await getAccomplish().decideBuildReview({ taskId: task.id, agentId, reviewId: receipt.id, accept, feedback })); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save your decision.'); }
    finally { setBusy(false); }
  }
  return <section aria-label="Build acceptance review" className="mb-1 space-y-1 rounded-md border p-2 text-xs">
    <strong>{receipt.status === 'pending' ? 'Ready for your review' : 'Changes requested'}</strong>
    <p>{receipt.feedback || receipt.criterion}</p>
    {receipt.status === 'pending' ? <>
      <Input aria-label="Review feedback" className="h-7" placeholder="What needs to change? (optional)"
        value={feedback} maxLength={2000} onChange={event => setFeedback(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => void decide(true)}>Accept result</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void decide(false)}>Request changes</Button>
      </div>
    </> : <Button type="button" size="sm" variant="outline" onClick={() => onRepair(receipt.feedback || receipt.criterion)}>Continue requested changes</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}
