// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TaskMessage } from '@accomplish/shared';
import { ActivityPicker, BuildGreeting, BuildStage, BuildSummary } from '@/desk-web/WebOperator';
import { Conversation } from '@/desk-web/Conversation';
import type { Chat, Pending } from '@/desk-web/web-state';
import { TokenButton } from '@/desk-web/Controls';

vi.mock('@/lib/accomplish', () => import('@/desk-web/answer-adapter'));
vi.mock('@/components/chat/rich/RichMarkdown', () => ({
  RichMarkdown: ({ children }: { children: string }) => <div>{children}</div>,
}));

const timestamp = '2026-04-04T12:00:00Z';
const prompt: TaskMessage = { id: 'user', type: 'user', content: 'Inspect this project', timestamp };
const answer: TaskMessage = {
  id: 'answer',
  type: 'assistant',
  content: 'I finished checking the page.',
  timestamp,
};
const task: Chat = {
  id: 'task',
  prompt: prompt.content,
  status: 'completed',
  createdAt: timestamp,
  buildMode: true,
  messages: [prompt, answer],
};
const pending: Pending = { running: false, revision: 'one', budget: null, subagents: [], requests: [] };
function tool(id: string, name: string, attributes: Partial<TaskMessage> = {}): TaskMessage {
  return {
    id,
    type: 'tool',
    toolName: name,
    timestamp,
    content: 'tool content',
    toolExecution: { status: 'completed', callId: id },
    ...attributes,
  };
}

