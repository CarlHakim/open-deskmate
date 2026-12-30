import { useState } from 'react';
import { type Catalog, errorText, time } from './web-state';
import type { WebCall } from './api';

type Schedule = Catalog['schedules'][number];
type Suggestion = { schedule: Schedule; warnings: string[]; next: string };
type Diagnostics = {
  binding: 'all' | 'localhost';
  timezone: string;
  schedules: { id: string; enabled: boolean; next?: string; last?: string; status?: string }[];
};

export function ScheduleAssistant({
  catalog,
  call,
  open,
  offline,
}: {
  catalog: Catalog;
  call: WebCall;
  open: (schedule: Schedule) => void;
  offline: boolean;
}) {
  const [text, write] = useState('');
  const [agentId, select] = useState(catalog.agents[0]?.id || '');
  const [timezone, changeZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [suggestion, preview] = useState<Suggestion>();
  const [diagnostics, show] = useState<Diagnostics>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  async function check(action: 'draft' | 'info') {
    if (busy || offline) return;
    wait(true);
    fail('');
    try {
      if (action === 'info') show(await call<Diagnostics>('assist.automation', { action }));
      else preview(await call<Suggestion>('assist.automation', { action, text, timezone, agentId }));
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="grid gap-3">
      <details className="od-block">
        <summary>Describe a schedule</summary>
        <p>
          Draft a recurring schedule on your PC without using model tokens. Try “Every weekday at 9 am summarize my
          open tasks”.
        </p>
        <fieldset disabled={busy || offline} className="grid gap-2 min-w-0" onChange={() => preview(undefined)}>
          <label>
            Agent
            <select className="od-input" value={agentId} onChange={(e) => select(e.target.value)}>
              {catalog.agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Time zone
            <input
              className="od-input"
              maxLength={80}
              value={timezone}
              onChange={(e) => changeZone(e.target.value)}
            />
          </label>
          <label>
            Request
            <textarea
              className="od-input"
              maxLength={2000}
              rows={3}
              value={text}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="od-btn"
            disabled={!text.trim() || !agentId || !timezone.trim()}
            onClick={() => void check('draft')}
          >
            Preview schedule
          </button>
        </fieldset>
        {suggestion && (
          <>
            <p>{suggestion.schedule.prompt}</p>
            <p>
              Next time if enabled ·{' '}
              {new Date(suggestion.next).toLocaleString(undefined, {
                timeZone: suggestion.schedule.timezone,
              })}{' '}
              {suggestion.schedule.timezone}
            </p>
            <small>{suggestion.schedule.cron} · Starts disabled</small>
            {suggestion.warnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
            <button
              type="button"
              className="od-btn"
              disabled={busy || offline}
              onClick={() => open({ ...suggestion.schedule, id: '', enabled: false })}
            >
              Review in schedule form
            </button>
          </>
        )}
      </details>
      <details className="od-block">
        <summary>Automation diagnostics</summary>
        <button className="od-btn" disabled={busy || offline} onClick={() => void check('info')}>
          Check schedules on PC
        </button>
        {diagnostics && (
          <>
            <p>
              Gateway · {diagnostics.binding === 'all' ? 'Network interfaces' : 'Local interface'} · PC time zone{' '}
              {diagnostics.timezone}
            </p>
            <small>Run times below use this device’s time zone. Leave OpenDeskMate running on the PC.</small>
            {diagnostics.schedules.map((row) => (
              <div key={row.id} className="od-entry">
                <strong>{catalog.schedules.find((item) => item.id === row.id)?.name || 'Schedule'}</strong>
                <p>
                  {row.enabled
                    ? row.next
                      ? 'Next · ' + time(row.next)
                      : 'Enabled with no next run recorded. Review on PC.'
                    : 'Paused'}
                </p>
                <small>
                  {row.last
                    ? 'Last run · ' + time(row.last) + ' · ' + (row.status || 'unknown')
                    : 'No run recorded'}
                </small>
              </div>
            ))}
          </>
        )}
      </details>
      {busy && <small role="status">Checking…</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
