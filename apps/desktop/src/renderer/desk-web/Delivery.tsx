import { useEffect, useState } from 'react';
import { Modal } from './Controls';
import type { WebCall } from './api';
import type { TaskMessage } from '@accomplish/shared';
import { errorText } from './web-state';

type Target = { key: string; label: string };
export function Delivery({
  call,
  taskId,
  message,
  close,
  note,
}: {
  call: WebCall;
  taskId: string;
  message: TaskMessage;
  close: () => void;
  note: (text: string) => void;
}) {
  const [targets, setTargets] = useState<Target[]>();
  const [key, choose] = useState('');
  const [error, setError] = useState('');
  const [busy, wait] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void call<Target[]>('delivery.targets', { taskId, messageId: message.id }).then(
      (items) => {
        if (!cancelled) setTargets(items);
      },
      (e) => {
        if (!cancelled) setError(errorText(e));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [call, message.id, taskId]);
  async function send() {
    if (!key || busy || error) return;
    wait(true);
    try {
      const status = await call<{ deliveryStatus: string }>('delivery.send', {
        taskId,
        messageId: message.id,
        key,
        text: message.content,
        confirm: true,
      });
      note(status.deliveryStatus === 'sent' ? 'Message sent.' : 'Delivery status · ' + status.deliveryStatus);
      close();
    } catch (e) {
      setError(errorText(e) + ' Check delivery on the PC before sending again.');
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title="Send this answer"
      close={() => {
        if (!busy) close();
      }}
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : !targets ? (
        <p>Checking permitted recipients…</p>
      ) : !targets.length ? (
        <p>Add a contact in Messaging Connector Extensions on your PC and allow this agent to send messages.</p>
      ) : (
        <>
          <label>
            Send to
            <select className="od-input" value={key} disabled={busy} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose one recipient</option>
              {targets.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Message
            <textarea rows={10} className="od-input" readOnly value={message.content} />
          </label>
          <small>Only the text shown above will be sent. This action cannot be undone.</small>
          <button className="od-btn primary" disabled={!key || busy} onClick={send}>
            {busy ? 'Sending…' : 'Confirm and send'}
          </button>
        </>
      )}
    </Modal>
  );
}