function report(messages: TaskMessage[]) {
  return {
    task: { ...task, messages },
    running: false,
    canWrite: true,
    offset: 0,
    showChecks: vi.fn(),
    showFile: vi.fn(),
    reviewFiles: vi.fn(),
    activityPanel: vi.fn(),
    suggest: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('stages editable prompts without submitting, and keeps read-only project navigation', () => {
  const props = { name: 'Sales portal', writable: true, insert: vi.fn(), projects: vi.fn(), history: vi.fn() };
  const { rerender } = render(<BuildGreeting {...props} />);
  expect(screen.getByRole('heading', { name: 'Sales portal' })).toBeVisible();
  expect(props.insert).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Check mobile layout' }));
  expect(props.insert).toHaveBeenCalledWith(expect.stringMatching(/phone widths/));
  rerender(<BuildGreeting {...props} disabled />);
  expect(screen.getByRole('button', { name: 'Check mobile layout' })).toBeDisabled();
  rerender(<BuildGreeting {...props} writable={false} />);
  expect(screen.queryByText('Check mobile layout')).toBeNull();
  expect(screen.getByText(/follow work on this project/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'History' }));
  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(props.projects).toHaveBeenCalledOnce();
  expect(props.history).toHaveBeenCalledOnce();
});

it('changes activity settings only through the per-agent preference callback', () => {
  const change = vi.fn();
  render(<ActivityPicker value="working" change={change} />);
  const select = screen.getByRole('combobox', { name: 'Build activity bubbles' });
  expect(select).toHaveValue('working');
  fireEvent.change(select, { target: { value: 'never' } });
  expect(change).toHaveBeenCalledWith('never');
});

it.each([
  ['project_list', 'Researching'],
  ['project_check', 'Checking'],
  ['edit', 'Creating'],
  ['todowrite', 'Planning'],
])('tracks %s while running and respects a paused allowance or final outcome', (name, stage) => {
  const active = { ...task, status: 'running' as const, messages: [prompt, tool('call', name)] };
  const { rerender } = render(<BuildStage running task={active} />);
  expect(screen.getByRole('status')).toHaveTextContent(stage);
  expect(screen.getByRole('status')).toHaveClass('active');
  rerender(
    <BuildStage
      running
      task={active}
      pending={{ ...pending, budget: { limit: 100, used: 95, reserved: 0, remaining: 5, paused: true } }}
    />
  );
  expect(screen.getByRole('status')).toHaveTextContent('Paused');
  expect(screen.getByRole('status')).not.toHaveClass('active');
  rerender(<BuildStage running={false} task={{ ...task, status: 'failed' }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Failed');
  rerender(<BuildStage running={false} task={task} />);
  expect(screen.getByRole('status')).toHaveTextContent('Ready');
});

it('keeps current receipts, supports review, and never opens PC paths from old edit tools', () => {
  const props = report([
    tool('old', 'edit', { toolInput: { path: 'previous.ts' } }),
    prompt,
    tool('one', 'edit', { toolInput: { path: 'src/Home.tsx' } }),
    tool('two', 'edit', { toolInput: { path: 'src/Home.tsx' } }),
    tool('three', 'write', { toolInput: { path: 'C:\\Workspace\\App.tsx' } }),
    tool('four', 'write', { toolInput: { path: '../private.txt' } }),
    tool('failed', 'write', { toolInput: { path: 'untouched.ts' }, toolExecution: { status: 'error' } }),
    answer,
  ]);
  render(<BuildSummary {...props} />);
  expect(screen.getByText('3 files edited')).toBeVisible();
  expect(screen.queryByText('previous.ts')).toBeNull();
  expect(screen.queryByText('untouched.ts')).toBeNull();
  expect(screen.queryByRole('button', { name: /App.tsx|private.txt/ })).toBeNull();
  expect(screen.queryByText(/Workspace/)).toBeNull();
  expect(props.showFile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('src/Home.tsx'));
  expect(props.showFile).toHaveBeenCalledWith('src/Home.tsx');
  fireEvent.click(screen.getByText('Review changes'));
  expect(props.reviewFiles).toHaveBeenCalledOnce();
  expect(screen.queryByText(/Background work/)).toBeNull();
  fireEvent.click(screen.getByText('Check mobile layout'));
  expect(props.suggest).toHaveBeenCalledOnce();
});

it('shows line totals only for the matching file from a full Git review', () => {
  const props = report([prompt, tool('edit', 'edit', { toolInput: { path: 'src/ui.ts' } })]);
  const { rerender } = render(<BuildSummary {...props} gitFiles={[{ path: 'src/ui.ts' }]} />);
  expect(screen.queryByLabelText('Whole file at last Git review')).toBeNull();
  rerender(<BuildSummary {...props} gitFiles={[{ path: 'src/ui.ts', added: 9, removed: 0 }]} />);
  expect(screen.getByLabelText('Whole file at last Git review')).toHaveTextContent('+9 −0');
  rerender(<BuildSummary {...props} gitFiles={[{ path: 'other/ui.ts', added: 9, removed: 0 }]} />);
  expect(screen.queryByLabelText('Whole file at last Git review')).toBeNull();
});

it('distinguishes partial static scans from build verification and avoids stale results', () => {
  const props = report([
    prompt,
    tool('scan', 'project_check', { content: '', toolExecution: { status: 'started', callId: 'scan' } }),
    tool('out', 'tool_result', {
      content: JSON.stringify({ checked: 7, issues: [{ path: 'app.ts' }], skipped: 1 }),
      toolExecution: { status: 'completed', callId: 'scan' },
    }),
    answer,
  ]);
  const { rerender } = render(<BuildSummary {...props} />);
  expect(screen.queryByText(/checks passed/)).toBeNull();
  fireEvent.click(screen.getByText('Partial scan · 7 files · 1 issue'));
  expect(props.showChecks).toHaveBeenCalledOnce();
  rerender(
    <BuildSummary
      {...props}
      task={{ ...task, messages: [...props.task.messages, { ...prompt, id: 'prompt2' }] }}
      running
    />
  );
  expect(screen.queryByText(/Partial scan/)).toBeNull();
  expect(screen.queryByText('Suggested next steps')).toBeNull();
});

it('shows actual step progress, failed deliverables and subagent details even with no visible tool bubbles', () => {
  const props = report([
    prompt,
    tool('plan', 'todowrite', {
      content: JSON.stringify([
        { content: 'Inspect the page', status: 'completed' },
        { content: 'Fix layout', status: 'in_progress' },
      ]),
    }),
    answer,
  ]);
  render(
    <BuildSummary
      {...props}
      pending={{ ...pending, subagents: [{ childAgentId: 'reviewer', runId: 'child', status: 'completed' }] }}
      task={{
        ...props.task,
        result: {
          status: 'success',
          buildDeliverableChecks: [{ path: 'report.txt', passed: false, detail: 'Missing' }],
        },
      }}
    />
  );
  expect(screen.getByText('1 of 2 steps complete')).toBeVisible();
  expect(screen.getByRole('progressbar')).toHaveValue(1);
  fireEvent.click(screen.getByText('1 of 2 steps complete'));
  expect(screen.getByText('Fix layout')).toBeVisible();
  expect(screen.getByText('0/1 outputs verified')).toBeVisible();
  fireEvent.click(screen.getByText(/Background work/));
  expect(props.activityPanel).toHaveBeenCalledOnce();
});

it('leaves completed verification to the rich report when an answer is present', () => {
  const props = report([prompt, answer]);
  const result = {
    status: 'success' as const,
    buildDeliverableChecks: [{ path: 'report.txt', passed: true, detail: 'Complete' }],
  };
  const { rerender } = render(<BuildSummary {...props} task={{ ...props.task, result }} richAnswers />);
  expect(screen.queryByText('1/1 outputs verified')).toBeNull();
  rerender(<BuildSummary {...props} task={{ ...props.task, result, messages: [prompt] }} richAnswers />);
  expect(screen.getByText('1/1 outputs verified')).toBeVisible();
});

it('keeps edit counts when activity is hidden, including switching to Never after a manual reveal', () => {
  const edit = tool('write', 'edit', { toolInput: { path: 'header.css' } });
  const props = {
    ...report([prompt, edit, answer]),
    activity: 'working',
    agent: 'Test agent',
    call: vi.fn(),
    catalog: {
      boards: [],
      agents: [],
      projects: [],
      models: [],
      prompts: [],
      schedules: [],
      connectors: [],
      diskFree: 0,
      uptime: 0,
    },
    canBuild: false,
    canUpload: false,
    canSave: true,
    canSkill: false,
    lowData: false,
    display: 'text' as const,
    board: '',
    draft: vi.fn(),
    handoff: vi.fn(),
    useTool: vi.fn(),
    upload: vi.fn(),
    note: vi.fn(),
    fail: vi.fn(),
    earlier: vi.fn(),
    loading: false,
    refresh: vi.fn(),
  };
  const { rerender } = render(<Conversation {...props} />);
  fireEvent.click(screen.getByText(/Show 1 activity/));
  expect(screen.getByText('Hide activity messages')).toBeVisible();
  rerender(<Conversation {...props} activity="never" />);
  expect(screen.queryByText('Hide activity messages')).toBeNull();
  expect(screen.queryByText('tool content')).toBeNull();
  expect(screen.getByText('1 file edited')).toBeVisible();
  expect(screen.getByText(prompt.content)).toBeVisible();
  expect(screen.getByText(answer.content)).toBeVisible();
  const response = within(screen.getByText(answer.content).closest('article')!);
  fireEvent.click(response.getByRole('button', { name: 'Explain more' }));
  expect(props.draft).toHaveBeenCalledOnce();
  expect(props.call).not.toHaveBeenCalled();
  rerender(
    <Conversation
      {...props}
      task={{ ...props.task, messages: [...props.task.messages, { ...prompt, id: 'again' }] }}
      activity="never"
    />
  );
  const receipt = screen.getByLabelText('Previous file edits');
  fireEvent.click(within(receipt).getByText('1 file edited'));
  fireEvent.click(within(receipt).getByText('header.css'));
  expect(props.showFile).toHaveBeenCalledWith('header.css');
  expect(within(receipt).queryByText('Review changes')).toBeNull();
  rerender(<Conversation {...props} task={{ ...props.task, buildMode: false }} />);
  expect(screen.queryByLabelText('Current build progress')).toBeNull();
  expect(screen.getByText('Explain more')).toBeVisible();
});

it('gives an exact remaining count alongside compact warnings', () => {
  render(
    <TokenButton
      thresholds={[15, 5]}
      budget={{ used: 999, remaining: 1, reserved: 0, limit: 1000 }}
      open={vi.fn()}
    />
  );
  const button = screen.getByRole('button', { name: 'Build task token allowance' });
  expect(button).toHaveClass('low');
  expect(button.getAttribute('aria-description')).toContain('1 token');
});
