// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Memory } from '@renderer/desk-web/Memory';
import type { WebCall } from '@renderer/desk-web/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('memory review in Settings', () => {
  it('only loads a selected entry and requires confirmation before rollback', async () => {
    const item = {
      id: 'change',
      file: 'USER.md',
      status: 'automatic',
      beforeBytes: 3,
      afterBytes: 3,
      createdAt: new Date().toISOString(),
    };
    const call = vi.fn(async (op: string, data: Record<string, unknown>) => {
      if (op === 'memory.list')
        return data.changeId
          ? { ...item, version: 'checked', before: 'old', after: 'new', canChange: true }
          : { changes: [item] };
      return { status: 'reverted' };
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<Memory agentId="agent" call={call as WebCall} />);
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Review changes'));
    fireEvent.click(await screen.findByText(/USER\.md/));
    expect(await screen.findByText('old')).toBeTruthy();
    expect(screen.getByText('new')).toBeTruthy();
    fireEvent.click(screen.getByText('Undo change'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.filter(([op]) => op === 'memory.rollback')).toHaveLength(0);
    await waitFor(() => expect((screen.getByText('Undo change') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText('Undo change'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('memory.rollback', {
        agentId: 'agent',
        changeId: 'change',
        version: 'checked',
        confirm: 'rollback',
      })
    );
    expect(await screen.findByText('Memory change undone.')).toBeTruthy();
  });
  it('hides read-only details on agent switch and never offers mutation controls', async () => {
    const item = { id: 'a', file: 'MEMORY.md', status: 'staged', createdAt: new Date().toISOString() };
    const call = vi.fn(async (_op: string, data: Record<string, unknown>) =>
      data.changeId ? { ...item, before: 'private', after: 'proposed', canChange: false } : { changes: [item] }
    );
    const view = render(<Memory agentId="one" call={call as WebCall} />);
    fireEvent.click(screen.getByText('Review changes'));
    fireEvent.click(await screen.findByText(/MEMORY\.md/));
    await screen.findByText('private');
    expect(screen.queryByText('Apply proposal')).toBeNull();
    expect(screen.queryByText('Discard proposal')).toBeNull();
    view.rerender(<Memory agentId="two" call={call as WebCall} />);
    expect(screen.queryByText('private')).toBeNull();
    expect(screen.queryByText(/MEMORY\.md/)).toBeNull();
  });
});
