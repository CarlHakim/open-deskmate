import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, ArrowRight, Check, ChevronDown, X } from 'lucide-react';
import type { PermissionRequest } from '@accomplish/shared';
import { DEFAULT_BUILD_TOKEN_LIMIT, validBuildBudget, type BuildBudgetPolicy } from '@shared/types/build-mode';
import { allowancePolicy, budgetDescription, spendingCeiling, type WebAllowance } from '@/lib/web-build-budget';
import { suggestedLimit } from '@/lib/build-budget-preferences';
import { type Chat, type Pending, type Proposal, time, formatTokens } from './web-state';
import { summarizeBuildProgress } from '@/lib/build-task-progress';

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      className="od-dialog"
      aria-label={title}
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <div>
        <header className="od-bar">
          <h2>{title}</h2>
          <button className="od-icon" onClick={close} aria-label="Close dialog">
            <X />
          </button>
        </header>
        <div className="od-sheet">{children}</div>
      </div>
    </dialog>
  );
}

export function Permissions({
  request,
  answer,
  disabled,
  permitted,
}: {
  request: PermissionRequest;
  answer: (payload: Record<string, unknown>) => void;
  disabled: boolean;
  permitted: boolean;
}) {
  const [values, set] = useState<string[]>([]);
  const [message, change] = useState('');
  const question = request.type === 'question';
  const details =
    request.contentPreview || (request.toolInput != null && JSON.stringify(request.toolInput, null, 2));
  return (
    <section className="od-request" aria-label={question ? 'Question' : 'Approval required'}>
      <strong>{request.question || request.toolName || 'Permission required'}</strong>
      {request.fileOperation && (
        <p>
          {request.fileOperation} {request.filePath} {request.targetPath && '→ ' + request.targetPath}
        </p>
      )}
      {details && <pre>{details}</pre>}
      {request.options?.map((opt) => (
        <label key={opt.label} className="od-option">
          <input
            type={request.multiSelect ? 'checkbox' : 'radio'}
            name={request.id}
            checked={values.includes(opt.label)}
            disabled={disabled || !permitted}
            onChange={(event) =>
              set(
                request.multiSelect
                  ? event.target.checked
                    ? [...values, opt.label]
                    : values.filter((v) => v !== opt.label)
                  : [opt.label]
              )
            }
          />
          <span>
            {opt.label}
            {opt.description && <small>{opt.description}</small>}
          </span>
        </label>
      ))}
      {permitted ? (
        <div className="od-row">
          <input
            className="od-input grow"
            aria-label={question ? 'Your answer' : 'Optional reason'}
            value={message}
            onChange={(event) => change(event.target.value)}
            placeholder={question ? 'Your own answer…' : 'Optional reason'}
          />
          <button
            className="od-btn"
            disabled={disabled}
            onClick={() => answer({ requestId: request.id, decision: 'deny', message })}
          >
            {question ? 'Skip' : 'Deny'}
          </button>
          <button
            className="od-btn primary"
            disabled={disabled || (question && !values.length && !message.trim())}
            onClick={() => answer({ requestId: request.id, decision: 'allow', selectedOptions: values, message })}
          >
            <Check />
            {question ? 'Answer' : 'Allow once'}
          </button>
        </div>
      ) : (
        <p>Continue on the PC or a device with approval rights.</p>
      )}
    </section>
  );
}

export function Plan({
  proposal,
  allowance,
  allowed,
  busy,
  approve,
  share,
  close,
}: {
  proposal: Proposal;
  allowance?: WebAllowance;
  allowed: boolean;
  busy: boolean;
  approve: (data: Pick<Proposal, 'change' | 'check' | 'files'>) => void;
  share?: (data: Pick<Proposal, 'change' | 'check' | 'files'>) => void;
  close: () => void;
}) {
  const [change, setChange] = useState(proposal.change);
  const [check, setCheck] = useState(proposal.check);
  const [files, setFiles] = useState(proposal.files.join('\n'));
  const paths = files
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    <Modal title="Review the Build plan" close={close}>
      <p>The PC has inspected the project. Set the scope before starting work.</p>
      <p>Task allowance · {budgetDescription(allowance)}</p>
      <details>
        <summary>Inspected files ({proposal.inspected.length})</summary>
        <pre>{proposal.inspected.join('\n')}</pre>
      </details>
      <label>
        What to change
        <textarea className="od-input" rows={4} value={change} onChange={(e) => setChange(e.target.value)} />
      </label>
      <label>
        How to verify
        <textarea className="od-input" rows={3} value={check} onChange={(e) => setCheck(e.target.value)} />
      </label>
      <label>
        Allowed project files, one path per line
        <textarea className="od-input" rows={4} value={files} onChange={(e) => setFiles(e.target.value)} />
      </label>
      {share && (
        <small>
          Send this prompt and plan for review on the PC or another authorised device. The plan expires after 15
          minutes. No agent starts until approved.
        </small>
      )}
      {!allowed && !share && (
        <p>Approval requires additional device permissions. Review this device’s access on the PC.</p>
      )}
      <div className="od-row justify-end">
        <button className="od-btn" disabled={busy} onClick={close}>
          Edit prompt
        </button>
        {share && (
          <button
            className="od-btn"
            disabled={busy || !change.trim() || !check.trim() || !paths.length}
            onClick={() => share({ change, check, files: paths })}
          >
            Request approval
          </button>
        )}
        {allowed && (
          <button
            className="od-btn primary"
            disabled={!allowed || busy || !change.trim() || !check.trim() || !paths.length}
            onClick={() => approve({ change, check, files: paths })}
          >
            Approve and run <ArrowRight />
          </button>
        )}
      </div>
    </Modal>
  );
}

