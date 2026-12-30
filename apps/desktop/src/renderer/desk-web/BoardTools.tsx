import { useState, type FormEvent } from 'react';
import type { UsageProjectBudgetWindow, UsageProjectKanbanColumn } from '@accomplish/shared';
import type { WebCall } from './api';
import { errorText } from './web-state';

type Entry = { id: string; name: string };
type Archived = Entry & { version: string };
type Total = { tokens: number; cost: number | null; partial: boolean };
type Board = {
  version: string;
  name: string;
  currency: string;
  windows: UsageProjectBudgetWindow[];
  columns: UsageProjectKanbanColumn[];
  totals: Total;
  period: Total & { days: number; daily: { date: string; tokens: number; cost: number | null }[] };
  archive: { id: string; title: string }[];
  unassigned: number;
  people: (Entry & { status: string; open: number; blocked: number; urgent: number })[];
};
type Fields = Record<string, unknown>;
type Change = (action: string, fields: Fields, question: string) => void;

function form(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}
function numberValue(value: FormDataEntryValue | null) {
  return value ? Number(value) : null;
}

function BudgetForm({
  window: budget,
  currency,
  change,
  unlimited,
}: {
  window?: UsageProjectBudgetWindow;
  currency: string;
  change: Change;
  unlimited: boolean;
}) {
  const title = budget?.name || 'New budget';
  return (
    <details className="od-block">
      <summary>
        {title}
        {budget && ' · ' + (!budget.enabled ? 'Disabled' : budget.mode === 'block' ? 'Block' : 'Warn')}
      </summary>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          const data = form(event);
          const tokenLimit = numberValue(data.get('tokenLimit')),
            moneyLimit = numberValue(data.get('moneyLimit'));
          const enabled = data.has('enabled'),
            mode = data.get('mode');
          change(
            budget ? 'budgetUpdate' : 'budgetCreate',
            {
              id: budget?.id,
              name: data.get('name'),
              start: data.get('start'),
              end: data.get('end'),
              mode,
              enabled,
              tokenLimit,
              moneyLimit,
            },
            'Save this budget on the PC? ' +
              (enabled
                ? (mode === 'block' ? 'Block new work' : 'Warn') +
                  ' at ' +
                  [tokenLimit && tokenLimit.toLocaleString() + ' tokens', moneyLimit && currency + ' ' + moneyLimit]
                    .filter(Boolean)
                    .join(' or ') +
                  '.'
                : 'This budget will be disabled.')
          );
        }}
      >
        <label>
          Name
          <input
            className="od-input"
            name="name"
            required
            maxLength={120}
            defaultValue={budget?.name || 'Project budget'}
          />
        </label>
        <label>
          Starts (UTC)
          <input
            className="od-input"
            name="start"
            type="date"
            required
            defaultValue={(budget?.startsAt || new Date().toISOString()).slice(0, 10)}
          />
        </label>
        <label>
          Ends (UTC, optional)
          <input className="od-input" name="end" type="date" defaultValue={budget?.endsAt?.slice(0, 10)} />
        </label>
        <label>
          Token limit
          <input
            className="od-input"
            name="tokenLimit"
            type="number"
            min={1}
            step={1}
            defaultValue={budget?.tokenLimit ?? ''}
          />
        </label>
        <label>
          Cost limit ({currency})
          <input
            className="od-input"
            name="moneyLimit"
            type="number"
            min="0.000001"
            step="any"
            defaultValue={budget?.moneyLimit ?? ''}
          />
        </label>
        <label>
          At either limit
          <select className="od-input" name="mode" defaultValue={budget?.mode || 'block'}>
            <option value="warn">Warn</option>
            <option value="block">Block new work</option>
          </select>
        </label>
        <label className="od-option">
          <input name="enabled" type="checkbox" defaultChecked={budget?.enabled ?? true} />
          Enabled
        </label>
        <small>
          Set at least one limit. Cost checks depend on provider pricing. Changing dates affects how much usage
          counts.
        </small>
        <div className="od-row">
          <button className="od-btn">Save budget</button>
          {budget && unlimited && (
            <button
              className="od-btn danger"
              type="button"
              onClick={() =>
                change(
                  'budgetDelete',
                  { id: budget.id },
                  'Remove “' + title + '”? Its limits will no longer apply.'
                )
              }
            >
              Remove budget
            </button>
          )}
        </div>
      </form>
    </details>
  );
}

