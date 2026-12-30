// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useAssistantDraft } from '@renderer/desk-web/AssistantDrafts';
import { ScheduleAssistant } from '@renderer/desk-web/ScheduleAssistant';
import type { WebCall } from '@renderer/desk-web/api';
import type { Catalog } from '@renderer/desk-web/web-state';

afterEach(cleanup);

function TestComposer({ allowed, insert }: { allowed: boolean; insert: (text: string) => void }) {
  const assistant = useAssistantDraft('session', allowed, '', insert, 'Test agent');
  return (
    <>
      {assistant.dialog}
      <button disabled={!assistant.review} onClick={() => assistant.review?.('Review this')}>
        Preview
      </button>
    </>
  );
}

describe('Web assistance drafts', () => {
  it('only adds an edited prompt on request and clears an unaccepted draft when access changes', () => {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
    const insert = vi.fn();
    const ui = render(<TestComposer allowed insert={insert} />);
    fireEvent.click(screen.getByText('Preview'));
    expect(insert).not.toHaveBeenCalled();
    ui.rerender(<TestComposer allowed={false} insert={insert} />);
    ui.rerender(<TestComposer allowed insert={insert} />);
    expect(screen.queryByLabelText('Suggested prompt')).toBeNull();
    fireEvent.click(screen.getByText('Preview'));
    fireEvent.change(screen.getByLabelText('Suggested prompt'), { target: { value: 'My revision' } });
    fireEvent.click(screen.getByText('Add to prompt'));
    expect(insert).toHaveBeenCalledExactlyOnceWith('My revision');
  });
  it('opens a disabled schedule for review without saving or executing it', async () => {
    const open = vi.fn();
    const call = vi.fn(async () => ({
      schedule: { id: 'old', enabled: true, prompt: 'Prepare report', cron: '0 9 * * *' },
      next: '2026-03-01T09:00:00Z',
      warnings: [],
    }));
    render(
      <ScheduleAssistant
        offline={false}
        open={open}
        call={call as WebCall}
        catalog={{ agents: [{ id: 'one', name: 'A' }] } as Catalog}
      />
    );
    fireEvent.change(screen.getByLabelText('Request'), { target: { value: 'Daily at 9 am prepare report' } });
    fireEvent.click(screen.getByText('Preview schedule'));
    const review = await screen.findByText('Review in schedule form');
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(review);
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: '', enabled: false }));
    expect(call).toHaveBeenCalledExactlyOnceWith('assist.automation', expect.objectContaining({ action: 'draft' }));
  });
});
