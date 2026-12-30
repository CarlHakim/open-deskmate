import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Bell, Check, ChevronRight, FolderOpen, Layers, Plus, Trash2 } from 'lucide-react';
import { webPermissions, type WebGrant } from '@shared/types/desk-web';
import { AccessPath, BuildAccess } from './ToolAccess';
import type { UsagePeriod, UsageSummary } from '@accomplish/shared';
import { displays, type Display } from '@/components/chat/rich/context';
import type { WebCall, WebSession } from './api';
import { PromptPicker } from './PromptActions';
import { DraftTemplate, PromptCategories } from './PromptTools';
import { WorkItem } from './WorkItem';
import type { AssistantDraft } from './assistance';
import { ScheduleAssistant } from './ScheduleAssistant';
import { Queues } from './Queues';
import { BoardTools } from './BoardTools';
import {
  type Alert,
  type Catalog,
  type Prompt,
  type Project,
  alerts,
  download,
  errorText,
  preference,
  promptTransfer,
  time,
} from './web-state';

type Shared = {
  catalog: Catalog;
  call: WebCall;
  session: WebSession;
  fail: (text: string) => void;
  note: (text: string) => void;
  online: boolean;
  refresh: () => void;
};

export function Library({
  catalog,
  call,
  session,
  fail,
  note,
  online,
  refresh,
  draft,
  build,
  canDraft,
  review: reviewAssistant,
}: Shared & { draft: (text: string) => void; build: boolean; canDraft: boolean; review?: AssistantDraft }) {
  const [edit, set] = useState<Prompt>();
  const [incoming, review] = useState<Prompt[]>(() => {
    try {
      return promptTransfer(preference('odm_webchat_saved_prompts_v1'), catalog.prompts);
    } catch {
      return [];
    }
  });
  const [busy, lock] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const allowed = session.grants.includes('chat');
  function transfer(raw: string) {
    try {
      const prompts = promptTransfer(raw, catalog.prompts);
      review(prompts);
      if (!prompts.length) note('No new prompts to import.');
    } catch {
      fail('Choose a JSON file exported from your prompt library.');
    }
  }
  async function submit(action: string) {
    if (busy) return;
    lock(true);
    try {
      if (action === 'import') {
        const batch = incoming.slice(0, 250);
        const result = await call<{ added: number; conflicts: number }>('prompt.import', {
          prompts: batch.map((item) => ({
            id: item.id || crypto.randomUUID(),
            title: item.title,
            content: item.text,
            category: item.category,
            description: item.description,
          })),
        });
        note(
          'Imported ' + result.added + ' prompts. ' + result.conflicts + ' conflicting versions kept separately.'
        );
        review(incoming.slice(batch.length));
      } else if (edit) {
        if (action === 'remove') {
          if (!confirm('Delete “' + edit.title + '” from the prompt library on your PC?')) return;
          await call('prompt.delete', { id: edit.id, version: edit.version, confirm: true });
        } else await call('savePrompt', { ...edit });
        set(undefined);
      }
      refresh();
    } catch (error) {
      fail(errorText(error));
    } finally {
      lock(false);
    }
  }
  if (!allowed)
    return canDraft ? (
      <PromptPicker initial={{ section: 'actions' }} build={build} draft={draft} />
    ) : (
      <p>Your device can monitor work. To edit or use saved prompts, enable Chat on the PC.</p>
    );
  if (edit)
    return (
      <>
        <label>
          Name
          <input
            className="od-input"
            value={edit.title}
            maxLength={250}
            onChange={(event) => set({ ...edit, title: event.target.value })}
          />
        </label>
        {catalog.promptCategories && (
          <label>
            Category
            <select
              className="od-input"
              value={edit.category || 'Build'}
              onChange={(event) => set({ ...edit, category: event.target.value })}
            >
              {catalog.promptCategories.names.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Description
          <input
            className="od-input"
            value={edit.description || ''}
            maxLength={240}
            onChange={(event) => set({ ...edit, description: event.target.value })}
          />
        </label>
        <label>
          Prompt or recipe
          <textarea
            className="od-input"
            rows={10}
            maxLength={100000}
            value={edit.text}
            onChange={(event) => set({ ...edit, text: event.target.value })}
          />
        </label>
        <small>
          Put {'{{Topic}}'} in a prompt to fill it in when you use it. Saving a prompt never runs the agent.
        </small>
        <div className="od-row">
          <button className="od-btn" onClick={() => set(undefined)}>
            Back
          </button>
          {edit.id && (
            <button
              className="od-icon"
              title="Delete prompt"
              aria-label="Delete prompt"
              disabled={!online || busy}
              onClick={() => void submit('remove')}
            >
              <Trash2 />
            </button>
          )}
          {edit.id && (
            <button
              className="od-btn"
              disabled={busy}
              onClick={() =>
                set({ ...edit, id: '', version: undefined, title: edit.title.slice(0, 243) + ' (copy)' })
              }
            >
              Save a copy
            </button>
          )}
          <button className="od-btn" disabled={!edit.text.trim() || !canDraft} onClick={() => draft(edit.text)}>
            Use draft
          </button>
          <button
            className="od-btn primary"
            disabled={!online || busy || !edit.title.trim() || !edit.text.trim()}
            onClick={() => void submit('save')}
          >
            Save
          </button>
        </div>
      </>
    );
  return (
    <>
      {reviewAssistant && canDraft && <DraftTemplate review={reviewAssistant} />}
      <PromptCategories catalog={catalog} call={call} online={online} refresh={refresh} />
      <PromptPicker
        initial={{ section: 'saved' }}
        build={build}
        prompts={catalog.prompts}
        draft={draft}
        edit={set}
        disabled={!canDraft}
      />
      {incoming.length > 0 && (
        <div className="od-block">
          <h3>{incoming.length} prompts available to transfer</h3>
          <details>
            <summary>Review before importing</summary>
            {incoming.slice(0, 250).map((item, index) => (
              <details className="od-event" key={index}>
                <summary>
                  {item.title}
                  {catalog.prompts.some((p) => p.id === item.id) && ' · Keep both versions'}
                </summary>
                <pre>{item.text}</pre>
              </details>
            ))}
          </details>
          <button className="od-btn" disabled={busy || !online} onClick={() => void submit('import')}>
            Import {Math.min(250, incoming.length)} to PC
          </button>
        </div>
      )}
      <details className="od-block">
        <summary>Transfer prompts between browsers</summary>
        <p>
          Open this panel at your previous address and export a JSON file. Import it here. Different versions with
          the same ID are kept separately.
        </p>
        <div className="od-row">
          <button
            className="od-btn"
            onClick={() =>
              download(
                new Blob(
                  [
                    JSON.stringify(
                      [...catalog.prompts, ...incoming].map(({ id, title, text, category, description }) => ({
                        id,
                        title,
                        text,
                        category,
                        description,
                      })),
                      null,
                      2
                    ),
                  ],
                  {
                    type: 'application/json',
                  }
                ),
                'OpenDeskMate-prompts.json'
              )
            }
          >
            Export JSON
          </button>
          <button className="od-btn" onClick={() => input.current?.click()}>
            Choose JSON
          </button>
        </div>
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (file.size > 24 * 1024 * 1024) return fail('Select a smaller prompt file.');
            void file
              .text()
              .then(transfer)
              .catch(() => fail('Cannot read that file.'));
          }}
        />
      </details>
    </>
  );
}

export function Projects({
  catalog,
  review,
  session,
  call,
  fail,
  online,
  projects,
  selected,
  pick,
  chat,
  create,
  board,
  choose,
  refresh,
}: Shared & {
  projects: Project[];
  review?: AssistantDraft;
  selected: string;
  pick: (project: Project) => void;
  create: () => void;
  chat: (id: string) => void;
  board: string;
  choose: (value: string) => void;
}) {
  const [items, show] = useState<{ id: string; title: string; status: string }[]>([]);
  const [detail, openItem] = useState('');
  const [boardName, nameBoard] = useState('');
  const canCreate = session.grants.includes('chat') && session.grants.includes('history');
  const canOpen = canCreate && session.grants.includes('trusted') && session.grants.includes('files');
  const [title, set] = useState('');
  const [index, reload] = useState(0);
  const [created, resetTools] = useState(0);
  const [busy, wait] = useState(false);
  useEffect(() => {
    let ignore = false;
    show([]);
    if (board && online)
      void call<typeof items>('work.list', { usageProjectId: board })
        .then((rows) => {
          if (!ignore) show(rows);
        })
        .catch((error) => fail(errorText(error)));
    return () => {
      ignore = true;
    };
  }, [board, online, call, index, fail]);
  return (
    <>
      <div>
        <h3>Project folders</h3>
        <small>Choose a workspace for a new conversation or Build task under this agent.</small>
      </div>
      {projects.map((project) => (
        <div key={project.id} className="od-entry">
          <h3>
            <FolderOpen /> {project.name} {project.id === selected && <Check />}
          </h3>
          <div className="od-row mt-2">
            {session.grants.includes('chat') && session.grants.includes('files') && (
              <button className="od-btn" onClick={() => chat(project.id)}>
                Use in Chat
              </button>
            )}
            <button className="od-btn" onClick={() => pick(project)}>
              Open in Build <ChevronRight />
            </button>
          </div>
        </div>
      ))}
      {!projects.length && (
        <>
          <small>No projects shared with this device for the selected agent.</small>
          <AccessPath />
        </>
      )}
      {session.grants.includes('edit') &&
        session.grants.includes('build') &&
        projects.some((p) => p.workspace !== false) && (
          <button className="od-btn" disabled={!online} onClick={create}>
            <Plus />
            New Build project
          </button>
        )}
      {projects.length > 0 && session.grants.includes('build') && !projects.some((p) => p.workspace !== false) && (
        <small>
          Open a shared project above. Creating a folder or building from a chat answer requires sharing this
          agent’s parent workspace on the PC.
        </small>
      )}
      <label>
        Workboard for new tasks
        <select
          className="od-input"
          value={board}
          disabled={!!detail || busy}
          onChange={(event) => choose(event.target.value)}
        >
          <option value="">Select a workboard</option>
          {catalog.boards?.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {canCreate && !detail && (
        <details className="od-block">
          <summary>New workboard</summary>
          <form
            className="od-row"
            onSubmit={(event) => {
              event.preventDefault();
              wait(true);
              void call<{ id: string }>('work.create', { name: boardName })
                .then(({ id }) => {
                  nameBoard('');
                  refresh();
                  choose(id);
                })
                .catch((error) => fail(errorText(error)))
                .finally(() => wait(false));
            }}
          >
            <input
              className="od-input grow"
              aria-label="Workboard name"
              value={boardName}
              maxLength={120}
              onChange={(event) => nameBoard(event.target.value)}
            />
            <button className="od-btn" disabled={busy || !online || !boardName.trim()}>
              Create
            </button>
          </form>
        </details>
      )}
      {canOpen && !detail && (
        <BoardTools
          key={board + ':' + created}
          board={board}
          call={call}
          grants={session.grants}
          offline={!online}
          updated={(next) => {
            openItem('');
            refresh();
            if (board !== next) choose(next);
            reload((i) => i + 1);
          }}
        />
      )}
      {board && canOpen && detail ? (
        <WorkItem
          review={review}
          key={detail}
          id={detail}
          board={board}
          call={call}
          offline={!online}
          grants={session.grants}
          done={(saved) => {
            openItem('');
            if (saved) reload((i) => i + 1);
          }}
        />
      ) : (
        board &&
        items.map((item) => (
          <div className="od-entry" key={item.id}>
            {item.title}
            <small>{item.status}</small>
            {canOpen && (
              <button className="od-btn" disabled={!online || busy} onClick={() => openItem(item.id)}>
                Open item
              </button>
            )}
          </div>
        ))
      )}
      {board && !detail && session.grants.includes('chat') && (
        <form
          className="od-row"
          onSubmit={(event) => {
            event.preventDefault();
            wait(true);
            void call('work.add', { usageProjectId: board, title })
              .then(() => {
                set('');
                resetTools((i) => i + 1);
                reload((i) => i + 1);
              })
              .catch((error) => fail(errorText(error)))
              .finally(() => wait(false));
          }}
        >
          <input
            className="od-input grow"
            aria-label="Work item title"
            maxLength={180}
            placeholder="New work item…"
            value={title}
            onChange={(event) => set(event.target.value)}
          />
          <button className="od-btn" disabled={busy || !online || !title.trim()}>
            Add
          </button>
        </form>
      )}
    </>
  );
}

export interface Preferences {
  theme: string;
  chatBackground: boolean;
  display: Display;
  activity: string;
  alerts: Alert[];
  low: boolean;
}
type Schedule = Catalog['schedules'][number];
export function Schedules({ session, catalog, online, call, refresh, fail }: Shared) {
  const full = [
    'chat',
    'trusted',
    'files',
    'edit',
    'execute',
    'terminal',
    'push',
    'approve',
    'subagents',
    'send',
    'increase',
  ].every((k) => session.grants.includes(k));
  const [form, edit] = useState<Schedule>();
  const [pending, setPending] = useState(false);
  const [status, message] = useState('');
  const [advanced, custom] = useState(false);
  const fields = form?.cron?.split(/\s+/) || [];
  const asTime = (value: string) => String(+value || 0).padStart(2, '0');
  function open(schedule?: Schedule) {
    const cron = schedule?.cron || '0 9 * * 1-5';
    custom(!/^(?:[0-5]?\d) (?:[01]?\d|2[0-3]) \* \* (?:\*|1-5|[0-6])$/.test(cron));
    message('');
    edit(
      schedule
        ? { ...schedule, cron }
        : {
            id: '',
            name: '',
            prompt: '',
            agentId: catalog.agents[0]?.id,
            cron,
            enabled: false,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }
    );
  }
  async function act(item: Schedule, action: 'save' | 'run' | 'delete' | 'toggle') {
    if (!full || pending || !online) return;
    const enabled = action === 'toggle' ? !item.enabled : item.enabled;
    const spend = action === 'run' || (action !== 'delete' && enabled);
    if (action === 'delete' && !confirm('Permanently delete the schedule “' + item.name + '” on your PC?')) return;
    if (
      spend &&
      !confirm(
        (action === 'run' ? 'Run “' : 'Enable “') +
          item.name +
          '” on the PC? This can spend model tokens and perform actions using the agent’s PC permissions.'
      )
    )
      return;
    setPending(true);
    message('');
    fail('');
    try {
      const request =
        action === 'save'
          ? { ...item, id: item.id || undefined, enabled }
          : { id: item.id, enabled, confirm: true };
      await call('schedule.' + action, request);
      edit(undefined);
      refresh();
      message(
        action === 'run'
          ? 'Run requested on the PC.'
          : action === 'delete'
            ? 'Schedule deleted.'
            : 'Schedule saved.'
      );
    } catch (error) {
      message(errorText(error));
    } finally {
      setPending(false);
    }
  }
  const disabled = pending || !online;
  return (
    <details className="od-block">
      <summary>Schedules · {catalog.schedules.length}</summary>
      {!full && (
        <p>
          Scheduled work can use PC tools, send messages and spend tokens. Manage it on the PC or a device with full
          tool and spending permissions.
        </p>
      )}
      {form && full ? (
        <form
          className="od-sheet"
          onSubmit={(event) => {
            event.preventDefault();
            void act(form, 'save');
          }}
        >
          <label>
            Name
            <input
              className="od-input"
              required
              value={form.name}
              onChange={(event) => edit({ ...form, name: event.target.value })}
            />
          </label>
          <label>
            Agent
            <select
              className="od-input"
              value={form.agentId || ''}
              required
              onChange={(event) => edit({ ...form, agentId: event.target.value })}
            >
              <option value="">Choose agent</option>
              {catalog.agents.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Prompt
            <textarea
              className="od-input"
              required
              rows={4}
              value={form.prompt || ''}
              onChange={(event) => edit({ ...form, prompt: event.target.value })}
            />
          </label>
          <label>
            Repeat
            <select
              className="od-input"
              value={advanced ? 'custom' : fields[4]}
              onChange={(event) => {
                custom(event.target.value === 'custom');
                if (event.target.value !== 'custom')
                  edit({
                    ...form,
                    cron: (advanced ? '0 9' : fields[0] + ' ' + fields[1]) + ' * * ' + event.target.value,
                  });
              }}
            >
              <option value="*">Every day</option>
              <option value="1-5">Weekdays</option>
              {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, i) => (
                <option value={i} key={day}>
                  Every {day}
                </option>
              ))}
              <option value="custom">Custom schedule</option>
            </select>
          </label>
          {advanced ? (
            <label>
              Five-part cron expression
              <input
                className="od-input"
                required
                placeholder="0 9 * * 1-5"
                value={form.cron}
                onChange={(event) => edit({ ...form, cron: event.target.value })}
              />
            </label>
          ) : (
            <label>
              Time
              <input
                className="od-input"
                required
                type="time"
                value={asTime(fields[1]) + ':' + asTime(fields[0])}
                onChange={(event) => {
                  if (!event.target.value) return;
                  const [hour, minute] = event.target.value.split(':').map(Number);
                  edit({ ...form, cron: minute + ' ' + hour + ' * * ' + fields[4] });
                }}
              />
            </label>
          )}
          <label>
            Time zone
            <input
              className="od-input"
              value={form.timezone || ''}
              placeholder="PC time zone"
              onChange={(event) => edit({ ...form, timezone: event.target.value })}
            />
          </label>
          <label className="od-option">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(event) => edit({ ...form, enabled: event.target.checked })}
            />
            Enable scheduled runs
          </label>
          <div className="od-row">
            <button type="button" className="od-btn" onClick={() => edit(undefined)}>
              Cancel
            </button>
            <button
              className="od-btn primary"
              disabled={disabled || !form.name.trim() || !form.prompt?.trim() || !form.agentId}
            >
              Save schedule
            </button>
          </div>
        </form>
      ) : (
        <>
          {full && <ScheduleAssistant catalog={catalog} call={call} open={open} offline={disabled} />}
          {!catalog.schedules.length && <small>No schedules on this PC.</small>}
          {catalog.schedules.map((item) => (
            <div key={item.id} className="od-entry">
              <h3>{item.name}</h3>
              <small>
                {item.enabled ? 'Enabled' : 'Paused'} {item.cron} {item.timezone}
              </small>
              {full && (
                <div className="od-row mt-2">
                  <button className="od-btn" disabled={disabled} onClick={() => open(item)}>
                    Edit
                  </button>
                  <button className="od-btn" disabled={disabled} onClick={() => void act(item, 'toggle')}>
                    {item.enabled ? 'Pause' : 'Enable'}
                  </button>
                  <button className="od-btn" disabled={disabled} onClick={() => void act(item, 'run')}>
                    Run now
                  </button>
                  <button
                    className="od-icon"
                    disabled={disabled}
                    aria-label={'Delete ' + item.name}
                    onClick={() => void act(item, 'delete')}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </div>
          ))}
          {full && (
            <button className="od-btn" disabled={disabled} onClick={() => open()}>
              <Plus />
              New schedule
            </button>
          )}
        </>
      )}
      {status && <p role="status">{status}</p>}
    </details>
  );
}
export { useInstall } from './browser-install';
function UsagePanel({ day, call, online }: { day?: UsageSummary; call: WebCall; online: boolean }) {
  const [period, choose] = useState<UsagePeriod>('day');
  const [summary, show] = useState<UsageSummary>();
  const [error, fail] = useState(false);
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    fail(false);
    if (!online || (period === 'day' && day)) return;
    show(undefined);
    call<UsageSummary>('usage', { period }).then(
      (data) => {
        if (active) show(data);
      },
      () => {
        if (active) fail(true);
      }
    );
    return () => {
      active = false;
    };
  }, [call, period, online, day?.totalTokens, day?.cost, retry]);
  const data = period === 'day' && day ? day : summary?.period === period ? summary : undefined;
  const money = (cost: number | null) =>
    cost == null
      ? 'No pricing'
      : new Intl.NumberFormat(undefined, {
          style: 'currency',
          currency: data?.currency || 'USD',
          maximumFractionDigits: 4,
        }).format(cost);
  return (
    <section className="od-block" aria-label="Token usage and estimated cost">
      <div className="od-row">
        <h3 className="grow">PC usage</h3>
        {(['day', 'week', 'month'] as const).map((item) => (
          <button
            key={item}
            className="od-quiet"
            aria-pressed={period === item}
            disabled={!online && item !== 'day'}
            onClick={() => choose(item)}
          >
            {item[0].toUpperCase() + item.slice(1)}
          </button>
        ))}
      </div>
      {data ? (
        <>
          <p aria-live="polite">
            <strong>{data.totalTokens.toLocaleString()} tokens</strong> ·{' '}
            {data.cost !== null && (data.unpricedProviders?.length ? 'Partial estimate ' : 'Estimated ')}
            {money(data.cost)}
          </p>
          <details>
            <summary>Usage details</summary>
            <small>
              All tasks on the PC ·{' '}
              {period === 'day'
                ? 'Since midnight'
                : period === 'week'
                  ? 'Since Monday'
                  : 'Since the first of the month'}{' '}
              in the PC’s time zone
            </small>
            <p>
              Cached input {(data.inputHitTokens ?? 0).toLocaleString()} · Other input{' '}
              {(data.inputMissTokens ?? data.inputTokens ?? 0).toLocaleString()} · Output{' '}
              {(data.outputTokens ?? 0).toLocaleString()}
            </p>
            {data.providerBreakdown?.map((row) => (
              <div key={row.provider} className="od-entry">
                <strong>{row.provider}</strong> · {row.totalTokens.toLocaleString()} tokens · {money(row.cost)}
                <small>
                  Cached input {row.inputHitTokens.toLocaleString()} · Other input{' '}
                  {row.inputMissTokens.toLocaleString()} · Output {row.outputTokens.toLocaleString()}
                </small>
                {row.unpricedEvents > 0 && (
                  <small>{row.unpricedEvents.toLocaleString()} events without pricing</small>
                )}
              </div>
            ))}
            <small>
              Estimates use pricing on your PC. Your provider’s bill or subscription allowance may differ.
            </small>
          </details>
        </>
      ) : error ? (
        <button className="od-btn" onClick={() => refresh((v) => v + 1)}>
          Retry usage
        </button>
      ) : online ? (
        <small role="status">Loading usage…</small>
      ) : null}
      {!online && <small>Offline · reconnect for current usage.</small>}
    </section>
  );
}

