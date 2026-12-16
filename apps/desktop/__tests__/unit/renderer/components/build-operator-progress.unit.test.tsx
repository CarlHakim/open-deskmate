// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BuildQualityCheckRun, TaskMessage } from '@accomplish/shared';
import { afterEach, expect, it } from 'vitest';
import { BuildOperatorProgress, BuildPastProgress } from '@/components/build/BuildOperatorProgress';
import { projectActivityBubbles } from '@/lib/activity-bubbles';
import { buildProgressRows, manualCheckForTurn, summarizeBuildProgress } from '@/lib/build-task-progress';

afterEach(cleanup);

function message(id: string, fields: Partial<TaskMessage> = {}): TaskMessage {
  return { id, type: 'tool', content: '', timestamp: '2026-12-08T12:00:00Z', ...fields };
}

const prompt = message('prompt', { type: 'user', content: 'Improve the installer' });
const steps = [
  { content: 'Read the release script', status: 'completed' },
  { content: 'Check the installer', status: 'in_progress' },
];
const planUpdate = message('plan', {
  toolName: 'todowrite',
  toolInput: { todos: steps },
  toolExecution: { status: 'completed' },
});

it('keeps one live checklist outside a hidden transcript and leaves it expandable when the turn ends', () => {
  const previous = message('first-plan', { toolName: 'todowrite', content: JSON.stringify([{ content: 'Old step', status: 'pending' }]) });
  const messages = [prompt, previous, planUpdate];
  const working = summarizeBuildProgress(messages, true);
  expect(projectActivityBubbles(messages, 'never', true, new Set()).messages).toEqual([prompt]);
  const view = render(<BuildOperatorProgress {...working} working />);
  const trigger = screen.getByRole('button', { name: 'Project steps, 1 of 2 done · Check the installer' });
  expect(screen.queryByText('Read the release script')).not.toBeInTheDocument();
  fireEvent.click(trigger);
  expect(screen.getByText('Read the release script')).toBeVisible();
  expect(screen.getByText('in progress')).toBeVisible();
  expect(screen.queryByText('Old step')).not.toBeInTheDocument();
  fireEvent.click(trigger);

  const finishedPlan = message('final-plan', {
    toolName: 'todoread',
    content: JSON.stringify(steps.map(step => ({ ...step, status: 'completed' }))),
  });
  view.rerender(<BuildOperatorProgress {...summarizeBuildProgress([...messages, finishedPlan], false)} working={false} />);
  expect(screen.getByRole('button', { name: 'Project steps, 2 of 2 done' })).toBeVisible();
  expect(screen.getByText('2 of 2 steps complete')).toBeVisible();
  expect(screen.queryByText('Read the release script')).not.toBeInTheDocument();
});

it('only shows a passed summary after all checks have succeeded', () => {
  const first = { key: 'test', label: 'Unit tests', status: 'passed' as const };
  const second = { key: 'lint', label: 'Lint', status: 'running' as const };
  const view = render(<BuildOperatorProgress plan={[]} checks={[first, second]} working />);
  expect(screen.getByText('1 running · 1 passed')).toBeVisible();
  view.rerender(<BuildOperatorProgress plan={[]} checks={[first, { ...second, status: 'passed' }]} working={false} />);
  fireEvent.click(screen.getByText('2 checks passed'));
  expect(screen.getByRole('dialog', { name: 'Build verification' })).toBeVisible();
  expect(screen.getByText('Unit tests ·', { exact: false })).toBeVisible();
});

it('clears the checklist for a fresh prompt or an accepted empty update, and ignores failed writes', () => {
  const failed = message('failed-plan', {
    toolName: 'todowrite', toolInput: { todos: [] }, toolExecution: { status: 'error' },
  });
  expect(summarizeBuildProgress([prompt, planUpdate, failed], true).plan).toHaveLength(2);
  const cleared = { ...failed, toolExecution: { status: 'completed' as const } };
  expect(summarizeBuildProgress([prompt, planUpdate, cleared], true).plan).toEqual([]);
  expect(summarizeBuildProgress([prompt, planUpdate, { ...prompt, id: 'later', timestamp: '2026-12-08T12:01:00Z' }], true).plan).toEqual([]);
});

