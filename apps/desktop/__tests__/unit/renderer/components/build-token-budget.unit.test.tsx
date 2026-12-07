// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildTokenBudgetControl } from '@/components/build/BuildTokenBudgetControl';
import { getAccomplish } from '@/lib/accomplish';

vi.mock('@/lib/accomplish', () => ({ getAccomplish: vi.fn() }));
afterEach(cleanup);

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