export function Settings({
  prefs,
  update,
  catalog,
  session,
  online,
  updated,
  install,
  logout,
  call,
  refresh,
  active,
  fail,
  draft,
  note,
}: Shared & {
  prefs: Preferences;
  update: (value: Partial<Preferences>) => void;
  updated: string;
  active: number;
  install?: () => Promise<void>;
  logout: () => void;
  draft: (text: string) => void;
}) {
  const [notification, setPermission] = useState(() =>
    'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [Help, setHelp] = useState<typeof import('./HelpLibrary').default>();
  return (
    <>
      <div className="od-row">
        <span className="od-avatar">
          <Layers />
        </span>
        <div>
          <h3>{session.name}</h3>
          <small>
            {session.profile} · {online ? 'PC connected' : 'Reconnecting'} · {time(updated)}
          </small>
        </div>
      </div>
      <div className="od-metrics">
        <div>
          <small>Running</small>
          {active}
        </div>
        <div>
          <small>Free on PC</small>
          {(catalog.diskFree / 1073741824).toFixed(1)} GB
        </div>
        <div>
          <small>App uptime</small>
          {Math.floor(catalog.uptime / 3600)}h {Math.floor(catalog.uptime / 60) % 60}m
        </div>
      </div>
      <UsagePanel day={catalog.usage} call={call} online={online} />
      <details className="od-block">
        <summary>Device permissions</summary>
        <BuildAccess session={session} />
        <h3>Granted permissions</h3>
        {!session.grants.length && <small>Read-only access</small>}
        {session.grants.map((grant) => (
          <p key={grant}>
            <Check /> {webPermissions[grant as WebGrant] || grant}
          </p>
        ))}
        <small>
          Manage paired devices, expiry and project access in OpenDeskMate on the PC. Your changes here affect this
          device only.
        </small>
      </details>
      <label>
        Theme
        <select className="od-input" value={prefs.theme} onChange={(e) => update({ theme: e.target.value })}>
          <option value="system">Match device</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </label>
      <label className="od-option">
        <input
          type="checkbox"
          checked={prefs.chatBackground}
          onChange={(event) => update({ chatBackground: event.target.checked })}
        />
        <span>
          Show chat background
          <small>Use each agent’s desktop background in Chat Mode on this device.</small>
        </span>
      </label>
      <label>
        Answer display for this agent and mode
        <select
          className="od-input"
          value={prefs.display}
          onChange={(e) => update({ display: e.target.value as Display })}
        >
          {Object.entries(displays).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Activity messages
        <select className="od-input" value={prefs.activity} onChange={(e) => update({ activity: e.target.value })}>
          <option value="always">Always show</option>
          <option value="working">Only while working</option>
          <option value="never">Never show</option>
        </select>
      </label>
      <label className="od-option">
        <input type="checkbox" checked={prefs.low} onChange={(e) => update({ low: e.target.checked })} />
        <span>
          Low bandwidth<small>Load images on demand and reduce preview updates.</small>
        </span>
      </label>
      <details className="od-block">
        <summary>
          <Bell /> Notifications
        </summary>
        <p>
          Receive a private alert while this browser is open. The Inbox is available even if notifications are
          blocked.
        </p>
        {notification === 'default' && (
          <button
            className="od-btn"
            onClick={() =>
              void Notification.requestPermission()
                .then(setPermission)
                .catch(() => setPermission('denied'))
            }
          >
            Allow notifications
          </button>
        )}
        {notification === 'granted' ? (
          Object.entries(alerts).map(([key, title]) => {
            const kind = key as Alert;
            return (
              <label className="od-option" key={key}>
                <input
                  type="checkbox"
                  checked={prefs.alerts.includes(kind)}
                  onChange={(event) =>
                    update({
                      alerts: event.target.checked
                        ? [...prefs.alerts, kind]
                        : prefs.alerts.filter((t) => t !== kind),
                    })
                  }
                />
                {title}
              </label>
            );
          })
        ) : (
          <small>On iPhone or iPad, add to Home Screen first. Check site permissions if alerts are blocked.</small>
        )}
      </details>
      <Schedules {...{ catalog, session, online, call, refresh, fail, note }} />
      <Queues {...{ call, session, online, note, fail }} />
      <details className="od-block">
        <summary>Connectors</summary>
        {catalog.connectors.map((item) => (
          <button
            key={item}
            className="od-plain od-entry"
            disabled={!session.grants.includes('chat')}
            onClick={() => draft('Use the ' + item + ' connector to ')}
          >
            {item}
            <ChevronRight />
          </button>
        ))}
        <small>
          Set up connectors, credentials and memory on the PC in Settings. Choosing a connector adds a draft. Only
          permitted sends can run.
        </small>
      </details>
      <details className="od-block">
        <summary>
          <ArrowDownToLine /> Install on this device
        </summary>
        {install && (
          <button className="od-btn" onClick={() => void install()}>
            Install OpenDeskMate Web
          </button>
        )}
        <p>
          On iPhone or iPad, open in Safari and choose Share → Add to Home Screen. In other browsers, use Install
          app or Add to Home screen from the browser menu.
        </p>
        <small>
          Keep OpenDeskMate running on your Windows PC. To pair another device, create a new code there.
        </small>
      </details>
      <details
        className="od-block"
        onToggle={(event) => {
          if (event.currentTarget.open && !Help) {
            void import('./HelpLibrary')
              .then((module) => setHelp(() => module.default))
              .catch(() => fail('Reconnect to the PC, then close and reopen Help.'));
          }
        }}
      >
        <summary>Help library</summary>
        {Help ? <Help /> : <small>Open while connected to load the manual.</small>}
      </details>
      <details className="od-block">
        <summary>Keyboard shortcuts</summary>
        <p>Ctrl / ⌘ K · Search conversations</p>
        <p>Ctrl / ⌘ Enter · Send</p>
        <p>Ctrl / ⌘ Shift F · Focus mode</p>
        <p>Escape · Close panel</p>
      </details>
      <button
        className="od-btn"
        onClick={() => {
          if (confirm('Sign out this device? Unsent local drafts will be lost. Work on the PC continues.'))
            logout();
        }}
      >
        Sign out of this device
      </button>
    </>
  );
}
