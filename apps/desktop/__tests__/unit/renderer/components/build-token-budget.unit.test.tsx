// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildBudgetDefaults } from '@/components/build/BuildBudgetEditor';
import { budgetDefaults, saveBudgetDefault } from '@/lib/build-budget-preferences';
import { BuildBudgetContext, BuildTokenBudgetControl } from '@/components/build/BuildTokenBudgetControl';
import { getAccomplish } from '@/lib/accomplish';

vi.mock('@/lib/accomplish', () => ({ getAccomplish: vi.fn() }));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('allows setting the first request limit before a task exists', () => {
  const save = vi.fn();
  render(<BuildTokenBudgetControl running={false} draftLimit={500_000} onDraftLimitChange={save} />);
  fireEvent.click(screen.getByRole('button', { name: 'Build task token allowance' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Task limit' }), { target: { value: '5200' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save limit' }));
  expect(save).toHaveBeenCalledWith(5200);
});

it('shows reported totals and adjusts the selected session after a budget pause', async () => {
  let status = { used: 43, cachedInput: 30, reserved: 80, limit: 133, remaining: 10 };
  const getBuildTokenBudget = vi.fn(async () => status);
  const setBuildTokenBudget = vi.fn(async (_scope: string, limit: number) => {
    status = { ...status, limit, remaining: limit - status.reserved - status.used };
    return status;
  });
  vi.mocked(getAccomplish).mockReturnValue({ getBuildTokenBudget, setBuildTokenBudget } as unknown as ReturnType<typeof getAccomplish>);
  const resume = vi.fn();
  render(<BuildTokenBudgetControl scopeId="restored-build" running={false} draftLimit={500_000} onDraftLimitChange={vi.fn()} onResume={resume} />);
  const trigger = screen.getByRole('button', { name: 'Build task token allowance' });
  await waitFor(() => expect(trigger).toHaveTextContent('10 left'));
  fireEvent.click(trigger);
  expect(screen.getByText('43')).toBeVisible();
  expect(screen.getByText('30 cached')).toBeVisible();
  expect(screen.getByText('80')).toBeVisible();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Task limit' }), { target: { value: '500' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save and resume' }));
  await waitFor(() => expect(trigger).toHaveTextContent('377 left'));
  expect(setBuildTokenBudget).toHaveBeenCalledWith('restored-build', 500);
  expect(resume).toHaveBeenCalledOnce();
});

it.each([
  [1000, 'normal'], [150, 'normal'], [149, 'low'],
  [50, 'low'], [49, 'critical'], [0, 'critical'],
] as const)('shows %i of 1000 available tokens as %s', async (remaining, tone) => {
  const getBuildTokenBudget = vi.fn(async () => ({ limit: 1000, used: 0, reserved: 1000 - remaining, remaining }));
  vi.mocked(getAccomplish).mockReturnValue({ getBuildTokenBudget } as unknown as ReturnType<typeof getAccomplish>);
  render(<BuildTokenBudgetControl scopeId="build" running={false} draftLimit={500_000} onDraftLimitChange={vi.fn()} />);
  const trigger = screen.getByRole('button', { name: 'Build task token allowance' });
  expect(trigger).not.toHaveAttribute('data-allowance-tone');
  await waitFor(() => expect(trigger).toHaveAttribute('data-allowance-tone', tone));
});

it('validates, saves, and resets color preferences across Build tasks independently of token limits', async () => {
  const getBuildTokenBudget = vi.fn(async () => ({ limit: 1000, used: 800, reserved: 0, remaining: 200 }));
  const setBuildTokenBudget = vi.fn();
  vi.mocked(getAccomplish).mockReturnValue({ getBuildTokenBudget, setBuildTokenBudget } as unknown as ReturnType<typeof getAccomplish>);
  const props = { running: false, draftLimit: 500_000, onDraftLimitChange: vi.fn() };
  const first = render(<BuildTokenBudgetControl scopeId="build-a" {...props} />);
  const trigger = screen.getByRole('button', { name: 'Build task token allowance' });
  await waitFor(() => expect(trigger).toHaveAttribute('data-allowance-tone', 'normal'));
  fireEvent.click(trigger);
  expect(screen.getByText('20% left')).toBeVisible();
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Red below (%)' }), { target: { value: '25' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save colors' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Red must start below orange');
  expect(trigger).toHaveAttribute('data-allowance-tone', 'normal');
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Orange below (%)' }), { target: { value: '40' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save colors' }));
  expect(trigger).toHaveAttribute('data-allowance-tone', 'critical');
  expect(trigger).toHaveAccessibleDescription('20% available, critically low.');
  expect(setBuildTokenBudget).not.toHaveBeenCalled();
  first.unmount();

  render(<BuildTokenBudgetControl scopeId="build-b" {...props} />);
  const nextTrigger = screen.getByRole('button', { name: 'Build task token allowance' });
  await waitFor(() => expect(nextTrigger).toHaveAttribute('data-allowance-tone', 'critical'));
  fireEvent.click(nextTrigger);
  expect(screen.getByRole('spinbutton', { name: 'Orange below (%)' })).toHaveValue(40);
  expect(screen.getByRole('spinbutton', { name: 'Red below (%)' })).toHaveValue(25);
  fireEvent.click(screen.getByRole('button', { name: 'Reset defaults' }));
  expect(nextTrigger).toHaveAttribute('data-allowance-tone', 'normal');
  expect(screen.getByRole('spinbutton', { name: 'Orange below (%)' })).toHaveValue(15);
  expect(screen.getByRole('spinbutton', { name: 'Red below (%)' })).toHaveValue(5);
});

