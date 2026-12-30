// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationRun } from '@accomplish/shared';
import { AutomationsPanel } from '@/components/layout/AutomationsPanel';
import { SettingsSectionActive } from '@/components/layout/settings-section-activity';

const listRuns = vi.hoisted(() => vi.fn<() => Promise<AutomationRun[]>>());
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => ({ listAutomationRuns: listRuns }) }));

type Props = ComponentProps<typeof AutomationsPanel>;
const startedAt = new Date(2026, 2, 29, 0, 1).toISOString();
const scheduled: AutomationRun = {
  id: 'morning',
  trigger: 'cron',
  name: 'Morning planning',
  agentId: 'ada',
  startedAt,
  finishedAt: new Date(2026, 2, 29, 1, 21).toISOString(),
  status: 'success',
  totalTokens: 0,
};
const runs: AutomationRun[] = [
  scheduled,
  {
    ...scheduled,
    id: 'retry',
    name: 'Manual retry',
    trigger: 'manual',
    status: 'error',
    error: 'Deadline exceeded',
    startedAt: new Date(2026, 2, 28, 23, 58).toISOString(),
    totalTokens: undefined,
  },
  {
    ...scheduled,
    id: 'hook',
    name: 'Webhook request',
    trigger: 'webhook',
    startedAt: new Date(2026, 2, 29, 23, 59).toISOString(),
    finishedAt: undefined,
    status: 'running',
    totalTokens: 98,
    estimatedTokens: true,
  },
  {
    ...scheduled,
    id: 'other-hook',
    name: 'Second request',
    trigger: 'webhook',
    agentId: 'pat',
    status: 'interrupted',
    startedAt: new Date(2026, 2, 30, 0, 1).toISOString(),
    totalTokens: 1000,
  },
];

function panel(extra: Partial<Props> = {}) {
  const props: Props = {
    schedules: [{
      id: 'planned', name: 'Saved schedule', prompt: 'List my meetings', agentId: 'ada', cron: '0 9 * * 1-5',
      enabled: true, createdAt: startedAt, updatedAt: startedAt, runs: [],
    }],
    agent: 'Ada',
    activeAgentId: 'ada',
    agents: [{id: 'ada', name: 'Ada'}, {id: 'pat', name: 'Pat'}],
    expanded: false,
    editing: null,
    webhooks: <p>Webhook endpoints</p>,
    description: <input placeholder="Schedule description" />,
    preview: null,
    advanced: <p>Advanced settings</p>,
    error: null,
    loading: false,
    onDelete: vi.fn(),
    onRun: vi.fn(),
    onToggle: vi.fn(),
    onExpand: vi.fn(),
    onEdit: vi.fn(),
    onRefresh: vi.fn(),
    onTemplate: vi.fn(() => true),
    ...extra,
  };
  const view = (active: boolean, updates: Partial<Props> = {}) => (
    <SettingsSectionActive.Provider value={active}>
      <AutomationsPanel {...props} {...updates} />
    </SettingsSectionActive.Provider>
  );
  const {rerender, unmount} = render(view(true));
  return {
    props, unmount, change: (updates: Partial<Props>) => rerender(view(true, updates)),
    setActive: (active: boolean) => rerender(view(active)),
  };
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('combobox', {name}), {target: {value}});
const setDate = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), {target: {value}});