export function OutputReview({
  id,
  criterion,
  allowed,
  busy,
  decide,
}: {
  id: string;
  criterion: string;
  allowed: boolean;
  busy: boolean;
  decide: (payload: { reviewId: string; accept: boolean; feedback: string }) => void;
}) {
  const [feedback, set] = useState('');
  return (
    <section className="od-request" aria-label="Review Build results">
      <strong>Does the result meet this requirement?</strong>
      <p>{criterion}</p>
      {allowed ? (
        <div className="od-row">
          <input
            className="od-input grow"
            aria-label="Review feedback"
            placeholder="Feedback for the agent…"
            maxLength={2000}
            disabled={busy}
            value={feedback}
            onChange={(event) => set(event.target.value)}
          />
          <button
            className="od-btn"
            disabled={busy}
            onClick={() => decide({ reviewId: id, accept: false, feedback })}
          >
            Request changes
          </button>
          <button
            className="od-btn primary"
            disabled={busy}
            onClick={() => decide({ reviewId: id, accept: true, feedback })}
          >
            Accept work
          </button>
        </div>
      ) : (
        <small>Continue on the PC or a device with Build and approval permissions.</small>
      )}
    </section>
  );
}

type Budget = NonNullable<Pending['budget']>;
function tone(limit: number, remaining: number, thresholds: number[]) {
  // Compare before rounding so just under 5% is already critical.
  return remaining / limit < thresholds[1] / 100 ? 'low' : remaining / limit < thresholds[0] / 100 ? 'warn' : 'ok';
}

export function TokenButton({
  budget,
  initial,
  thresholds,
  open,
}: {
  budget?: Budget | null;
  initial?: WebAllowance;
  thresholds: number[];
  open: () => void;
}) {
  const policy = allowancePolicy(budget ? (budget.policy ?? budget.limit) : initial);
  const remaining = budget?.remaining ?? policy.limit;
  const color = policy.mode === 'unlimited' ? 'ok' : tone(policy.limit, remaining, thresholds);
  const label =
    policy.mode === 'unlimited'
      ? 'Unlimited'
      : policy.mode === 'warn'
        ? remaining
          ? formatTokens.format(remaining) + ' to warning'
          : 'Threshold reached'
        : formatTokens.format(remaining) + ' left' + (policy.mode === 'auto' ? ' · Auto' : '');
  const description =
    policy.mode === 'unlimited'
      ? 'No task token cap'
      : remaining.toLocaleString() +
        (remaining === 1 ? ' token' : ' tokens') +
        (policy.mode === 'warn' ? ' to warning' : ' left') +
        ' · ' +
        budgetDescription(policy);
  return (
    <button
      className={'od-token ' + color}
      onClick={open}
      aria-label="Build task token allowance"
      aria-description={description}
      title={description}
    >
      <span className="od-dot" />
      {label}
      <ChevronDown />
    </button>
  );
}

