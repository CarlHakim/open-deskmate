// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { UsageProjectWorkItem, WorkItemAcceptanceCriterion } from '@accomplish/shared';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { WorkItemAcceptanceCriteria } from '@/components/usage/WorkItemAcceptanceCriteria';

const api = vi.hoisted(() => ({ openExternal: vi.fn(), openTaskWindow: vi.fn() }));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));

it('adds a criterion, opens its test run, and can link it to a review card', () => {
  const review = { id: 'release-review', title: 'Review upgrade' } as UsageProjectWorkItem;
  function Editor() {
    const [criteria, setCriteria] = useState<WorkItemAcceptanceCriterion[]>([]);
    return <WorkItemAcceptanceCriteria criteria={criteria} projectId="p" reviewItems={[review]} onChange={setCriteria} />;
  }
  render(<Editor />);
  fireEvent.click(screen.getByRole('button', { name: 'Add criterion' }));
  fireEvent.change(screen.getByLabelText('Criterion 1'), { target: { value: 'App starts' } });
  fireEvent.change(screen.getByLabelText('Evidence type for criterion 1'), { target: { value: 'test' } });
  fireEvent.change(screen.getByLabelText('Evidence URL for criterion 1'), { target: { value: 'https://ci.example/runs/12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open test result' }));
  expect(api.openExternal).toHaveBeenCalledWith('https://ci.example/runs/12');
  fireEvent.change(screen.getByLabelText('Evidence type for criterion 1'), { target: { value: 'workboard' } });
  fireEvent.change(screen.getByLabelText('Review item for criterion 1'), { target: { value: review.id } });
  fireEvent.click(screen.getByRole('button', { name: /Review upgrade/ }));
  expect(api.openTaskWindow).toHaveBeenCalledWith({ kind: 'workboard-item', projectId: 'p', itemId: review.id });
  expect(screen.getByText('1/1 linked')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove criterion 1' }));
  expect(screen.queryByLabelText('Criterion 1')).toBeNull();
});