beforeEach(() => {
  listRuns.mockReset().mockResolvedValue(runs);
  vi.stubGlobal('requestAnimationFrame', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('pauses schedule and history refreshes in other categories and keeps the selected filters', async () => {
  vi.useFakeTimers();
  const { props, setActive } = panel();
  setActive(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(props.onRefresh).not.toHaveBeenCalled();
  setActive(true);
  await act(async () => { click('Run history'); });
  choose('Trigger', 'webhook');
  setActive(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(listRuns).toHaveBeenCalledTimes(1);
  await act(async () => { setActive(true); });
  expect(listRuns).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('combobox', { name: 'Trigger' })).toHaveValue('webhook');
});

it('keeps schedule actions and webhooks, reads history on demand and preserves unfinished schedule input', () => {
  const {props} = panel();
  expect(screen.queryByRole('button', {name: 'Gateway & access'})).toBeNull();
  const draft = screen.getByPlaceholderText('Schedule description');
  fireEvent.change(draft, {target: {value: 'Keep my draft'}});
  click('Webhooks & triggers');
  expect(screen.getByText('Webhook endpoints')).toBeVisible();
  click('Schedules');
  expect(draft).toHaveValue('Keep my draft');
  expect(listRuns).not.toHaveBeenCalled();
  expect(screen.getByRole('switch', {name: 'Enable Saved schedule'})).toBeChecked();
  expect(screen.getByRole('button', {name: 'More actions for Saved schedule'})).toBeEnabled();
  expect(props.onRun).not.toHaveBeenCalled();
});

it('templates open an editable schedule for review without scheduling or running it', () => {
  const {props} = panel();
  click('Templates');
  click('Use template for Daily project review');
  expect(props.onTemplate).toHaveBeenCalledWith({
    name: 'Daily project review', prompt: expect.stringMatching(/Git commits/), cron: '0 17 * * *',
  });
  expect(props.onExpand).toHaveBeenCalledWith(true);
  expect(screen.getByRole('button', {name:'Schedules'})).toHaveAttribute('aria-pressed', 'true');
  expect(props.onRun).not.toHaveBeenCalled();
  expect(props.onToggle).not.toHaveBeenCalled();
  expect(listRuns).not.toHaveBeenCalled();
});

it('honours cancellation when a template would replace a draft and disables templates while saving', () => {
  const {props, change} = panel({onTemplate: vi.fn(() => false)});
  click('Templates');
  click('Use template for Morning briefing');
  expect(props.onExpand).not.toHaveBeenCalled();
  expect(screen.getByRole('button', {name:'Templates'})).toHaveAttribute('aria-pressed', 'true');
  change({templateDisabled: true});
  expect(screen.getByRole('button', {name: 'Use template for Morning briefing'})).toBeDisabled();
});

it('combines scheduled, manual and webhook runs in descending order and scopes history to the selected agent', async () => {
  const {change} = panel();
  click('Run history');
  await screen.findByText('Webhook request');
  const rows = screen.getAllByRole('article');
  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveTextContent('Webhook request');
  expect(rows[0]).toHaveTextContent('≈98 tokens');
  expect(rows[1]).toHaveTextContent('Morning planning');
  expect(rows[1]).toHaveTextContent('Finished');
  expect(rows[1]).toHaveTextContent('0 tokens');
  expect(rows[2]).toHaveTextContent('Manual retry');
  expect(rows[2]).toHaveTextContent('Deadline exceeded');
  expect(screen.getByRole('status')).toHaveTextContent('3 runs · ≈98 tokens · Usage unreported for 1');
  expect(screen.queryByText('Second request')).toBeNull();
  choose('Agent', '');
  expect(screen.getAllByRole('article')).toHaveLength(4);
  choose('Trigger', 'webhook');
  expect(screen.getAllByRole('article')).toHaveLength(2);
  choose('Status', 'interrupted');
  expect(screen.getByRole('article')).toHaveTextContent('Second request');
  choose('Token usage', '1,000–9,999');
  expect(screen.getByRole('article')).toHaveTextContent('Second request');
  choose('Trigger', 'manual');
  expect(screen.getByText('No runs match these filters.')).toBeVisible();
  click('Reset filters');
  expect(screen.getAllByRole('article')).toHaveLength(3);
  expect(listRuns).toHaveBeenCalledTimes(1);
  change({agent:'Pat', activeAgentId:'pat'});
  expect(await screen.findByText('Second request')).toBeVisible();
  expect(screen.getAllByRole('article')).toHaveLength(1);
});

it('treats both ends of a local date range as inclusive and distinguishes unknown from zero token usage', async () => {
  panel();
  click('Run history');
  await screen.findByText('Webhook request');
  choose('Agent', '');
  setDate('From', '2026-03-29');
  setDate('To', '2026-03-29');
  expect(screen.getAllByRole('article')).toHaveLength(2);
  choose('Token usage', 'Zero');
  expect(screen.getByRole('article')).toHaveTextContent('Morning planning');
  choose('Token usage', '1–999');
  expect(screen.getByRole('article')).toHaveTextContent('Webhook request');
  setDate('To', '2026-03-28');
  expect(screen.getByRole('alert')).toHaveTextContent('end date');
  click('Reset filters');
  choose('Token usage', 'Unreported');
  expect(screen.getByRole('article')).toHaveTextContent('Manual retry');
  expect(screen.getByRole('status')).not.toHaveTextContent('0 tokens');
});

it('paginates longer histories while filtering all runs, including those outside the first page', async () => {
  listRuns.mockResolvedValueOnce(Array.from({length: 51}, (_, index) => ({
    ...scheduled, id: String(index), name: 'Report ' + index, totalTokens: index === 50 ? 100000 : 0,
  })));
  panel();
  click('Run history');
  await screen.findByText('Report 0');
  expect(screen.queryByText('Report 50')).toBeNull();
  click('Show more runs (1 remaining)');
  expect(screen.getByText('Report 50')).toBeVisible();
  click('Reset filters');
  choose('Token usage', '100,000+');
  expect(within(screen.getByRole('article')).getByText('Report 50')).toBeVisible();
});

it('keeps the previous history on refresh failure and retries without executing a job', async () => {
  const {props} = panel();
  click('Run history');
  await screen.findByText('Webhook request');
  listRuns.mockRejectedValueOnce(new Error('Sensitive details'));
  click('Refresh run history');
  expect(await screen.findByRole('alert')).toHaveTextContent('Showing previous results');
  expect(screen.queryByText(/Sensitive/)).toBeNull();
  expect(screen.getByText('Webhook request')).toBeVisible();
  listRuns.mockResolvedValueOnce([]);
  click('Refresh run history');
  expect(await screen.findByText('No recorded runs yet.')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(props.onRun).not.toHaveBeenCalled();
});

it('polls running work and stops polling history when leaving the tab', async () => {
  vi.useFakeTimers();
  panel();
  await act(async () => { click('Run history'); });
  expect(listRuns).toHaveBeenCalledTimes(1);
  listRuns.mockResolvedValueOnce([scheduled]);
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(listRuns).toHaveBeenCalledTimes(2);
  click('Templates');
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(listRuns).toHaveBeenCalledTimes(2);
});
