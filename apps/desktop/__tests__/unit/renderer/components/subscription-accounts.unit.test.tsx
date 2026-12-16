// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SubscriptionAccounts } from '@/components/SubscriptionAccounts';

const api = vi.hoisted(() => ({ manageSubscription: vi.fn(), listModelProviders: vi.fn(), setSelectedModel: vi.fn() }));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));

it('connects separately from changing the default model and disconnects without deleting API keys', async () => {
  const onChange = vi.fn();
  const providers = [{ id: 'chatgpt-plan', name: 'ChatGPT', requiresApiKey: false,
    models: [{ id: 'gpt-5', displayName: 'GPT', provider: 'chatgpt-plan', fullId: 'chatgpt-plan/gpt-5' }] }];
  api.listModelProviders.mockResolvedValue(providers);
  const view = render(<SubscriptionAccounts providers={[]} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'Google Gemini' }));
  expect(api.manageSubscription).not.toHaveBeenCalled();
  expect(screen.getByText(/human review/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'ChatGPT' }));
  fireEvent.click(screen.getByText('Sign in'));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(providers, undefined));
  expect(api.manageSubscription).toHaveBeenCalledWith('chatgpt-plan', 'connect');
  expect(api.setSelectedModel).not.toHaveBeenCalled();
  view.rerender(<SubscriptionAccounts providers={providers} onChange={onChange} />);
  fireEvent.click(screen.getByText('Use model'));
  await waitFor(() => expect(api.setSelectedModel).toHaveBeenCalledWith({ provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-5' }));
  fireEvent.click(screen.getByText('Disconnect'));
  await waitFor(() => expect(api.manageSubscription).toHaveBeenCalledWith('chatgpt-plan', 'disconnect'));
});