it('uses verified results, keeps distinct checks, and ignores a repeat held before execution', () => {
  const test = { toolName: 'bash', toolInput: { command: 'pnpm test' } };
  const lint = { toolName: 'bash', toolInput: { command: 'pnpm lint' } };
  const ui = { toolName: 'build-runtime-tools_run_ui_interaction_test', toolInput: { actions: [{ type: 'expect_text', text: 'Ready' }] } };
  const checks = summarizeBuildProgress([
    prompt,
    message('fail', { ...test, content: 'A test failed', toolExecution: { status: 'error', exitCode: 1 } }),
    message('success', { ...test, content: 'All tests passed', toolExecution: { status: 'completed', exitCode: 0 } }),
    message('repeat-start', { ...test, toolExecution: { status: 'started', callId: 'repeat' } }),
    message('repeat-held', { ...test, content: 'Build skipped this repeated call. Reuse that result.', toolExecution: { status: 'error', callId: 'repeat' } }),
    message('late-repeat-start', { ...test, toolExecution: { status: 'started', callId: 'repeat' } }),
    message('lint', { ...lint, toolExecution: { status: 'completed' } }),
    message('ui', { ...ui, content: 'The Ready status was missing', toolExecution: { status: 'error' } }),
    message('ordinary', { toolName: 'bash', toolInput: { command: 'echo test' }, toolExecution: { status: 'completed', exitCode: 0 } }),
  ], false).checks;
  expect(checks.map(check => [check.label, check.status])).toEqual([
    ['pnpm test', 'passed'], ['pnpm lint', 'incomplete'], ['UI interaction test', 'failed'],
  ]);
  render(<BuildOperatorProgress plan={[]} checks={checks} outputs={[
    { path: 'installer.exe', passed: false, detail: 'Output is missing' },
  ]} working={false} />);
  expect(screen.queryByText('The Ready status was missing')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Verification, 1 failed · 1 incomplete · 1 passed · 0/1 outputs verified' }));
  expect(screen.getByRole('dialog', { name: 'Build verification' })).toBeVisible();
  expect(screen.getByText(/installer.exe.*Output is missing/)).toBeVisible();
  fireEvent.click(screen.getByText('UI interaction test ·', { exact: false }));
  expect(screen.getByText('The Ready status was missing')).toBeVisible();
});

it('shows running checks and marks skipped or interrupted verification incomplete', () => {
  const runtime = message('skipped', {
    toolName: 'build-runtime-tools_run_quality_checks',
    content: JSON.stringify({ status: 'skipped', checks: [{ kind: 'test', status: 'skipped' }] }),
    toolExecution: { status: 'error' },
  });
  const lint = message('lint', {
    toolName: 'bash', toolInput: { command: 'pnpm lint' }, toolExecution: { status: 'started' },
  });
  expect(summarizeBuildProgress([prompt, runtime, lint], true).checks.map(check => check.status)).toEqual(['incomplete', 'running']);
  expect(summarizeBuildProgress([prompt, runtime, lint], false).checks.map(check => check.status)).toEqual(['incomplete', 'incomplete']);
});

const isFiles = (item: TaskMessage) => item.id === 'files';
const files = message('files', { type: 'system' });
const answer = message('answer', { type: 'assistant', content: 'Finished.' });
const check = message('test', {
  toolName: 'bash', toolInput: { command: 'pnpm test' },
  content: 'Passed', toolExecution: { status: 'completed', exitCode: 0 },
});

it.each(['always', 'while-working', 'never'] as const)(
  'moves one live summary to the edited files after completion with activity set to %s',
  mode => {
    const messages = [prompt, planUpdate, check, answer, files];
    for (const expanded of [new Set<string>(), new Set([prompt.id])]) {
      const rows = (working: boolean) => {
        const view = projectActivityBubbles(messages, mode, working, expanded, isFiles);
        return buildProgressRows(messages, view.messages, view.hiddenMessages, working, isFiles);
      };
      expect(rows(true).size).toBe(0);
      expect([...rows(false)]).toEqual([['files', { start: 0, end: 5, latest: true }]]);
    }
  },
);

it('keeps earlier steps and checks beside their own task across a same-time follow-up', () => {
  const followup = message('next', { type: 'user', content: 'Now check lint' });
  const lint = message('lint', {
    toolName: 'bash', toolInput: { command: 'pnpm lint' }, toolExecution: { status: 'error' },
  });
  const messages = [prompt, planUpdate, check, answer, files, followup, lint];
  const view = projectActivityBubbles(messages, 'never', false, new Set(), isFiles);
  const rows = buildProgressRows(messages, view.messages, view.hiddenMessages, false, isFiles);
  expect(rows.get('next')).toEqual({ start: 5, end: 7, latest: true });
  const current = summarizeBuildProgress(messages, false);
  expect(current.plan).toEqual([]);
  expect(current.checks.map(item => item.label)).toEqual(['pnpm lint']);
  expect(buildProgressRows(messages, view.messages, view.hiddenMessages, true, isFiles).size).toBe(1);
  render(<BuildPastProgress messages={messages} row={rows.get('files')!} />);
  expect(screen.getByRole('button', { name: /Project steps, 1 of 2/ })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Verification, 1 passed' })).toBeVisible();
  expect(screen.queryByText(/failed/)).toBeNull();
});

it('falls back to the last visible answer or the prompt without adding transcript rows', () => {
  const reasoning = message('private', { type: 'assistant', content: '<think>Working</think>' });
  const messages = [prompt, check, answer, reasoning];
  const rows = buildProgressRows(messages, [prompt, answer, reasoning], new Map([['private', 'private']]), false, isFiles);
  expect([...rows.keys()]).toEqual(['answer']);
  expect([...buildProgressRows(messages, [prompt], new Map(), false, isFiles).keys()]).toEqual(['prompt']);
  expect(buildProgressRows([], [], new Map(), false, isFiles).size).toBe(0);
});

it('leaves no empty progress strip on idle tasks or plain conversations', () => {
  const { container } = render(<BuildOperatorProgress plan={[]} checks={[]} working={false} />);
  expect(container).toBeEmptyDOMElement();
});

it('retains a restored check sorted ahead of its prompt by ID at the same timestamp', () => {
  const messages = [check, planUpdate, prompt, answer];
  const rows = buildProgressRows(messages, [prompt, answer], new Map(), false, isFiles);
  expect([...rows.keys()]).toEqual(['answer']);
  expect(rows.get('answer')?.start).toBe(0);
  expect(summarizeBuildProgress(messages, false).checks[0].status).toBe('passed');
  expect(summarizeBuildProgress(messages, false).plan).toHaveLength(2);
});

it('keeps a saved manual check with the matching prompt and revision only', () => {
  const followup = message('later', { type: 'user', timestamp: '2026-12-08T12:05:00Z' });
  const messages = [prompt, answer, files, followup];
  const sessionCheck: BuildQualityCheckRun = {
    id: 'check-1', agentId: 'atlas', workspaceRelativePath: '.', workspaceRoot: 'studio',
    trigger: 'manual', status: 'success', startedAt: '2026-12-08T12:02:00Z', diffSignature: 'rev1',
    checks: [{ kind: 'test', label: 'Unit tests', status: 'success', summary: 'OK' }],
  };
  const props = { messages, row: { start: 0, end: 3, latest: false }, sessionCheck };
  const view = render(<BuildPastProgress {...props} diffSignature="rev1" />);
  expect(screen.getByText('1 check passed')).toBeVisible();
  expect(manualCheckForTurn(sessionCheck, summarizeBuildProgress(messages, false), 'rev1')).toBeUndefined();
  view.rerender(<BuildPastProgress {...props} diffSignature="rev2" />);
  expect(view.container).toBeEmptyDOMElement();
  view.rerender(<BuildPastProgress {...props} diffSignature="rev1"
    sessionCheck={{ ...sessionCheck, startedAt: followup.timestamp }} />);
  expect(view.container).toBeEmptyDOMElement();
});