export function BoardTools({
  board,
  call,
  offline,
  grants,
  updated,
}: {
  board: string;
  call: WebCall;
  offline: boolean;
  grants: string[];
  updated: (board: string) => void;
}) {
  const [detail, show] = useState<Board>();
  const [archived, archive] = useState<Archived[]>([]);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [loaded, ready] = useState(false);
  const [days, range] = useState(7);
  const edit = grants.includes('edit') && grants.includes('approve');
  const budget = edit && grants.includes('increase');
  const unlimited = grants.includes('unlimited');
  async function load(span = days) {
    if (offline || busy) return;
    wait(true);
    fail('');
    try {
      if (board) show(await call<Board>('work.manage', { usageProjectId: board, days: span }));
      if (budget) archive(await call<Archived[]>('work.manage', { action: 'archived' }));
      ready(true);
      range(span);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  async function change(action: string, fields: Fields, question: string) {
    if (!edit || busy || offline || !window.confirm(question)) return;
    wait(true);
    fail('');
    try {
      await call('work.change', {
        usageProjectId: board,
        version: detail?.version,
        ...fields,
        action,
        confirm: true,
      });
      const next =
        action === 'archiveBoard' ? '' : action === 'restoreBoard' ? String(fields.usageProjectId) : board;
      updated(next);
      if (next === board) await load();
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  if (!board && !budget) return null;
  const amount = (t: Total) =>
    t.tokens.toLocaleString() +
    ' tokens · ' +
    (t.cost == null
      ? 'No pricing'
      : (t.partial ? 'Partial estimate ' : '') + detail?.currency + ' ' + t.cost.toFixed(3));
  return (
    <details
      className="od-block"
      onToggle={(event) => {
        if (event.currentTarget.open && !loaded) void load();
      }}
    >
      <summary>{board ? 'Workboard settings and usage' : 'Archived workboards'}</summary>
      <button className="od-btn" disabled={busy || offline} onClick={() => void load()}>
        {busy ? 'Loading…' : 'Refresh'}
      </button>
      {error && <p role="alert">{error}</p>}
      <fieldset className="grid gap-3 min-w-0" disabled={busy || offline}>
        {detail && (
          <div key={detail.version} className="grid gap-3 min-w-0">
            <h3>{detail.name}</h3>
            <p>Since creation · {amount(detail.totals)}</p>
            <div className="od-row">
              {[7, 30].map((d) => (
                <button key={d} className="od-quiet" aria-pressed={days === d} onClick={() => void load(d)}>
                  {d} days
                </button>
              ))}
            </div>
            <p>{amount(detail.period)}</p>
            <details>
              <summary>Daily usage</summary>
              {detail.period.daily.map((d) => (
                <p key={d.date}>
                  {d.date} · {d.tokens.toLocaleString()} tokens ·{' '}
                  {d.cost === null ? 'No pricing' : detail.currency + ' ' + d.cost.toFixed(3)}
                </p>
              ))}
            </details>
            {edit && (
              <form
                className="od-row"
                onSubmit={(e) =>
                  void change('rename', { name: form(e).get('name') }, 'Rename this workboard on the PC?')
                }
              >
                <input
                  className="od-input grow"
                  name="name"
                  aria-label="Workboard name"
                  defaultValue={detail.name}
                  maxLength={120}
                  required
                />
                <button className="od-btn">Rename</button>
              </form>
            )}
            <details>
              <summary>Budgets · {detail.windows.length}</summary>
              {detail.windows.map((w) =>
                budget ? (
                  <BudgetForm
                    key={w.id}
                    window={w}
                    change={change}
                    currency={detail.currency}
                    unlimited={unlimited}
                  />
                ) : (
                  <p key={w.id}>
                    {w.name} · {w.enabled ? w.mode : 'Disabled'} · {w.tokenLimit ?? 'No token cap'} ·{' '}
                    {w.moneyLimit ?? 'No cost cap'} {w.currency}
                  </p>
                )
              )}
              {budget && <BudgetForm change={change} currency={detail.currency} unlimited={unlimited} />}
            </details>
            <details>
              <summary>Columns · {detail.columns.length}</summary>
              {detail.columns.map((c, i) => (
                <div className="od-entry" key={c.id}>
                  <strong>{c.name}</strong>
                  {c.doneState ? ' · Completed' : c.archivedState ? ' · Archived' : ''}
                  {edit && (
                    <form
                      className="grid gap-2"
                      onSubmit={(e) => {
                        const data = form(e);
                        void change(
                          'columnEdit',
                          { id: c.id, name: data.get('name'), wipLimit: numberValue(data.get('limit')) },
                          'Update this column on the PC?'
                        );
                      }}
                    >
                      <input
                        className="od-input"
                        aria-label="Column name"
                        name="name"
                        defaultValue={c.name}
                        maxLength={80}
                        required
                      />
                      <label>
                        Work in progress limit
                        <input
                          className="od-input"
                          name="limit"
                          type="number"
                          min={1}
                          defaultValue={c.wipLimit ?? ''}
                        />
                      </label>
                      <div className="od-row">
                        <button className="od-btn">Save</button>
                        {['up', 'down'].map((direction) => (
                          <button
                            key={direction}
                            type="button"
                            className="od-btn"
                            disabled={direction === 'up' ? i === 0 : i === detail.columns.length - 1}
                            onClick={() =>
                              void change(
                                'columnMove',
                                { id: c.id, direction },
                                'Move “' + c.name + '” ' + direction + '?'
                              )
                            }
                          >
                            Move {direction}
                          </button>
                        ))}
                        <button
                          type="button"
                          className="od-btn danger"
                          onClick={() =>
                            void change('columnDelete', { id: c.id }, 'Remove empty column “' + c.name + '”?')
                          }
                        >
                          Delete
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ))}
              {edit && (
                <form
                  className="od-row"
                  onSubmit={(e) =>
                    void change('columnAdd', { name: form(e).get('name') }, 'Create a new open column?')
                  }
                >
                  <input
                    className="od-input grow"
                    placeholder="Column name"
                    aria-label="New column"
                    name="name"
                    required
                    maxLength={80}
                  />
                  <button className="od-btn">Add column</button>
                </form>
              )}
            </details>
            <details>
              <summary>Assignees and workload</summary>
              <p>
                Open items on this workboard only. {detail.unassigned} unassigned. Changes to people apply across
                all boards on your PC.
              </p>
              {detail.people.map((p) => (
                <div key={p.id} className="od-entry">
                  <strong>{p.name}</strong>
                  {p.status === 'archived' ? ' · Archived' : ''}
                  <p>
                    {p.open} open · {p.blocked} blocked · {p.urgent} urgent
                  </p>
                  {edit && (
                    <form
                      className="od-row"
                      onSubmit={(e) =>
                        void change(
                          'personRename',
                          { id: p.id, name: form(e).get('name') },
                          'Rename this assignee across all boards?'
                        )
                      }
                    >
                      <input
                        className="od-input grow"
                        aria-label="Assignee name"
                        name="name"
                        required
                        defaultValue={p.name}
                        maxLength={120}
                      />
                      <button className="od-btn">Rename</button>
                      <button
                        type="button"
                        className="od-btn"
                        onClick={() =>
                          void change(
                            p.status === 'active' ? 'personArchive' : 'personRestore',
                            { id: p.id },
                            (p.status === 'active' ? 'Archive ' : 'Restore ') + p.name + ' across all boards?'
                          )
                        }
                      >
                        {p.status === 'active' ? 'Archive' : 'Restore'}
                      </button>
                    </form>
                  )}
                </div>
              ))}
              {edit && (
                <form
                  className="od-row"
                  onSubmit={(e) =>
                    void change(
                      'personAdd',
                      { name: form(e).get('name') },
                      'Add this assignee to the PC’s shared list?'
                    )
                  }
                >
                  <input
                    className="od-input grow"
                    placeholder="Name"
                    aria-label="New assignee"
                    name="name"
                    required
                    maxLength={120}
                  />
                  <button className="od-btn">Add person</button>
                </form>
              )}
            </details>
            {!!detail.archive.length && (
              <details>
                <summary>Archived items · {detail.archive.length}</summary>
                {detail.archive.map((item) => (
                  <div key={item.id} className="od-entry">
                    {item.title}
                    {edit && (
                      <button
                        className="od-btn"
                        onClick={() => void change('restoreItem', { id: item.id }, 'Restore this item?')}
                      >
                        Restore
                      </button>
                    )}
                  </div>
                ))}
              </details>
            )}
            {budget && unlimited && (
              <button
                className="od-btn danger"
                onClick={() =>
                  void change(
                    'archiveBoard',
                    {},
                    'Archive “' + detail.name + '”? This can affect spending controls for the board.'
                  )
                }
              >
                Archive workboard
              </button>
            )}
          </div>
        )}
        {archived.length > 0 && (
          <details>
            <summary>Archived workboards · {archived.length}</summary>
            {archived.map((p) => (
              <div key={p.id} className="od-entry">
                {p.name}
                <button
                  className="od-btn"
                  onClick={() =>
                    void change(
                      'restoreBoard',
                      { usageProjectId: p.id, version: p.version },
                      'Restore “' + p.name + '”?'
                    )
                  }
                >
                  Restore
                </button>
              </div>
            ))}
          </details>
        )}
        {!board && loaded && !archived.length && <small>No archived boards.</small>}
      </fieldset>
    </details>
  );
}
