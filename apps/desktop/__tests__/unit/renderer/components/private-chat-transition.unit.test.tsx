// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { Task, TaskConfig } from '@accomplish/shared';
import { forgetRegularChatDraft, preparePrivateChatDraft, readRegularChatDraft, regularChatPath } from '@/lib/private-chat-draft';
import { getAccomplish } from '@/lib/accomplish';
import { useTaskStore } from '@/stores/taskStore';
import PrivateChatDraft from '@/pages/PrivateChatDraft';

vi.mock('@/lib/accomplish', () => ({ getAccomplish: vi.fn() }));
vi.mock('@/components/landing/TaskInputBar', () => ({
  default: function Composer({ onSubmit }: { onSubmit: (text: string) => void }) {
    const [value, setValue] = useState('');
    return <><input aria-label="Private draft" value={value} onChange={event => setValue(event.target.value)} />
      <button onClick={() => onSubmit(value)}>Send</button></>;
  },
}));

afterEach(() => {
  cleanup();
  forgetRegularChatDraft();
  forgetRegularChatDraft('regular-id');
});

it('opens an empty Incognito conversation, resumes only private turns, and returns to the original normal task', async () => {
  const normal: Task = { id: 'regular-id', agentId: 'peter', prompt: 'Regular project details', privacyMode: 'normal',
    messages: [], status: 'completed', createdAt: '', sessionId: 'ses_normal' };
  const startTask = vi.fn(async (config: TaskConfig): Promise<Task> => ({
    id: 'private-id', agentId: config.agentId, privacyMode: config.privacyMode, prompt: config.prompt,
    sessionId: 'ses_private', messages: [], status: 'completed', createdAt: '',
  }));
  const resumeSession = vi.fn(async () => ({ ...useTaskStore.getState().currentTask!, status: 'completed' }));
  vi.mocked(getAccomplish).mockReturnValue({ startTask, resumeSession, logEvent: vi.fn(), getTask: vi.fn(async () => normal) } as unknown as ReturnType<typeof getAccomplish>);
  useTaskStore.setState({ tasks: [normal], currentTask: normal, isLoading: false, error: null });
  function Conversation() {
    const navigate = useNavigate();
    const { state } = useLocation();
    const { id } = useParams();
    const [regularDraft, setRegularDraft] = useState(() => readRegularChatDraft(normal.id));
    if (id === normal.id) return <><p>{normal.prompt}</p>
      <input aria-label="Regular draft" value={regularDraft} onChange={event => setRegularDraft(event.target.value)} />
      <button onClick={() => navigate('/incognito', { state: preparePrivateChatDraft(normal.id, normal.agentId, regularDraft) })}>Incognito</button></>;
    return <><button onClick={() => void useTaskStore.getState().sendFollowUp('private follow-up')}>Follow up</button>
      <button onClick={() => navigate(regularChatPath(state.originTaskId))}>Return to regular chat</button></>;
  }
  render(<MemoryRouter initialEntries={['/execution/regular-id']}><Routes>
    <Route path="/execution/:id" element={<Conversation />} />
    <Route path="/incognito" element={<PrivateChatDraft />} />
  </Routes></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Regular draft'), { target: { value: 'unsent draft' } });
  fireEvent.click(screen.getByText('Incognito'));
  expect(screen.queryByText(normal.prompt)).not.toBeInTheDocument();
  expect(screen.getByLabelText('Private draft')).toHaveValue('');
  expect(startTask).not.toHaveBeenCalled();
  expect(resumeSession).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'private first prompt' } });
  fireEvent.click(screen.getByText('Send'));
  await screen.findByText('Follow up');
  expect(startTask.mock.calls[0][0]).toMatchObject({ privacyMode: 'incognito', agentId: normal.agentId, prompt: 'private first prompt' });
  expect(startTask.mock.calls[0][0]).not.toHaveProperty('sessionId');
  expect(startTask.mock.calls[0][0]).not.toHaveProperty('taskId');
  fireEvent.click(screen.getByText('Follow up'));
  await waitFor(() => expect(resumeSession).toHaveBeenCalledWith('ses_private', 'private follow-up', 'private-id', undefined, 'incognito', null));
  fireEvent.click(screen.getByText('Return to regular chat'));
  expect(screen.getByText(normal.prompt)).toBeVisible();
  expect(screen.getByLabelText('Regular draft')).toHaveValue('unsent draft');
  expect(useTaskStore.getState().tasks).toEqual([normal]);
  expect(screen.queryByText('private first prompt')).not.toBeInTheDocument();
});

it('keeps unsent Home and Incognito text on their own side when returning before submission', () => {
  function HomeDraft() {
    const navigate = useNavigate();
    const [value, setValue] = useState(() => readRegularChatDraft());
    return <><input aria-label="Home draft" value={value} onChange={event => setValue(event.target.value)} />
      <button onClick={() => navigate('/incognito', { state: preparePrivateChatDraft(undefined, 'peter', value) })}>Incognito</button></>;
  }
  render(<MemoryRouter><Routes><Route path="/" element={<HomeDraft />} />
    <Route path="/incognito" element={<PrivateChatDraft />} /></Routes></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Home draft'), { target: { value: 'unfinished regular question' } });
  fireEvent.click(screen.getByText('Incognito'));
  expect(screen.getByLabelText('Private draft')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Private draft'), { target: { value: 'private scratchpad' } });
  fireEvent.click(screen.getByText('Return to regular chat'));
  expect(screen.getByLabelText('Home draft')).toHaveValue('unfinished regular question');
  fireEvent.click(screen.getByText('Incognito'));
  expect(screen.getByLabelText('Private draft')).toHaveValue('');
});
