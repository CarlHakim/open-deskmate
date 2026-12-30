import { useEffect, useState } from 'react';
import type { WebCall } from './api';
import type { UsageProjectBudgetStatus } from '@accomplish/shared';
import { errorText } from './web-state';
import { WorkPrompt } from './AssistantDrafts';
import { ChecklistEditor } from './ChecklistEditor';
import type { AssistantDraft, Checklist } from './assistance';

export function BoardBudget({ board, call, offline }: { board: string; call: WebCall; offline: boolean }) {
  const [values, show] = useState<UsageProjectBudgetStatus[]>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  async function check() {
    wait(true);
    fail('');
    try {
      show((await call<{ statuses: UsageProjectBudgetStatus[] }>('work.budget', { projectId: board })).statuses);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="od-block"
      onToggle={(event) => {
        if (event.currentTarget.open && !values && !busy && !offline) void check();
      }}
    >
      <summary>Selected workboard budget</summary>
      {!values?.length && values && <small>No active budget for this workboard.</small>}
      {values?.map((row) => (
        <div key={row.id}>
          <strong>{row.windowName}</strong>
          <p>
            {row.tokens.toLocaleString()} {row.tokenLimit != null && 'of ' + row.tokenLimit.toLocaleString()} tokens
          </p>
          <p>
            {row.spent == null ? 'Cost unavailable' : (row.currency || '') + ' ' + row.spent.toFixed(2)}
            {row.moneyLimit != null && ' of ' + row.moneyLimit.toFixed(2)}
          </p>
          {row.exceeded && (
            <small>
              {row.blocking ? 'The project limit blocks new work.' : 'The project limit has been reached.'}
            </small>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      <button className="od-btn" disabled={busy || offline} onClick={() => void check()}>
        {busy ? 'Checking…' : 'Refresh budget'}
      </button>
      <small>
        A Build task also has its own token allowance. Eligible devices can edit project limits in Workboard
        settings.
      </small>
    </details>
  );
}

type Item = {
  title: string;
  description?: string;
  startDate?: string;
  dueDate?: string;
  priority: string;
  statusId: string;
  version: string;
  sourceType?: string;
  blocked: boolean;
  blockedReason?: string;
  columns: { id: string; name: string; doneState?: boolean }[];
  notes: { text: string; title?: string }[];
  criteria?: string[];
  evidence?: { kind?: string; passed: number; failed: boolean; required: number }[];
  canVerify?: boolean;
  people: { id: string; name: string }[];
  assigneeIds: string[];
  checklists: Checklist[];
};

export function WorkItem({
  id,
  review,
  board,
  call,
  offline,
  grants,
  done,
}: {
  id: string;
  review?: AssistantDraft;
  board: string;
  call: WebCall;
  offline: boolean;
  grants: string[];
  done: (saved?: boolean) => void;
}) {
  const [item, set] = useState<Item>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [note, comment] = useState('');
  const [reassigned, changed] = useState(false);
  const [dirty, mark] = useState(false);
  const [progress, update] = useState<Checklist[]>();
  const [statuses, checked] = useState<string[]>([]);
  const [chats, list] = useState<{ id: string; version: string; title: string; createdAt: string }[]>();
  const [sourceId, choose] = useState('');
  useEffect(() => {
    let current = true;
    void call<Item>('work.read', { id, usageProjectId: board })
      .then((value) => {
        if (current) set(value);
      })
      .catch((e) => {
        if (current) fail(errorText(e));
      });
    return () => {
      current = false;
    };
  }, [id, board, call]);
  const canEdit = grants.includes('edit');
  const changes = dirty || !!note || !!progress;
  async function associate(link: boolean) {
    if (!item || changes || busy || offline) return;
    const input = { id, usageProjectId: board, version: item.version };
    const chat = chats?.find((row) => row.id === sourceId);
    if (
      link &&
      (!chat ||
        !window.confirm(
          'Link this item to “' + chat.title + '” on your PC? This keeps the current budget assignment.'
        ))
    )
      return;
    wait(true);
    fail('');
    try {
      if (link && chat) {
        await call('work.update', {
          ...input,
          linkTask: chat.id,
          sourceVersion: chat.version,
          confirm: true,
        });
        done(true);
      } else {
        choose('');
        list(await call<NonNullable<typeof chats>>('work.read', { ...input, action: 'sources' }));
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  async function check() {
    if (
      !item?.canVerify ||
      busy ||
      offline ||
      !canEdit ||
      changes ||
      !window.confirm(
        'Verify saved evidence on the PC? This may contact GitHub to check linked reviews or test runs. It won’t change the item.'
      )
    )
      return;
    wait(true);
    checked([]);
    fail('');
    try {
      const { verified } = await call<{ verified: string[] }>('work.update', {
        id,
        usageProjectId: board,
        version: item.version,
        checkEvidence: true,
        confirm: true,
      });
      checked(verified);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  async function save(archive = false) {
    if (busy || !item || offline || !canEdit) return;
    const complete = item.columns.some((c) => c.id === item.statusId && c.doneState);
    if (archive && !window.confirm('Archive this work item without saving draft changes?')) return;
    if (!archive && complete && !window.confirm('Save this item as complete after reviewing its criteria?')) return;
    if (!archive && reassigned && !window.confirm('Confirm changes to who is assigned to this item?')) return;
    const { columns, criteria, notes, people, checklists, canVerify, evidence, ...fields } = item;
    wait(true);
    fail('');
    try {
      await call('work.update', {
        ...fields,
        id,
        usageProjectId: board,
        note,
        progress: progress?.map(({ name, items }) => ({
          name,
          items: items.map(({ text, completed }) => ({ text, completed })),
        })),
        archive,
        confirm: archive || complete || reassigned,
      });
      done(true);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="od-entry">
      {item && (
        <>
          <fieldset disabled={!canEdit || busy} className="grid gap-3 min-w-0" onChange={() => mark(true)}>
            <label>
              Title
              <input
                className="od-input"
                value={item.title}
                maxLength={180}
                onChange={(e) => set({ ...item, title: e.target.value })}
              />
            </label>
            <label>
              Description
              <textarea
                rows={3}
                className="od-input"
                value={item.description || ''}
                maxLength={5000}
                onChange={(e) => set({ ...item, description: e.target.value })}
              />
            </label>
            <label>
              Status
              <select
                className="od-input"
                value={item.statusId}
                onChange={(e) => set({ ...item, statusId: e.target.value })}
              >
                {item.columns.map((c) => (
                  <option key={c.id} value={c.id} disabled={c.doneState && !grants.includes('approve')}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Priority
              <select
                className="od-input"
                value={item.priority}
                onChange={(e) => set({ ...item, priority: e.target.value })}
              >
                {['low', 'normal', 'high', 'urgent'].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            {!!item.people?.length && (
              <details className="od-block">
                <summary>Assignees · {item.assigneeIds.length}</summary>
                {item.people.map((person) => (
                  <label key={person.id} className="od-option">
                    <input
                      type="checkbox"
                      disabled={!grants.includes('approve')}
                      checked={item.assigneeIds.includes(person.id)}
                      onChange={(event) => {
                        changed(true);
                        set({
                          ...item,
                          assigneeIds: event.target.checked
                            ? [...item.assigneeIds, person.id]
                            : item.assigneeIds.filter((id) => id !== person.id),
                        });
                      }}
                    />
                    {person.name}
                  </label>
                ))}
              </details>
            )}
            <label>
              Start date
              <input
                className="od-input"
                type="date"
                value={item.startDate || ''}
                onChange={(e) => set({ ...item, startDate: e.target.value })}
              />
            </label>
            <label>
              Due date
              <input
                className="od-input"
                type="date"
                value={item.dueDate || ''}
                onChange={(e) => set({ ...item, dueDate: e.target.value })}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={item.blocked}
                onChange={(e) => set({ ...item, blocked: e.target.checked })}
              />{' '}
              Blocked
            </label>
            {item.blocked && (
              <label>
                Reason
                <input
                  className="od-input"
                  value={item.blockedReason || ''}
                  maxLength={300}
                  onChange={(e) => set({ ...item, blockedReason: e.target.value })}
                />
              </label>
            )}
          </fieldset>
          {item.sourceType === 'chat_task' && <small>Source · Chat conversation</small>}
          {item.sourceType === 'build_session' && <small>Source · Build session</small>}
          {item.sourceType === 'manual' &&
            !item.criteria?.length &&
            canEdit &&
            grants.includes('approve') &&
            !item.columns.some((column) => column.id === item.statusId && column.doneState) && (
              <details className="od-block">
                <summary>Link to an existing chat</summary>
                <small>
                  Choose from up to 100 recent regular chats already assigned to this workboard. Save changes first.
                </small>
                <button
                  className="od-btn"
                  disabled={busy || offline || changes}
                  onClick={() => void associate(false)}
                >
                  {chats ? 'Refresh chats' : 'Find chats'}
                </button>
                {chats?.length === 0 && <p>No eligible chats on this workboard.</p>}
                {!!chats?.length && (
                  <>
                    <select
                      className="od-input"
                      aria-label="Source conversation"
                      disabled={busy || offline || changes}
                      value={sourceId}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="">Select a conversation</option>
                      {chats.map((chat) => (
                        <option value={chat.id} key={chat.id}>
                          {chat.createdAt.slice(0, 10)} · {chat.title}
                        </option>
                      ))}
                    </select>
                    <button
                      className="od-btn"
                      disabled={busy || offline || changes || !sourceId}
                      onClick={() => void associate(true)}
                    >
                      Link conversation
                    </button>
                  </>
                )}
              </details>
            )}
          <ChecklistEditor lists={progress || item.checklists || []} edit={canEdit} busy={busy} change={update} />
          {!!item.criteria?.length && (
            <div>
              <h3>Acceptance criteria</h3>
              {item.criteria.map((row, i) => {
                const evidence = item.evidence?.[i];
                return (
                  <div key={i} className="od-block">
                    <p>{row}</p>
                    {evidence && (
                      <small>
                        {evidence.kind ? 'Linked ' + evidence.kind : 'No evidence'} · {evidence.passed} of{' '}
                        {evidence.required} approvals
                        {evidence.failed && ' · Failed review'}
                      </small>
                    )}
                    {!changes && statuses[i] && <strong>{statuses[i]}</strong>}
                  </div>
                );
              })}
              {canEdit && item.canVerify && (
                <button className="od-btn" disabled={busy || offline || changes} onClick={() => void check()}>
                  Verify evidence
                </button>
              )}
              <small>Verification uses the saved item. Add evidence and record reviewer decisions on the PC.</small>
            </div>
          )}
          {review && (
            <WorkPrompt
              review={review}
              title={item.title}
              notes={item.notes}
              lists={item.checklists || []}
              dirty={changes}
            />
          )}
          {item.notes.map((row, i) => (
            <details className="od-block" key={i}>
              <summary>{row.title || 'Note ' + (i + 1)}</summary>
              <p className="whitespace-pre-wrap break-words">{row.text}</p>
            </details>
          ))}
          {canEdit && (
            <label>
              New note
              <textarea
                className="od-input"
                value={note}
                maxLength={10000}
                onChange={(e) => comment(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="od-row">
        {item && canEdit && (
          <button
            className="od-btn primary"
            disabled={
              offline ||
              busy ||
              !item.title.trim() ||
              (item.columns.some((column) => column.id === item.statusId && column.doneState) &&
                !grants.includes('approve'))
            }
            onClick={() => void save()}
          >
            Save item
          </button>
        )}
        {item && canEdit && grants.includes('approve') && (
          <button className="od-btn" disabled={busy || offline} onClick={() => void save(true)}>
            Archive item
          </button>
        )}
        <button
          className="od-btn"
          disabled={busy}
          onClick={() => {
            if (!changes || window.confirm('Discard your changes to this work item?')) done();
          }}
        >
          Close
        </button>
      </div>
    </section>
  );
}
