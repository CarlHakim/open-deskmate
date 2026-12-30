import { useMemo } from 'react';
import {
  ArrowUpRight,
  Bot,
  Bug,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleDashed,
  ClipboardCheck,
  Code2,
  FileCode2,
  FolderOpen,
  GitPullRequest,
  History,
  Lightbulb,
  ListFilter,
  ListTodo,
  Palette,
  Search,
  Smartphone,
  Users,
} from 'lucide-react';
import type { TaskMessage } from '@accomplish/shared';
import { summarizeBuildProgress, formatPlanStatusLabel, type ParsedPlanItem } from '@/lib/build-task-progress';
import { resultPayload } from '@main/opencode/tool-outcome';
import { editedPaths, type Chat, type Pending } from './web-state';
import './web-operator.css';

const mobileReview =
  'Review the layout at phone widths. Look for overflow, small touch targets and unreadable text. Describe what you could verify and what still needs testing.';
const starters = [
  {
    title: 'Review this project',
    Icon: Search,
    prompt:
      'Review this project and explain its structure, main features and any problems you find. Do not edit files.',
  },
  {
    title: 'Find and fix problems',
    Icon: Bug,
    prompt:
      'Look for bugs, explain the root cause and make a targeted fix. Verify the change with the checks available to you.',
  },
  {
    title: 'Improve the design',
    Icon: Palette,
    prompt:
      'Inspect the interface and suggest design improvements that preserve all existing functionality. Show me your plan before editing.',
  },
  { title: 'Check mobile layout', Icon: Smartphone, prompt: mobileReview },
  {
    title: 'Check project files',
    Icon: ClipboardCheck,
    prompt:
      'Check the project files for syntax errors and merge conflicts. Summarise any issues and mention files you could not check.',
  },
  {
    title: 'Suggest improvements',
    Icon: Lightbulb,
    prompt:
      'Suggest the most useful improvements for this project, ranked by user impact and effort. Do not edit files.',
  },
];

export function BuildGreeting({
  name,
  writable,
  disabled,
  insert,
  projects,
  history,
}: {
  name: string;
  writable: boolean;
  disabled?: boolean;
  insert: (text: string) => void;
  projects: () => void;
  history: () => void;
}) {
  return (
    <section className="od-op-greeting" aria-label="Build suggestions">
      <div className="od-op-heading">
        <Bot aria-hidden />
        <h1>{name}</h1>
      </div>
      <p>
        {writable
          ? 'Describe a change or choose a starting prompt. You can edit it before running.'
          : 'You can follow work on this project. Open Tools to see the permissions needed to start a build.'}
      </p>
      {writable && (
        <div className="od-op-starters">
          {starters.map(({ title, Icon, prompt }) => (
            <button key={title} className="od-btn" disabled={disabled} onClick={() => insert(prompt)}>
              <Icon aria-hidden />
              <span>{title}</span>
              <ArrowUpRight aria-hidden />
            </button>
          ))}
        </div>
      )}
      <div className="od-row">
        <button className="od-quiet" onClick={projects}>
          <FolderOpen /> Projects
        </button>
        <button className="od-quiet" onClick={history}>
          <History /> History
        </button>
      </div>
    </section>
  );
}