export function BudgetNotice({
  budget,
  thresholds,
  running,
  open,
}: {
  budget: Budget;
  thresholds: number[];
  running: boolean;
  open: () => void;
}) {
  const [notice, setNotice] = useState('');
  const seen = useRef(new Set<string>());
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    const policy = budget.policy;
    const event = budget.increases?.[0];
    const id = event ? event.at + ':' + event.to : '';
    const raised = event && id !== last.current && (running || last.current !== undefined);
    last.current = id;
    if (budget.paused || policy?.mode === 'unlimited') return setNotice('');
    const reached = policy?.mode === 'warn' && budget.used + budget.reserved >= budget.limit;
    const color = tone(budget.limit, budget.remaining, thresholds);
    const key = policy?.mode + ':' + budget.limit + ':' + (reached ? 'reached' : color);
    if (reached && !seen.current.has(key)) {
      seen.current.add(key);
      setNotice('Warning threshold reached. Build can keep working without a task cap.');
    } else if (raised && policy?.mode === 'auto' && policy.notify !== false) {
      setNotice('Build allowance increased automatically to ' + event.to.toLocaleString() + ' tokens.');
    } else if (running && color !== 'ok' && policy?.warnings !== false && !seen.current.has(key)) {
      seen.current.add(key);
      setNotice(
        budget.remaining.toLocaleString() +
          (policy?.mode === 'warn' ? ' tokens until the warning threshold.' : ' tokens left in this allowance.')
      );
    }
  }, [budget, thresholds, running]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 15000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (budget.paused || !notice) return null;
  return (
    <div role="status">
      <button className="od-notice" onClick={open}>
        {notice}
      </button>
    </div>
  );
}

