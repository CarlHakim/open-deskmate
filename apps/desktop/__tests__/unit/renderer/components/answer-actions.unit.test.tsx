// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskMessage } from '@accomplish/shared';
import { AnswerActions, AnswerActionsProvider, makeAnswerFollowUp, makeReusableApproach } from '@/components/chat/AnswerActions';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAnswerFeedbackStore } from '@/stores/answerFeedbackStore';
import { useSavedPromptsStore } from '@/stores/savedPromptsStore';

const api = vi.hoisted(() => ({ upsertSavedPrompt: vi.fn(), listUsageProjects: vi.fn(async () => []) }));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));
const messages: TaskMessage[] = [
  { id: 'u', type: 'user', content: 'Cost a picnic', timestamp: '2026-09-05T12:00:00Z' },
  { id: 'a', type: 'assistant', content: 'Lunch costs EUR 140.', timestamp: '2026-09-05T12:00:01Z' },
  { id: 'u2', type: 'user', content: 'Plan a holiday', timestamp: '2026-09-05T12:01:00Z' },
];
const draft = vi.fn();
const view = (options: { taskId?: string; incognito?: boolean; canDraft?: boolean; messages?: TaskMessage[] } = {}) =>
  <AnswerActionsProvider taskId="task" messages={messages} canDraft mode="chat" onDraft={draft} {...options}>
    <AnswerActions messageId="a" content={messages[1].content} />
    <AnswerActions messageId="unowned-child" content="Child answer" />
  </AnswerActionsProvider>;
const buildView = (canDraft = true) =>
  <AnswerActionsProvider taskId="task" buildSessionId="build-session" messages={messages} canDraft={canDraft} mode="build" onDraft={draft}>
    <TooltipProvider delayDuration={0}><AnswerActions compact messageId="a" content={messages[1].content} /></TooltipProvider>
  </AnswerActionsProvider>;

beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  useAnswerFeedbackStore.setState({ useful: {}, sessionUseful: {} });
  useSavedPromptsStore.setState({ prompts: [] });
  api.upsertSavedPrompt.mockImplementation(async input => input);
});
afterEach(cleanup);