export function ActivityPicker({ value, change }: { value: string; change: (value: string) => void }) {
  const options = { always: 'Always show', working: 'Only while working', never: 'Never show' };
  const hint = 'Activity bubbles · ' + (options[value as keyof typeof options] || options.working);
  return (
    <label className="od-icon od-op-activity" title={hint}>
      <ListFilter aria-hidden />
      <select aria-label="Build activity bubbles" value={value} onChange={(e) => change(e.target.value)}>
        {Object.entries(options).map(([key, title]) => (
          <option key={key} value={key}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}

type StageProps = { task?: Chat; running: boolean; pending?: Pending };
function buildStage({ task, running, pending }: StageProps) {
  if (pending?.budget?.paused || pending?.review) return 'Paused';
  if (pending?.requests?.length || task?.status === 'waiting_permission') return 'Waiting';
  if (task?.status === 'queued') return 'Queued';
  if (!running) {
    if (task?.status === 'failed') return 'Failed';
    if (task?.status === 'cancelled') return 'Stopped';
    if (task?.status === 'interrupted') return task.result?.buildReview?.status === 'pending' ? 'Review' : 'Paused';
    return 'Ready';
  }
  const last = task?.messages.at(-1);
  const event = task?.activity?.at(-1);
  const name =
    last?.toolName && last.toolName !== 'tool_result' && (!event || last.timestamp >= event.timestamp)
      ? last.toolName
      : event?.title || '';
  if (!name || /plan|todo|think/i.test(name)) return 'Planning';
  if (/check|test|verif|lint|validat|review/i.test(name)) return 'Checking';
  if (/read|search|glob|grep|list|inspect|fetch|git.status/i.test(name)) return 'Researching';
  if (/edit|creat|writ|patch|implement/i.test(name)) return 'Creating';
  return 'Working';
}

export function BuildStage(props: StageProps) {
  const stage = buildStage(props);
  const blocked = ['Paused', 'Waiting', 'Failed', 'Review', 'Stopped'].includes(stage);
  return (
    <span
      className={
        'od-phase od-op-stage' + (blocked ? ' held' : props.running && stage !== 'Queued' ? ' active' : '')
      }
      role="status"
    >
      {stage}
    </span>
  );
}

function Steps({ plan }: { plan: ParsedPlanItem[] }) {
  const completed = plan.filter((s) => s.status === 'completed').length;
  const Icon = completed === plan.length ? CheckCircle2 : ListTodo;
  return (
    <details className="od-op-steps">
      <summary>
        <span>
          <Icon />
          {completed} of {plan.length} {plan.length === 1 ? 'step' : 'steps'} complete
          <ChevronDown />
        </span>
        <progress aria-label="Completed project steps" max={plan.length} value={completed} />
      </summary>
      <ol>
        {plan.map((item, index) => (
          <li key={index} data-state={item.status}>
            {item.status === 'completed' ? <CheckCircle2 /> : <CircleDashed />}
            <span>{item.content}</span>
            <small>{formatPlanStatusLabel(item.status)}</small>
          </li>
        ))}
      </ol>
    </details>
  );
}

// Only pass plain project-relative names from the recorded edit receipts.
// Older desktop sessions sometimes contain absolute paths. Never guess a
// matching file or send an absolute path back to the file browser.
function localPath(name: string) {
  const path = name.replaceAll('\\', '/').replace(/^\.\//, '');
  if (path.includes(':') || path.split('/').some((part) => !part || part === '.' || part === '..')) return;
  return path;
}

export type OperatorLinks = {
  pending?: Pending;
  activityPanel?: () => void;
  showFile?: (path: string) => void;
  gitFiles?: { path: string; added?: number; removed?: number }[];
  reviewFiles?: () => void;
  suggest?: (text: string) => void;
};

function EditedFiles({
  paths,
  showFile,
  gitFiles,
  reviewFiles,
  historical,
}: OperatorLinks & { paths: string[]; historical?: boolean }) {
  const counts = useMemo(() => new Map(gitFiles?.map((row) => [row.path, row])), [gitFiles]);
  return (
    <>
      <details className="od-op-files" open={!historical && paths.length <= 5}>
        <summary>
          <ChevronDown />
          {paths.length} {paths.length === 1 ? 'file' : 'files'} edited
        </summary>
        <div>
          {paths.map((path) => {
            const name = localPath(path);
            const file = name ? counts.get(name) : undefined;
            const content = (
              <>
                <FileCode2 />
                <span>{name || path.split(/[\\/]/).at(-1)}</span>
                {file?.added !== undefined && file.removed !== undefined && (
                  <small className="od-op-lines" aria-label="Whole file at last Git review">
                    <b>+{file.added}</b> <em>−{file.removed}</em>
                  </small>
                )}
              </>
            );
            return name && showFile ? (
              <button title={'Open ' + name} onClick={() => showFile(name)} key={path}>
                {content}
                <ArrowUpRight />
              </button>
            ) : (
              <div key={path}>{content}</div>
            );
          })}
        </div>
      </details>
      {reviewFiles && (
        <button className="od-btn od-op-review" onClick={reviewFiles}>
          <Code2 />
          Review changes
        </button>
      )}
    </>
  );
}

// Keep a compact receipt from the preceding turn just above each follow-up.
// The full latest-turn card below also works while a tool is still streaming.
export function pastEditCounts(messages: TaskMessage[]) {
  const receipts = new Map<string, string[]>();
  let start = 0;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].type !== 'user') continue;
    if (i > start) {
      const paths = editedPaths(messages.slice(start, i));
      if (paths.length) receipts.set(messages[i].id, paths);
    }
    start = i;
  }
  return receipts;
}

export function EarlierEdits({ paths, showFile }: Pick<OperatorLinks, 'showFile'> & { paths: string[] }) {
  return (
    <section className="od-op-report" aria-label="Previous file edits">
      <EditedFiles paths={paths} showFile={showFile} historical />
    </section>
  );
}

// A successful project_check tool call may still report syntax errors or
// a partial scan. Keep it separate from Windows tests and quality checks.
function projectScan(turn: TaskMessage[], running: boolean) {
  let latest: string | undefined;
  let call: string | undefined;
  for (const message of turn) {
    const execution = message.toolExecution;
    if (message.type !== 'tool' || !execution) continue;
    if (message.toolName === 'project_check') call = execution.callId;
    else if (!call || execution.callId !== call || message.toolName !== 'tool_result') continue;
    if (execution.status === 'started') {
      latest = running ? 'Scanning project files' : 'File scan incomplete';
      continue;
    }
    const report = resultPayload(message.content) as
      | { checked?: number; issues?: unknown[]; skipped?: number; truncated?: boolean }
      | undefined;
    if (
      execution.status !== 'completed' ||
      execution.failure ||
      !Number.isSafeInteger(report?.checked) ||
      !Array.isArray(report?.issues)
    ) {
      latest = 'File scan incomplete';
      continue;
    }
    const partial = report.truncated || report.skipped;
    const count = report.issues.length;
    latest = !report.checked
      ? 'No files checked'
      : (partial ? 'Partial scan' : 'File scan') +
        ' · ' +
        report.checked +
        (report.checked === 1 ? ' file' : ' files') +
        ' · ' +
        count +
        (count === 1 ? ' issue' : ' issues');
  }
  return latest;
}

type ReportProps = OperatorLinks & {
  task: Chat;
  running: boolean;
  canWrite: boolean;
  richAnswers?: boolean;
  showChecks: () => void;
  offset: number;
};
export function BuildSummary({
  task,
  pending,
  running,
  canWrite,
  richAnswers,
  showFile,
  gitFiles,
  reviewFiles,
  activityPanel,
  suggest,
  showChecks,
  offset,
}: ReportProps) {
  const { plan, checks, paths, scan, promptId, hasAnswer } = useMemo(() => {
    const progress = summarizeBuildProgress(task.messages, running);
    let start = task.messages.length - 1;
    while (start > 0 && task.messages[start].type !== 'user') start--;
    const turn = task.messages.slice(Math.max(start, 0));
    return {
      ...progress,
      paths: editedPaths(task.messages),
      scan: projectScan(turn, running),
      hasAnswer: turn.some((item) => item.type === 'assistant'),
    };
  }, [task.messages, running]);
  const outputs = !running ? task.result?.buildDeliverableChecks || [] : [];
  const verified = outputs.filter((s) => s.passed).length;
  const agents = pending?.subagents ?? [];
  const fullyChecked = checks.every((c) => c.status === 'passed') && verified === outputs.length;
  const VerifyIcon = fullyChecked ? CheckCircle2 : CircleAlert;
  const next = !running && canWrite && suggest && task.status === 'completed';
  // RichMarkdown already includes the interactive RunReport for a finished
  // answer. Only supply a second verification view when it is unavailable.
  const showVerification = (checks.length > 0 || outputs.length > 0) && (!richAnswers || running || !hasAnswer);
  if (!plan.length && !paths.length && !showVerification && !agents.length && !next && !scan) return null;
  return (
    <section key={promptId} className="od-op-report" aria-label="Current build progress">
      {offset > 0 && !promptId && <small>Showing the loaded part of this turn.</small>}
      {!!plan.length && <Steps plan={plan} />}
      {!!paths.length && (
        <EditedFiles paths={paths} showFile={showFile} reviewFiles={reviewFiles} gitFiles={gitFiles} />
      )}
      {!!agents.length && (
        <button className="od-quiet od-op-agents" onClick={activityPanel} disabled={!activityPanel}>
          <Users />
          Background work · {agents.length} {agents.length === 1 ? 'agent' : 'agents'}
          <small>{agents.length === 1 ? agents[0].status : 'Details'}</small>
          <ArrowUpRight />
        </button>
      )}
      {scan && (
        <button className="od-quiet od-op-scan" onClick={showChecks}>
          <ClipboardCheck />
          {scan}
          <ArrowUpRight />
        </button>
      )}
      {showVerification && (
        <details className="od-op-checks">
          <summary data-state={fullyChecked ? 'completed' : 'review'}>
            <VerifyIcon />
            {[
              checks.length
                ? fullyChecked
                  ? checks.length === 1
                    ? '1 check passed'
                    : checks.length + ' checks passed'
                  : checks.filter((c) => c.status === 'passed').length + '/' + checks.length + ' checks passed'
                : '',
              outputs.length ? verified + '/' + outputs.length + ' outputs verified' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            <ChevronDown />
          </summary>
          {checks.map((item) => (
            <div key={item.key}>
              {item.label} · {item.status}
            </div>
          ))}
          {outputs.map((item, i) => (
            <div key={i}>
              {item.path} · {item.passed ? 'verified' : 'needs review'}
              {item.detail && <small>{item.detail}</small>}
            </div>
          ))}
        </details>
      )}
      {next && (
        <div className="od-op-next">
          <strong>Suggested next steps</strong>
          <div className="od-row">
            <button className="od-btn" onClick={() => suggest(mobileReview)}>
              <Smartphone />
              Check mobile layout
            </button>
            {reviewFiles && !paths.length ? (
              <button className="od-btn" onClick={reviewFiles}>
                <GitPullRequest />
                View changes
              </button>
            ) : (
              <button className="od-btn" onClick={showChecks}>
                <ClipboardCheck />
                View checks
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