export function BudgetForm({
  budget,
  initial,
  thresholds,
  change,
  allowed,
  canIncrease,
  canDisable,
  busy,
  save,
  revision,
}: {
  budget?: Budget | null;
  initial?: WebAllowance;
  thresholds: number[];
  change: (values: number[]) => void;
  revision?: string;
  allowed: boolean;
  canIncrease: boolean;
  canDisable: boolean;
  busy: boolean;
  save: (limit: WebAllowance, resume: boolean) => void;
}) {
  const current = allowancePolicy(budget ? (budget.policy ?? budget.limit) : initial);
  const [edit, set] = useState<BuildBudgetPolicy>(current);
  const [orange, setOrange] = useState(String(thresholds[0]));
  const [red, setRed] = useState(String(thresholds[1]));
  const original = useRef(revision);
  if (revision !== original.current)
    return (
      <p role="alert">This task changed on the PC. Close and reopen the allowance to review the latest amount.</p>
    );
  const { mode, limit } = edit;
  const auto = mode === 'auto';
  const uncapped = mode === 'warn' || mode === 'unlimited';
  const committed = (budget?.used ?? 0) + (budget?.reserved ?? 0);
  const needed = committed + (budget?.nextRequest || 1);
  const ceiling = spendingCeiling(edit);
  const permitted = uncapped
    ? canIncrease && canDisable
    : canIncrease || (mode === 'fixed' && !budget && limit <= DEFAULT_BUILD_TOKEN_LIMIT);
  const valid = permitted && validBuildBudget(edit) && (ceiling === undefined || ceiling >= committed);
  const covered = ceiling === undefined || ceiling >= needed;
  const ok = Number.isInteger(+orange) && Number.isInteger(+red) && +orange <= 100 && +orange > +red && +red >= 1;
  function submit(resume: boolean, value = edit) {
    const warnings = value.warnings !== false;
    if (value.mode === 'unlimited') return save(null, resume);
    if (value.mode === 'fixed' && warnings) return save(value.limit, resume);
    save(
      {
        mode: value.mode,
        limit: value.limit,
        warnings,
        ...(value.mode === 'auto'
          ? { increment: value.increment, maximum: value.maximum, notify: value.notify !== false }
          : {}),
      },
      resume
    );
  }
  function number(label: string, field: 'limit' | 'increment' | 'maximum') {
    return (
      <label>
        {label}
        <input
          type="number"
          step={1}
          min={1}
          className="od-input"
          value={edit[field] || ''}
          onChange={(e) => set({ ...edit, [field]: Number(e.target.value) })}
        />
      </label>
    );
  }
  return (
    <>
      <p>
        The allowance covers this task, its cached history and its subagents. The PC checks the cost of the next
        request before sending it.
      </p>
      {budget && (
        <>
          <strong>{budgetDescription(current)}</strong>
          <div className="od-metrics">
            <div>
              <small>Used</small>
              {budget.used.toLocaleString()}
            </div>
            <div>
              <small>Reserved</small>
              {budget.reserved.toLocaleString()}
            </div>
            <div>
              <small>{current.mode === 'warn' ? 'Until warning' : 'Remaining'}</small>
              {current.mode === 'unlimited' ? 'Unlimited' : budget.remaining.toLocaleString()}
            </div>
          </div>
          {budget.cachedInput != null && (
            <small>Used tokens include {budget.cachedInput.toLocaleString()} cached input tokens.</small>
          )}
          {!!budget.increases?.length && (
            <details>
              <summary>Recent automatic increases ({budget.increases.length})</summary>
              {budget.increases.map((item) => (
                <div key={item.at + ':' + item.to}>
                  {time(item.at)} · {item.from.toLocaleString()} → {item.to.toLocaleString()} tokens
                </div>
              ))}
            </details>
          )}
        </>
      )}
      {budget?.paused && (
        <p className="od-notice">
          This task is paused. Resume it here without resending the prompt.
          {budget.nextRequest
            ? ' The limit or automatic maximum must cover at least ' + needed.toLocaleString() + ' tokens.'
            : ' The exact next request size is unavailable.'}
        </p>
      )}
      {allowed ? (
        <>
          <label>
            Limit mode
            <select
              className="od-input"
              value={mode}
              onChange={(event) => {
                const next = event.target.value as BuildBudgetPolicy['mode'];
                set({
                  ...edit,
                  mode: next,
                  limit: edit.limit || current.limit,
                  ...(next === 'auto'
                    ? {
                        increment: edit.increment ?? 250000,
                        maximum: edit.maximum ?? Math.max(edit.limit, 2000000),
                      }
                    : {}),
                });
              }}
            >
              <option value="fixed">Fixed limit</option>
              {canIncrease && <option value="auto">Automatic increase</option>}
              {canIncrease && canDisable && <option value="warn">Warn only</option>}
              {canIncrease && canDisable && <option value="unlimited">Unlimited</option>}
              {!permitted && uncapped && (
                <option disabled value={mode}>
                  Choose a capped mode
                </option>
              )}
            </select>
          </label>
          {mode === 'fixed' && <small>Pause before sending a request that could exceed the limit.</small>}
          {auto && <small>Increase only when needed. Pause before exceeding the maximum.</small>}
          {mode === 'warn' && <small>Warn at the threshold and keep working. Usage can exceed this amount.</small>}
          {uncapped && (
            <small>No task spending cap. Provider charges and project spending limits still apply.</small>
          )}
          {mode !== 'unlimited' &&
            number(mode === 'warn' ? 'Warning threshold in tokens' : 'Task limit in tokens', 'limit')}
          {auto && (
            <>
              <div className="od-row">
                {number('Increase by', 'increment')}
                {number('Maximum in tokens', 'maximum')}
              </div>
              <label className="od-option">
                <input
                  type="checkbox"
                  checked={edit.notify !== false}
                  onChange={(e) => set({ ...edit, notify: e.target.checked })}
                />
                Notify on automatic increases
              </label>
            </>
          )}
          {mode !== 'unlimited' && (
            <label className="od-option">
              <input
                type="checkbox"
                checked={edit.warnings !== false}
                onChange={(e) => set({ ...edit, warnings: e.target.checked })}
              />
              Early warnings at the indicator thresholds
            </label>
          )}
          {!canIncrease && (
            <small>This device can set up to {DEFAULT_BUILD_TOKEN_LIMIT.toLocaleString()} tokens.</small>
          )}
          {!permitted && uncapped && <small>This device can only set a capped allowance.</small>}
          {!validBuildBudget(edit) && (
            <small>Use positive whole numbers. The maximum must cover the starting limit.</small>
          )}
          {ceiling !== undefined && ceiling < committed && (
            <small>Cover at least the used and reserved tokens.</small>
          )}
          <div className="od-row">
            <button className="od-btn" disabled={busy || !valid} onClick={() => submit(false)}>
              Save allowance
            </button>
            {budget?.paused && (
              <button className="od-btn primary" disabled={busy || !valid || !covered} onClick={() => submit(true)}>
                {mode === 'fixed' ? 'Increase and resume' : 'Save and resume'}
              </button>
            )}
          </div>
          {budget?.paused && canIncrease && !covered && ceiling !== undefined && validBuildBudget(edit) && (
            <button
              className="od-btn"
              disabled={busy}
              onClick={() =>
                submit(true, {
                  ...edit,
                  [auto ? 'maximum' : 'limit']: suggestedLimit(
                    budget.used,
                    budget.reserved,
                    ceiling,
                    budget.nextRequest
                  ),
                })
              }
            >
              Set {auto ? 'maximum' : 'limit'} to{' '}
              {suggestedLimit(budget.used, budget.reserved, ceiling, budget.nextRequest).toLocaleString()} and
              resume
            </button>
          )}
        </>
      ) : (
        <small>Change the allowance on the PC or a device with spending permissions.</small>
      )}
      <h3>Indicator colours on this device</h3>
      <div className="od-row">
        <label>
          Orange below %
          <input
            className="od-input"
            type="number"
            min={2}
            max={100}
            value={orange}
            onChange={(e) => setOrange(e.target.value)}
          />
        </label>
        <label>
          Red below %
          <input
            className="od-input"
            type="number"
            min={1}
            max={99}
            value={red}
            onChange={(e) => setRed(e.target.value)}
          />
        </label>
      </div>
      {!ok && <small>Use whole percentages from 1 to 100. Red must be below orange.</small>}
      <button className="od-btn" disabled={!ok} onClick={() => change([+orange, +red])}>
        Save warnings
      </button>
    </>
  );
}