it('keeps personal marks per task, persists ordinary marks, and never persists incognito marks', () => {
  const rendered = render(view());
  expect(screen.getAllByRole('group', { name: 'Answer actions' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Useful' }));
  expect(screen.getByRole('button', { name: 'Useful' })).toHaveAttribute('aria-pressed', 'true');
  expect(localStorage.getItem('deskmate-answer-feedback-v1')).toContain('task:a');
  rendered.rerender(view({ taskId: 'private', incognito: true }));
  expect(screen.getByRole('button', { name: 'Useful' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Useful' }));
  expect(useAnswerFeedbackStore.getState().sessionUseful['private:a']).toBe(true);
  expect(localStorage.getItem('deskmate-answer-feedback-v1')).not.toContain('private');
  rendered.rerender(view());
  expect(screen.getByRole('button', { name: 'Useful' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Useful' }));
  expect(screen.getByRole('button', { name: 'Useful' })).toHaveAttribute('aria-pressed', 'false');
});

it('drafts follow-ups for the selected older answer and respects busy state', () => {
  const rendered = render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Explain more' }));
  expect(draft.mock.calls[0][0]).toContain('Cost a picnic');
  expect(draft.mock.calls[0][0]).toContain('Lunch costs EUR 140.');
  expect(draft.mock.calls[0][0]).not.toContain('Plan a holiday');
  fireEvent.click(screen.getByRole('button', { name: 'Try another direction' }));
  expect(draft.mock.calls[1][0]).toContain('different approach');
  expect(api.upsertSavedPrompt).not.toHaveBeenCalled();
  rendered.rerender(view({ canDraft: false }));
  expect(screen.getByRole('button', { name: 'Explain more' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Try another direction' })).toBeDisabled();
});

it('keeps all five buttons visible in Chat Mode', () => {
  render(view());
  expect(within(screen.getByRole('group', { name: 'Answer actions' })).getAllByRole('button').map(button => button.textContent))
    .toEqual(['Useful', 'Explain more', 'Try another direction', 'Save this approach', 'Save to scrapbook']);
});

it('keeps Build answer actions in a compact row with a floating keyboard-accessible menu', async () => {
  render(buildView());
  const row = screen.getByRole('group', { name: 'Answer actions' });
  const trigger = within(row).getByRole('button', { name: 'More answer actions' });
  expect(within(row).getAllByRole('button')).toHaveLength(3);
  fireEvent.click(within(row).getByRole('button', { name: 'Useful' }));
  expect(within(row).getByRole('button', { name: 'Useful' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(row).getByRole('button', { name: 'Explain more' }));
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('Explain this answer'));
  expect(screen.queryByRole('menu')).toBeNull();

  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const menu = screen.getByRole('menu');
  expect(row).not.toContainElement(menu);
  expect(within(menu).getAllByRole('menuitem').map(item => item.textContent))
    .toEqual(['Try another direction', 'Save this approach', 'Save to scrapbook']);
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());

  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Try another direction' }));
  await waitFor(() => expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('different approach')));
  expect(screen.queryByRole('menu')).toBeNull();
});

it.each([
  ['Try another direction', 'to your draft'],
  ['Save this approach', 'prompt library'],
  ['Save to scrapbook', 'project scrapbook'],
])('uses a styled tooltip when hovering over %s', async (name, description) => {
  render(buildView());
  fireEvent.keyDown(screen.getByRole('button', { name: 'More answer actions' }), { key: 'Enter' });
  const item = screen.getByRole('menuitem', { name });
  expect(item).not.toHaveAttribute('title');
  fireEvent.pointerMove(item, { pointerType: 'mouse' });
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent(description);
  expect(tooltip.parentElement).toHaveClass('bg-popover', 'text-popover-foreground', 'leading-relaxed');
});

it('explains why the alternative action is unavailable while Build is busy', async () => {
  render(buildView(false));
  fireEvent.keyDown(screen.getByRole('button', { name: 'More answer actions' }), { key: 'Enter' });
  const alternative = screen.getByRole('menuitem', { name: 'Try another direction' });
  expect(alternative).toHaveAttribute('aria-disabled', 'true');
  fireEvent.pointerMove(alternative, { pointerType: 'mouse' });
  expect(await screen.findByRole('tooltip')).toHaveTextContent('once the current task stops running');
  fireEvent.click(alternative);
  expect(draft).not.toHaveBeenCalled();
});

it('keeps both save dialogs available in Build while the agent is busy', async () => {
  render(buildView(false));
  const trigger = screen.getByRole('button', { name: 'More answer actions' });
  expect(screen.getByRole('button', { name: 'Explain more' })).toBeDisabled();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const alternative = screen.getByRole('menuitem', { name: 'Try another direction' });
  expect(alternative).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Save this approach' }));
  const save = await screen.findByRole('dialog', { name: 'Save this approach' });
  expect(within(save).getByLabelText('Reusable prompt')).toHaveValue(makeReusableApproach(messages[1].content, messages[0].content));
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(within(save).getByRole('button', { name: 'Cancel' }));

  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Save to scrapbook' }));
  const scrapbook = await screen.findByRole('dialog', { name: 'Save to scrapbook' });
  expect(within(scrapbook).getByLabelText('Saved content')).toHaveValue(messages[1].content);
  await waitFor(() => expect(within(scrapbook).getByLabelText('Scrapbook project')).toBeEnabled());
});

it('finds a same-time request even when Build restores the answer first', () => {
  render(view({ messages: [messages[1], { ...messages[0], timestamp: messages[1].timestamp }, messages[2]] }));
  fireEvent.click(screen.getByRole('button', { name: 'Explain more' }));
  expect(draft.mock.calls[0][0]).toContain('Cost a picnic');
});

it('saves edited templates only after confirmation and prevents duplicate submits while saving', async () => {
  let resolve!: (value: unknown) => void;
  api.upsertSavedPrompt.mockImplementation(() => new Promise(done => { resolve = done; }));
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Save this approach' }));
  expect(screen.getByLabelText('Reusable prompt')).toHaveValue(makeReusableApproach(messages[1].content, messages[0].content));
  expect(api.upsertSavedPrompt).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Prompt name'), { target: { value: 'My approach' } });
  fireEvent.change(screen.getByLabelText('Reusable prompt'), { target: { value: 'My editable task template' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save to prompt library' }));
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  expect(useSavedPromptsStore.getState().prompts).toHaveLength(0);
  expect(api.upsertSavedPrompt).toHaveBeenCalledOnce();
  resolve(api.upsertSavedPrompt.mock.calls[0][0]);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(useSavedPromptsStore.getState().prompts[0]).toMatchObject({ title: 'My approach', content: 'My editable task template' });
  expect(draft).not.toHaveBeenCalled();
});

it('preserves edits after a save failure and allows cancellation without saving', async () => {
  api.upsertSavedPrompt.mockRejectedValue(new Error('Library offline'));
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Save this approach' }));
  fireEvent.change(screen.getByLabelText('Prompt name'), { target: { value: 'Keep this edit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save to prompt library' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Library offline');
  expect(screen.getByLabelText('Prompt name')).toHaveValue('Keep this edit');
  expect(useSavedPromptsStore.getState().prompts).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.upsertSavedPrompt).toHaveBeenCalledOnce();
});

it('bounds embedded history and labels excerpts', () => {
  expect(makeAnswerFollowUp('explain', 'x'.repeat(50000), 'y'.repeat(50000)).length).toBeLessThan(6000);
  const template = makeReusableApproach('x'.repeat(50000), 'y'.repeat(50000));
  expect(template.length).toBeLessThan(9000);
  expect(template).toContain('[Excerpt ends here]');
});
