// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { RichContext, type RichContextValue } from '@/components/chat/rich/context';
import { RichTable, DataVisual } from '@/components/chat/rich/DataVisuals';
import { useUsageProjectStore } from '@/stores/usageProjectStore';

const createItem = vi.hoisted(() => vi.fn(async (_item: unknown) => ({ id: 'item1' })));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => ({ createUsageProjectWorkItem: createItem }) }));
afterEach(() => {
  cleanup();
  createItem.mockClear();
  useUsageProjectStore.setState({ selectedChatProjectId: null, projects: [] });
});

const context: RichContextValue = {
  draft: vi.fn(), mode: 'chat', display: 'automatic', messages: [], taskId: 'original', session: 'session', incognito: false,
};
const source = '| Link | Count |\n| --- | ---: |\n| [First](https://example.com) | 12 |\n| **Second** | 2 |';

it('keeps links, sorts numerically, filters and sends selected rows only to the draft', async () => {
  render(<RichContext.Provider value={context}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: RichTable }}>{source}</ReactMarkdown>
  </RichContext.Provider>);
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.com');
  fireEvent.click(screen.getByRole('button', { name: 'Sort by Count' }));
  expect(screen.getAllByRole('row')[1]).toHaveTextContent('Second');
  fireEvent.click(screen.getByText('Table tools'));
  fireEvent.change(screen.getByLabelText('Search rows'), { target: { value: 'cond' } });
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByText('Summarize'));
  expect(screen.getByText('Avg 2')).toBeVisible();
  fireEvent.click(screen.getByLabelText('Select row 2'));
  fireEvent.click(screen.getByText('Ask about rows'));
  expect(context.draft).toHaveBeenCalledWith(expect.stringContaining('Second\t2'));
  expect(context.draft).not.toHaveBeenCalledWith(expect.stringContaining('First'));
  fireEvent.click(screen.getByLabelText('Select column Count'));
  fireEvent.click(screen.getByText('Ask about rows'));
  expect(context.draft).toHaveBeenLastCalledWith(expect.stringContaining('Count\r\n2'));
  expect(context.draft).not.toHaveBeenLastCalledWith(expect.stringContaining('Second'));
  fireEvent.click(screen.getByLabelText('Expand table'));
  await waitFor(() => expect(within(screen.getByRole('dialog')).getByText('Avg 2')).toBeVisible());
});

it('keeps ordinary Markdown table output for text mode', () => {
  render(<RichContext.Provider value={{ ...context, display: 'text' }}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: RichTable }}>{source}</ReactMarkdown>
  </RichContext.Provider>);
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.com');
  expect(screen.queryByText('Table tools')).toBeNull();
});

const roadmap = { type: 'timeline', title: 'Release', items: [{ label: 'Verify', start: '2026-01-03', end: '2026-01-06', detail: 'Check the release.' }] };
it('confirms the project and dates before creating one Workboard item', async () => {
  useUsageProjectStore.setState({ selectedChatProjectId: 'p', projects: [{ id: 'p', name: 'Plan' }] as ReturnType<typeof useUsageProjectStore.getState>['projects'] });
  render(<RichContext.Provider value={context}><DataVisual data={roadmap} /></RichContext.Provider>);
  fireEvent.click(screen.getByText('Gantt'));
  fireEvent.click(screen.getByText('Verify'));
  fireEvent.click(screen.getByText('Create work item'));
  expect(screen.getByLabelText('Workboard project')).toHaveValue('p');
  fireEvent.change(screen.getByLabelText('Work item title'), { target: { value: 'Check' } });
  expect(createItem).not.toHaveBeenCalled();
  const confirm = screen.getByText('Confirm and create');
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Work item created.'));
  expect(createItem).toHaveBeenCalledOnce();
  expect(createItem).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Check', startDate: '2026-01-03T00:00:00.000Z', dueDate: '2026-01-06T00:00:00.000Z',
    sourceType: 'chat_task', sourceId: 'original', usageProjectId: 'p',
  }));
});

it('blocks Workboard writes in Incognito', () => {
  render(<RichContext.Provider value={{...context, incognito: true}}><DataVisual data={roadmap} /></RichContext.Provider>);
  fireEvent.click(screen.getByText('Verify'));
  expect(screen.queryByText('Create work item')).toBeNull();
  expect(createItem).not.toHaveBeenCalled();
});
