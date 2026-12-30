import { useState } from 'react';
import { type WebCall, type WebSession } from './api';
import { time, errorText } from './web-state';

type Row = {
  id: string;
  title: string;
  agent: string;
  parent?: string;
  status: string;
  time: string;
  archived?: boolean;
  closed?: boolean;
  version: string;
};

export function Queues({
  call,
  session,
  online,
  note,
  fail,
}: {
  call: WebCall;
  session: WebSession;
  online: boolean;
  note: (message: string) => void;
  fail: (message: string) => void;
}) {
  const has = (grant: string) => session.grants.includes(grant);
  return (
    <>
      {has('send') && has('chat') && has('trusted') && <Queue messages {...{ call, online, note, fail, has }} />}
      {has('subagents') && (has('chat') || has('build')) && <Queue {...{ call, online, note, fail, has }} />}
    </>
  );
}

function Queue({
  messages,
  call,
  online,
  note,
  fail,
  has,
}: {
  messages?: boolean;
  call: WebCall;
  online: boolean;
  has: (grant: string) => boolean;
  note: (message: string) => void;
  fail: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>();
  const [query, search] = useState('');
  const [status, filter] = useState('');
  const [limit, setLimit] = useState(20);
  const op = messages ? 'queue.messages' : 'queue.helpers';
  async function load(row?: Row, action?: string) {
    if (busy || !online) return;
    if (row && action) {
      const verb =
        action === 'cancel'
          ? 'Cancel this scheduled message'
          : action === 'close'
            ? 'Close this session and stop any work it is doing'
            : row.archived
              ? 'Restore this helper to the list'
              : 'Archive this helper';
      if (!confirm(verb + '?\n' + row.title + '\n' + time(row.time))) return;
    }
    setBusy(true);
    try {
      if (row && action) {
        await call('queue.' + action, { id: row.id, version: row.version, confirm: true, archived: !row.archived });
        note(action === 'cancel' ? 'Scheduled message cancelled.' : 'Background agent updated.');
      }
      setRows(await call<Row[]>(op));
    } catch (e) {
      setRows(undefined);
      fail(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const matches = (rows || []).filter((r) => {
    if (status === 'archived' ? !r.archived : status === 'closed' ? !r.closed : status && r.status !== status)
      return false;
    return [r.title, r.agent, r.parent].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  const statuses = new Set(rows?.map((r) => r.status));
  if (!messages) {
    statuses.add('closed');
    statuses.add('archived');
  }
  return (
    <details
      className="od-block"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>{messages ? 'Scheduled messages' : 'Background agents'}</summary>
      <small>
        {messages
          ? 'Scheduled deliveries from messaging connectors. Message bodies stay on the PC.'
          : 'Helpers for ordinary conversations and projects you can access. Open the parent task for progress and results.'}
      </small>
      <input
        className="od-input"
        aria-label={messages ? 'Find scheduled messages' : 'Find agents'}
        type="search"
        value={query}
        placeholder={messages ? 'Find a recipient or agent' : 'Find an agent or parent task'}
        onChange={(e) => search(e.target.value)}
      />
      <div className="od-row">
        <select
          className="od-input"
          aria-label="Filter by status"
          value={status}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All statuses</option>
          {[...statuses].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="od-btn" disabled={busy || !online} onClick={() => void load()}>
          {busy ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      {!online && <small>Offline. Reconnect and refresh to check the latest status.</small>}
      {rows && !matches.length && <small>No matching {messages ? 'messages' : 'agents'}.</small>}
      {matches.slice(0, limit).map((r) => (
        <div className="od-event" key={r.id}>
          <strong>{r.title}</strong>
          <small>
            {r.agent} · {r.status} {r.closed && ' · closed'} {r.archived && ' · archived'} · {time(r.time)}
          </small>
          {r.parent && <p>{r.parent}</p>}
          {has('approve') && (
            <div className="od-row">
              {messages && r.status === 'pending' && (
                <button className="od-btn" disabled={busy || !online} onClick={() => void load(r, 'cancel')}>
                  Cancel delivery
                </button>
              )}
              {!messages && has('history') && (
                <>
                  {!r.closed && has('trusted') && (
                    <button className="od-btn" disabled={busy || !online} onClick={() => void load(r, 'close')}>
                      Close session
                    </button>
                  )}
                  {!['running', 'accepted'].includes(r.status) && (
                    <button className="od-btn" disabled={busy || !online} onClick={() => void load(r, 'archive')}>
                      {r.archived ? 'Restore' : 'Archive'}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      ))}
      {matches.length > limit && (
        <button className="od-btn" onClick={() => setLimit(limit + 20)}>
          Show more
        </button>
      )}
    </details>
  );
}
