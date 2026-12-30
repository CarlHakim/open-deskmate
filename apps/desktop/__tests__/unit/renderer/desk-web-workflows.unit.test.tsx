// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkItem } from '@renderer/desk-web/WorkItem';
import { Library } from '@renderer/desk-web/Panels';
import type { WebCall, WebSession } from '@renderer/desk-web/api';
import type { Catalog } from '@renderer/desk-web/web-state';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const source = {
  title: 'Release notes',
  description: 'Details',
  startDate: '2026-03-01',
  dueDate: '2026-03-02',
  priority: 'normal',
  statusId: 'open',
  version: 'v1',
  blocked: false,
  columns: [{ id: 'open', name: 'Open' }],
  criteria: ['Tests pass'],
  canVerify: true,
  evidence: [{ kind: 'test', required: 2, passed: 1 }],
  notes: [],
  people: [],
  checklists: [
    { name: 'QA', context: 'Context', items: [{ text: 'Check logs', completed: false, assignees: [] }] },
  ],
};
const page = (call: WebCall, done = vi.fn()) =>
  render(<WorkItem call={call} id="task" board="board" offline={false} grants={['edit', 'approve']} done={done} />);
const catalog = {
  agents: [],
  models: [],
  projects: [],
  schedules: [],
  connectors: [],
  diskFree: 1e9,
  uptime: 10,
  prompts: [
    { title: 'Existing', id: 'a', text: 'Original', category: 'Build', version: 'v2' },
    { title: 'My prompt', id: 'b', text: 'Other', category: 'Meetings', version: 'v3' },
  ],
  promptCategories: { names: ['Build', 'Meetings'], custom: ['Meetings'], version: 'v1' },
} as Catalog;
const library = (call: WebCall, review?: (text: string) => void) =>
  render(
    <Library
      catalog={catalog}
      call={call}
      session={{ grants: ['chat'] } as WebSession}
      fail={vi.fn()}
      note={vi.fn()}
      online
      refresh={vi.fn()}
      draft={vi.fn()}
      canDraft
      build={false}
      review={review}
    />
  );
describe('Browser Workboard and prompt controls', () => {
  it('shows dates and progress and sends only steps with an explicit save', async () => {
    const call = vi.fn(async () => source);
    const done = vi.fn();
    page(call as WebCall, done);
    expect(await screen.findByLabelText('Start date')).toHaveValue(source.startDate);
    expect(screen.getByLabelText('Due date')).toHaveValue(source.dueDate);
    fireEvent.click(screen.getByLabelText('Check logs'));
    fireEvent.change(screen.getByLabelText('New step'), { target: { value: 'Ship' } });
    fireEvent.click(screen.getByText('Add step'));
    expect(screen.getByText(/1 of 2 done/)).toBeInTheDocument();
    expect(screen.getByText('Verify evidence')).toBeDisabled();
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Save item'));
    await waitFor(() => expect(done).toHaveBeenCalledWith(true));
    expect(call).toHaveBeenCalledWith(
      'work.update',
      expect.objectContaining({
        version: 'v1',
        progress: [
          {
            name: 'QA',
            items: [
              { text: 'Check logs', completed: true },
              { text: 'Ship', completed: false },
            ],
          },
        ],
      })
    );
  });
  it('makes a separate confirmed evidence check and keeps the editor open', async () => {
    const call = vi.fn(async (op: string) => (op === 'work.read' ? source : { verified: ['Verified'] }));
    const done = vi.fn();
    page(call as WebCall, done);
    const button = await screen.findByText('Verify evidence');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    fireEvent.click(button);
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    await screen.findByText('Verified');
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('GitHub'));
    expect(call).toHaveBeenCalledWith('work.update', {
      id: 'task',
      usageProjectId: 'board',
      version: 'v1',
      checkEvidence: true,
      confirm: true,
    });
    expect(done).not.toHaveBeenCalled();
  });
  it('only links the chosen chat after a separate confirmation', async () => {
    const call = vi.fn(async (_op: string, input: { action?: string }) =>
      input.action === 'sources'
        ? [{ id: 'target', version: 'target-version', title: 'Visible chat', createdAt: '2026-03-01' }]
        : { ...source, sourceType: 'manual', criteria: [] }
    );
    const done = vi.fn();
    page(call as WebCall, done);
    fireEvent.click(await screen.findByText('Find chats'));
    fireEvent.change(await screen.findByLabelText('Source conversation'), { target: { value: 'target' } });
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    fireEvent.click(screen.getByText('Link conversation'));
    expect(call).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText('Link conversation'));
    await waitFor(() => expect(done).toHaveBeenCalledWith(true));
    expect(call).toHaveBeenCalledWith('work.update', {
      id: 'task',
      usageProjectId: 'board',
      version: 'v1',
      linkTask: 'target',
      sourceVersion: 'target-version',
      confirm: true,
    });
  });
  it('generates only a reviewable draft, never a request, and hides it when review is unavailable', () => {
    const review = vi.fn(),
      call = vi.fn();
    const ui = library(call, review);
    fireEvent.change(screen.getByLabelText('What should the prompt help you do?'), {
      target: { value: 'My brief' },
    });
    fireEvent.click(screen.getByText('Review request'));
    expect(review).toHaveBeenCalledWith(expect.stringContaining('My brief'));
    expect(call).not.toHaveBeenCalled();
    ui.unmount();
    library(call);
    expect(screen.queryByText('Design a reusable prompt')).toBeNull();
  });
  it('filters by category and edits with the displayed prompt version', async () => {
    const call = vi.fn(async () => ({}));
    library(call as WebCall);
    fireEvent.change(screen.getByLabelText('Saved prompt category'), { target: { value: 'Meetings' } });
    expect(screen.queryByText('Existing')).toBeNull();
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Build' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'savePrompt',
        expect.objectContaining({ id: 'b', version: 'v3', category: 'Build' })
      )
    );
  });
});
