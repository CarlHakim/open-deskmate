// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BudgetForm, BudgetNotice, TokenButton } from '@/desk-web/Controls';
import type { Pending } from '@/desk-web/web-state';

afterEach(cleanup);
const threshold = [15, 5];
const policy = { mode: 'auto' as const, limit: 50000, increment: 10000, maximum: 100000 };
const paused: NonNullable<Pending['budget']> = {
  limit: 50000,
  used: 40000,
  reserved: 10000,
  cachedInput: 20000,
  remaining: 0,
  paused: true,
  nextRequest: 16000,
};
function form() {
  return {
    thresholds: threshold,
    change: vi.fn(),
    allowed: true,
    canIncrease: true,
    canDisable: true,
    busy: false,
    save: vi.fn(),
  };
}
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

it('permits a bounded manual allowance on a new Build without exposing spending grants', () => {
  const props = form();
  render(<BudgetForm {...props} canIncrease={false} canDisable={false} />);
  expect(screen.queryByText('Automatic increase')).toBeNull();
  expect(screen.queryByText('Warn only')).toBeNull();
  expect(screen.queryByText('Unlimited')).toBeNull();
  change('Task limit in tokens', '500001');
  expect(screen.getByText('Save allowance')).toBeDisabled();
  change('Task limit in tokens', '49000');
  fireEvent.click(screen.getByText('Save allowance'));
  expect(props.save).toHaveBeenCalledWith(49000, false);
});

it('validates automatic steps and the maximum against reservations, then resumes once with notification choices', () => {
  const props = form();
  render(<BudgetForm {...props} budget={paused} />);
  expect(screen.getByText(/cached input tokens/)).toBeInTheDocument();
  expect(screen.getByText('Increase and resume')).toBeDisabled();
  change('Limit mode', 'auto');
  change('Increase by', '1.5');
  expect(screen.getByText('Save allowance')).toBeDisabled();
  change('Increase by', '10000');
  change('Maximum in tokens', '65999');
  expect(screen.getByText('Save and resume')).toBeDisabled();
  change('Maximum in tokens', '66000');
  fireEvent.click(screen.getByLabelText('Notify on automatic increases'));
  fireEvent.click(screen.getByLabelText('Early warnings at the indicator thresholds'));
  fireEvent.click(screen.getByText('Save and resume'));
  expect(props.save).toHaveBeenCalledOnce();
  expect(props.save).toHaveBeenCalledWith({ ...policy, maximum: 66000, warnings: false, notify: false }, true);
});

it('offers a clearly priced one-click automatic maximum increase that preserves the mode', () => {
  const props = form();
  render(<BudgetForm {...props} budget={{ ...paused, policy: { ...policy, maximum: 55000 } }} />);
  expect(props.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/Set maximum to .* and resume/));
  expect(props.save).toHaveBeenCalledWith({ ...policy, maximum: 155000, warnings: true, notify: true }, true);
});

it('distinguishes warn-only thresholds from unlimited usage and never dispatches on mode selection', () => {
  const props = form();
  render(<BudgetForm {...props} budget={paused} />);
  change('Limit mode', 'warn');
  expect(screen.getByText(/No task spending cap/)).toBeInTheDocument();
  change('Warning threshold in tokens', '30000');
  expect(props.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Save and resume'));
  expect(props.save).toHaveBeenCalledWith({ mode: 'warn', limit: 30000, warnings: true }, true);
  change('Limit mode', 'unlimited');
  expect(screen.queryByLabelText('Warning threshold in tokens')).toBeNull();
  fireEvent.click(screen.getByText('Save allowance'));
  expect(props.save).toHaveBeenLastCalledWith(null, false);
});

it('shows history, rejects stale saves and validates separate device colour thresholds', () => {
  const props = form();
  const budget = { ...paused, policy, increases: [{ at: '2026-03-01T10:00:00Z', from: 10000, to: 50000 }] };
  const { rerender } = render(<BudgetForm {...props} revision="old" budget={budget} />);
  expect(screen.getByText(/Recent automatic increases/)).toBeInTheDocument();
  change('Orange below %', '12.3');
  expect(screen.getByText('Save warnings')).toBeDisabled();
  change('Orange below %', '4');
  expect(screen.getByText('Save warnings')).toBeDisabled();
  change('Orange below %', '12');
  fireEvent.click(screen.getByText('Save warnings'));
  expect(props.change).toHaveBeenCalledWith([12, 5]);
  rerender(<BudgetForm {...props} revision="changed" budget={budget} />);
  expect(screen.getByRole('alert')).toHaveTextContent(/task changed/);
  expect(screen.queryByText('Save and resume')).toBeNull();
  expect(props.save).not.toHaveBeenCalled();
});

it.each([
  [15000, 'ok'],
  [14999, 'warn'],
  [5000, 'warn'],
  [4999, 'low'],
] as const)('compares exact remaining amounts before rounding at %s', (remaining, expected) => {
  const budget = { limit: 100000, used: 100000 - remaining, reserved: 0, remaining };
  render(<TokenButton budget={budget} thresholds={threshold} open={vi.fn()} />);
  expect(screen.getByRole('button')).toHaveClass(expected);
});

it('notifies on increases and over-threshold warnings while respecting early warning opt-outs', () => {
  const props = { thresholds: threshold, open: vi.fn(), running: true };
  const budget = { ...paused, paused: false, policy: { ...policy, warnings: false } };
  const { rerender } = render(<BudgetNotice {...props} budget={budget} />);
  expect(screen.queryByRole('status')).toBeNull();
  const raised = { ...budget, increases: [{ at: 'now', from: 10000, to: 50000 }] };
  rerender(<BudgetNotice {...props} budget={{ ...raised, policy: { ...budget.policy, notify: false } }} />);
  expect(screen.queryByRole('status')).toBeNull();
  rerender(
    <BudgetNotice {...props} budget={{ ...raised, increases: [{ at: 'later', from: 10000, to: 50000 }] }} />
  );
  expect(screen.getByRole('status')).toHaveTextContent(/increased automatically/);
  rerender(
    <BudgetNotice {...props} budget={{ ...budget, policy: { mode: 'warn', limit: 50000, warnings: false } }} />
  );
  expect(screen.getByRole('status')).toHaveTextContent(/threshold reached/);
  rerender(<BudgetNotice {...props} budget={{ ...budget, policy: { mode: 'unlimited', limit: 50000 } }} />);
  expect(screen.queryByRole('status')).toBeNull();
});
