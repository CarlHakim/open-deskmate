// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@accomplish/shared';
import { AgentQuestionCard } from '@/components/tasks/AgentQuestionCard';

const respondToPermission = vi.hoisted(() => vi.fn());
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => ({ respondToPermission }) }));

const question: PermissionRequest = {
  id: 'agent-question:fixture', taskId: 'active', type: 'question', question: 'Which report format?',
  options: [{ label: 'Summary', description: 'One page' }, { label: 'Detailed' }], createdAt: new Date().toISOString(),
};

it('waits for Submit and sends the selected label to the same task', async () => {
  respondToPermission.mockReset().mockResolvedValue(undefined);
  render(<AgentQuestionCard request={question} />);
  const submit = screen.getByRole('button', { name: 'Submit answer' });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: 'Detailed' }));
  expect(respondToPermission).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => expect(respondToPermission).toHaveBeenCalledWith({
    requestId: question.id, taskId: question.taskId, decision: 'allow', selectedOptions: ['Detailed'],
  }));
});

it('sends a custom reply and preserves it when submission fails', async () => {
  respondToPermission.mockReset().mockRejectedValueOnce(new Error('Could not send this answer.')).mockResolvedValue(undefined);
  render(<AgentQuestionCard request={question} />);
  fireEvent.click(screen.getByRole('radio', { name: 'Detailed' }));
  fireEvent.click(screen.getByRole('button', { name: 'Other answer' }));
  const input = screen.getByRole('textbox', { name: 'Your answer' });
  fireEvent.change(input, { target: { value: 'Compare both formats.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not send this answer.');
  expect(input).toHaveValue('Compare both formats.');
  fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
  await waitFor(() => expect(respondToPermission).toHaveBeenLastCalledWith({
    requestId: question.id, taskId: question.taskId, decision: 'allow', message: 'Compare both formats.',
  }));
});
