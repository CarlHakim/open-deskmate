// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useAlerts } from '@renderer/desk-web/sync';
import type { Alert, Chat, Pending } from '@renderer/desk-web/web-state';

const notify = vi.fn();
const previous = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
beforeEach(() => {
  notify.mockClear();
  vi.stubGlobal('Notification', { permission: 'granted' });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ showNotification: notify }) },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (previous) Object.defineProperty(navigator, 'serviceWorker', previous);
  else Reflect.deleteProperty(navigator, 'serviceWorker');
});

const item: Chat = {
  id: 'private-id',
  agentId: 'private-agent',
  status: 'running',
  createdAt: '',
  messages: [],
  prompt: 'private prompt',
};
const question: Chat = {
  ...item,
  status: 'waiting_permission',
  pendingAlerts: [{ kind: 'question', key: 'secret-tag' }],
};
const approval: Chat = {
  ...item,
  status: 'waiting_permission',
  pendingAlerts: [{ kind: 'approval', key: 'second-tag' }],
};

function listener(enabled: Alert[], initial = item) {
  const initialProps: { row: Chat; selected?: Pending } = { row: initial };
  return renderHook(({ row, selected }) => useAlerts([row], selected ? row : undefined, selected, enabled), {
    initialProps,
  });
}
describe('Web notifications for background conversations', () => {
  it('honours questions separately from approvals even while the status stays unchanged', async () => {
    const { rerender } = listener(['question']);
    rerender({ row: approval });
    await act(async () => {});
    expect(notify).not.toHaveBeenCalled();
    rerender({ row: question });
    await act(async () => {});
    expect(notify).toHaveBeenCalledExactlyOnceWith('OpenDeskMate', {
      body: 'There is a new update. Open your Inbox to review it.',
      tag: 'odm-status',
    });
    rerender({
      row: question,
      selected: {
        running: true,
        revision: 'r',
        budget: null,
        subagents: [],
        requests: [
          {
            id: 'real-id',
            type: 'question',
            taskId: item.id,
            createdAt: '',
            alertKey: 'secret-tag',
            question: 'sensitive',
          },
        ],
      },
    });
    await act(async () => {});
    expect(notify).toHaveBeenCalledTimes(1);
    rerender({ row: { ...question, pendingAlerts: [{ kind: 'question', key: 'new-tag' }] } });
    await act(async () => {});
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it('does not classify a question or a status transition on its own as an approval', async () => {
    const { rerender } = listener(['approval']);
    rerender({ row: { ...item, status: 'waiting_permission' } });
    rerender({ row: question });
    await act(async () => {});
    expect(notify).not.toHaveBeenCalled();
    rerender({ row: approval });
    await act(async () => {});
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('keeps existing, private and archived requests silent', async () => {
    const { rerender } = listener(['question', 'approval'], question);
    rerender({ row: { ...question } });
    rerender({ row: { ...approval, privacyMode: 'incognito' } });
    rerender({ row: item });
    rerender({ row: { ...approval, archived: true } });
    await act(async () => {});
    expect(notify).not.toHaveBeenCalled();
  });
});