export function Activity({
  task,
  pending,
  paths,
  control,
  busy,
}: {
  task?: Chat;
  pending?: Pending;
  paths: string[];
  busy: boolean;
  control?: (data: Record<string, unknown>) => void;
}) {
  const [prompts, set] = useState<Record<string, string>>({});
  if (!task) return <p>Open a conversation to see its steps and results.</p>;
  const progress = summarizeBuildProgress(task.messages, Boolean(pending?.running));
  return (
    <>
      <h3>
        {task.buildMode ? 'Build' : 'Chat'} · {task.status.replace('_', ' ')}
      </h3>
      {!!paths.length && (
        <details>
          <summary>{paths.length} files edited in this turn</summary>
          <pre>{paths.join('\n')}</pre>
        </details>
      )}
      {pending?.restricted && (
        <small>
          This agent run uses project tools. It cannot run commands on the PC. Changes to tool access apply when a
          new run starts.
        </small>
      )}
      {progress.plan.length > 0 && (
        <section>
          <h3>Plan</h3>
          {progress.plan.map((item) => (
            <div className="od-event" key={item.id}>
              <strong>{item.content}</strong>
              <small>{item.status}</small>
            </div>
          ))}
        </section>
      )}
      {!!pending?.subagents.length && (
        <section>
          <h3>Background work</h3>
          {pending.subagents.map((item) => (
            <details className="od-event" key={item.runId}>
              <summary>
                {item.childAgentId} · {item.status}
              </summary>
              <p>{item.summary}</p>
              {item.result && (
                <pre>{typeof item.result === 'string' ? item.result : JSON.stringify(item.result, null, 2)}</pre>
              )}
              {control && (
                <div className="od-row">
                  <button
                    className="od-btn"
                    disabled={busy}
                    onClick={() => control({ runId: item.runId, action: 'diagnose' })}
                  >
                    Diagnose
                  </button>
                  <button
                    className="od-btn"
                    disabled={busy}
                    onClick={() => control({ runId: item.runId, action: 'stop' })}
                  >
                    Stop subagent
                  </button>
                  {!pending.restricted && pending.canRespond !== false && (
                    <>
                      <button
                        className="od-btn"
                        disabled={busy}
                        onClick={() => control({ runId: item.runId, action: 'resume' })}
                      >
                        Resume
                      </button>
                      <input
                        className="od-input grow"
                        placeholder="Give a direction…"
                        aria-label={'Direction for ' + item.childAgentId}
                        value={prompts[item.runId] || ''}
                        onChange={(event) => set({ ...prompts, [item.runId]: event.target.value })}
                      />
                      <button
                        className="od-btn"
                        disabled={busy || !prompts[item.runId]?.trim()}
                        onClick={() => control({ runId: item.runId, action: 'send', prompt: prompts[item.runId] })}
                      >
                        Send
                      </button>
                    </>
                  )}
                </div>
              )}
            </details>
          ))}
        </section>
      )}
      {!!progress.checks.length && (
        <section>
          <h3>Verification</h3>
          {progress.checks.map((item) => (
            <details className="od-event" key={item.key}>
              <summary>
                {item.label} · {item.status}
              </summary>
              <pre>{item.detail}</pre>
            </details>
          ))}
        </section>
      )}
      {task.result?.error && (
        <div className="od-notice">
          <AlertCircle />
          {task.result.error}
        </div>
      )}
      <section>
        <h3>Timeline</h3>
        {task.activity?.length ? (
          [...task.activity].reverse().map((item) => (
            <details className="od-event" key={item.id}>
              <summary>
                {item.title}
                <small>
                  {time(item.timestamp)} {item.status}
                </small>
              </summary>
              {item.detail && <pre>{item.detail}</pre>}
            </details>
          ))
        ) : (
          <small>Started {time(task.createdAt)}. Detailed activity will appear here when available.</small>
        )}
      </section>
    </>
  );
}
