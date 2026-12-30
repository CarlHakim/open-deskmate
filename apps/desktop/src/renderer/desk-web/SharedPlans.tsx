import { useState } from 'react';
import { ListChecks } from 'lucide-react';
import type { WebCall, WebBuildReview } from '@shared/types/desk-web';
import { WebPlanDetails } from '@/components/WebPlanDetails';
import { Modal } from './Controls';
import { useSnapshot } from './sync';
import { errorText } from './web-state';

type Summary = { id: string; project: string; own: boolean; expires: number };
export function SharedPlans({
  call,
  revision,
  online,
  canApprove,
  waiting,
  settled,
  refresh,
  fail,
  note,
}: {
  call: WebCall;
  revision: number;
  online: boolean;
  canApprove: boolean;
  waiting?: string;
  settled: (id: string, taskId?: string) => void;
  refresh: () => void;
  fail: (text: string) => void;
  note: (text: string) => void;
}) {
  const [list, setList] = useState<Summary[]>([]);
  const [open, show] = useState(false);
  const [plan, select] = useState<WebBuildReview>();
  const [busy, setBusy] = useState(false);
  const [error, problem] = useState('');
  useSnapshot(online ? 'plans.' + (waiting || '') : '', revision, async () => {
    try {
      const current = await call<Summary[]>('scope.list');
      setList(current);
      if (waiting && !current.some((item) => item.id === waiting)) {
        const outcome = await call<{ state: string; taskId?: string }>('scope.result', { id: waiting });
        if (outcome.state === 'closed' || outcome.state === 'started') settled(waiting, outcome.taskId);
      }
    } catch (e) {
      if (open) problem(errorText(e));
    }
  });
  async function act(id: string, action: 'read' | 'run' | 'dismiss') {
    if (busy || !online) return;
    if (action === 'dismiss' && !confirm('Withdraw this plan on every device without starting work?')) return;
    setBusy(true);
    problem('');
    try {
      if (action === 'read') {
        select(await call<WebBuildReview>('scope.read', { id }));
      } else {
        await call('scope.' + action, { id, confirm: true });
        select(undefined);
        show(false);
        note(action === 'run' ? 'Build started. Follow it in Build history.' : 'The plan was withdrawn.');
        refresh();
      }
    } catch (e) {
      if (open) problem(errorText(e));
      else fail(errorText(e));
      refresh();
    } finally {
      setBusy(false);
    }
  }
  if (!list.length && !open) return null;
  const current = list.find((item) => item.id === plan?.id);
  return (
    <>
      {list.length > 0 && (
        <button
          className="od-plain od-notice"
          onClick={() => {
            show(true);
            select(undefined);
            problem('');
          }}
        >
          <ListChecks />{' '}
          {list.length === 1 ? 'Build plan awaiting review' : list.length + ' Build plans awaiting review'}
        </button>
      )}
      {open && (
        <Modal title="Shared Build plans" close={() => show(false)}>
          {error && <p role="alert">{error}</p>}
          {!online && <p>Reconnect before reviewing a plan.</p>}
          {plan && current ? (
            <>
              <WebPlanDetails plan={plan} />
              <div className="od-row">
                <button className="od-btn" onClick={() => select(undefined)}>
                  Back
                </button>
                <button className="od-btn" disabled={!online || busy} onClick={() => void act(plan.id, 'dismiss')}>
                  {current.own ? 'Withdraw' : 'Decline'}
                </button>
                {canApprove && (
                  <button
                    className="od-btn primary"
                    disabled={!online || busy}
                    onClick={() => void act(plan.id, 'run')}
                  >
                    Approve and run
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {!list.length && <p>This plan was handled or expired. Check your Build history.</p>}
              {list.map((item) => (
                <button
                  className="od-plain od-entry"
                  disabled={!online || busy}
                  key={item.id}
                  onClick={() => void act(item.id, 'read')}
                >
                  {item.project}
                  <small>
                    {item.own ? 'Your request' : 'Review requested'} · until{' '}
                    {new Date(item.expires).toLocaleTimeString()}
                  </small>
                </button>
              ))}
            </>
          )}
        </Modal>
      )}
    </>
  );
}