it('uses workspace, agent and global defaults in order and fails closed on malformed settings', () => {
  saveBudgetDefault('all', { mode: 'unlimited', limit: 500000 });
  saveBudgetDefault('agent', { mode: 'warn', limit: 1200 }, 'atlas');
  saveBudgetDefault('workspace', { mode: 'fixed', limit: 450 }, 'atlas', 'C:/Projects/A/');
  expect(budgetDefaults('atlas', 'c:/projects/a').limit).toBe(450);
  expect(budgetDefaults('atlas', 'c:/projects/b').mode).toBe('warn');
  expect(budgetDefaults('other').mode).toBe('unlimited');
  expect(() => saveBudgetDefault('all', { mode: 'auto', limit: 100, maximum: 20 })).toThrow();
  saveBudgetDefault('all', null);
  expect(budgetDefaults('other')).toEqual({ mode: 'fixed', limit: 500000 });
});

it.each([true, false])('saves and dispatches once from the inline notice, first request %s', async first => {
  const snapshot = { used: 450000, reserved: 12000, limit: 500000, remaining: 38000 };
  const setBuildTokenBudget = vi.fn(async (_id: string, limit: number) => ({ ...snapshot, limit }));
  vi.mocked(getAccomplish).mockReturnValue({ getBuildTokenBudget: async () => snapshot, setBuildTokenBudget } as unknown as ReturnType<typeof getAccomplish>);
  const resume = vi.fn();
  render(<BuildBudgetContext.Provider value={{ host: document.body, first,
    pause: 'Build paused. The next request needs up to 285,000 tokens, with 38,000 available.' }}>
    <BuildTokenBudgetControl scopeId="job" running={false} draftLimit={500000} onDraftLimitChange={vi.fn()} onResume={resume} />
  </BuildBudgetContext.Provider>);
  const action = await screen.findByRole('button', { name: first ? /Set .*Start/ : /Set .*Continue/ });
  expect(screen.getByText('+100K')).toBeDisabled();
  fireEvent.click(action);
  fireEvent.click(action);
  await waitFor(() => expect(resume).toHaveBeenCalledOnce());
  expect(setBuildTokenBudget).toHaveBeenCalledOnce();
  expect(setBuildTokenBudget.mock.calls[0][1]).toBeGreaterThanOrEqual(747000);
});

it('warns without stopping and never resumes a task when raising its limit while running', async () => {
  const status = { used: 900, limit: 1000, reserved: 0, remaining: 100 };
  const setBuildTokenBudget = vi.fn(async () => ({ ...status, limit: 101000, remaining: 100100 }));
  vi.mocked(getAccomplish).mockReturnValue({ getBuildTokenBudget: async () => status, setBuildTokenBudget } as unknown as ReturnType<typeof getAccomplish>);
  const resume = vi.fn();
  render(<BuildBudgetContext.Provider value={{ host: document.body }}>
    <BuildTokenBudgetControl scopeId="test" running draftLimit={500000} onDraftLimitChange={vi.fn()} onResume={resume} />
  </BuildBudgetContext.Provider>);
  fireEvent.click(await screen.findByText('+100K'));
  await waitFor(() => expect(screen.queryByText('+100K')).not.toBeInTheDocument());
  expect(setBuildTokenBudget).toHaveBeenCalledWith('test',101000);
  expect(resume).not.toHaveBeenCalled();
});

it('saves and clears an automatic ceiling for one agent in Settings', async () => {
  render(<BuildBudgetDefaults agent="atlas" name="Atlas" />);
  fireEvent.change(screen.getByLabelText(/Apply to/), { target: { value: 'agent' } });
  fireEvent.change(screen.getByLabelText('Limit mode'), { target: { value: 'auto' } });
  fireEvent.change(screen.getByLabelText('Maximum'), { target: { value: '900000' } });
  fireEvent.click(screen.getByText('Save default'));
  expect(await screen.findByText('Default saved.')).toBeVisible();
  expect(budgetDefaults('atlas')).toMatchObject({ mode: 'auto', increment: 250000, maximum: 900000 });
  expect(budgetDefaults('other').mode).toBe('fixed');
  fireEvent.click(screen.getByText('Clear this default'));
  expect(budgetDefaults('atlas').mode).toBe('fixed');
});
