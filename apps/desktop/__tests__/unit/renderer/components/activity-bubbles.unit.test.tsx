// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { TaskMessage } from '@accomplish/shared';
import { BuildActivityBubbleMenu, ChatActivityBubbleSetting } from '@/components/chat/ActivityBubbleControls';
import { useActivityBubbleView } from '@/hooks/useActivityBubbleView';
import { projectActivityBubbles } from '@/lib/activity-bubbles';
import { setActivityBubbleVisibility, useActivityBubbleVisibility } from '@/stores/activityBubbleStore';

function message(id: string, type: TaskMessage['type'], content = id): TaskMessage {
  return { id, type, content, timestamp: '2026-01-01T00:00:00.000Z' };
}

const transcript = [
  message('prompt-1', 'user'),
  message('tool-1', 'tool'),
  message('answer-1', 'assistant', '<think>Reasoning for first answer</think>First answer'),
  message('system-1', 'system'),
  message('prompt-2', 'user'),
  message('reasoning-2', 'assistant', '<think>Reasoning for second answer</think>'),
  message('tool-2', 'tool'),
  message('answer-2', 'assistant'),
];

afterEach(cleanup);

it('keeps the existing transcript by default and collapses only activity in completed turns', () => {
  expect(projectActivityBubbles(transcript, 'always', false, new Set()).messages).toBe(transcript);
  const live = projectActivityBubbles(transcript, 'while-working', true, new Set());
  expect(live.messages.map(row => row.id))
    .toEqual(['prompt-1', 'tool-1', 'answer-1', 'prompt-2', 'reasoning-2', 'tool-2', 'answer-2']);
  expect(live.hiddenMessages.get('tool-1')).toBe('tool-1');
  expect(live.hiddenMessages.get('system-1')).toBe('tool-1');
  expect([...live.hiddenReasoning]).toEqual(['answer-1']);
  expect(live.disclosures.get('tool-1')).toEqual({ turnId: 'prompt-1', count: 3, expanded: false });

  const finished = projectActivityBubbles(transcript, 'while-working', false, new Set());
  expect(finished.messages.map(row => row.id))
    .toEqual(['prompt-1', 'tool-1', 'answer-1', 'prompt-2', 'reasoning-2', 'answer-2']);
  expect(finished.hiddenMessages.get('reasoning-2')).toBe('reasoning-2');
  expect(finished.disclosures.get('reasoning-2')).toEqual({ turnId: 'prompt-2', count: 2, expanded: false });
  expect(finished.hiddenMessages.has('answer-2')).toBe(false);
});

it.each([true, false])('Never show keeps only prompts and answers, even for expanded turns (working=%s)', working => {
  const view = projectActivityBubbles(transcript, 'never', working, new Set(['prompt-1', 'prompt-2']));
  expect(view.messages.map(row => row.id)).toEqual(['prompt-1', 'answer-1', 'prompt-2', 'answer-2']);
  expect([...view.hiddenReasoning]).toEqual(['answer-1']);
  expect(view.disclosures.size).toBe(0);
});

it('keeps Build edit summaries visible and out of the activity disclosure in every mode', () => {
  const summary = message('edited-files', 'system');
  const messages = [transcript[0], transcript[1], transcript[2], summary];
  const agentId = 'agent-with-edits';
  const { result, rerender } = renderHook(({ working }) => useActivityBubbleView({
    mode: 'build', agentId, messages, working, isAlwaysVisible: row => row.id === summary.id,
  }), { initialProps: { working: true } });
  expect(result.current.messages).toEqual(messages);

  act(() => setActivityBubbleVisibility('build', agentId, 'while-working'));
  expect(result.current.messages).toEqual(messages);
  rerender({ working: false });
  expect(result.current.messages).toEqual(messages);
  expect(result.current.disclosures.get('tool-1')).toEqual({ turnId: 'prompt-1', count: 2, expanded: false });
  expect(result.current.hiddenMessages.has('tool-1')).toBe(true);
  expect(result.current.hiddenMessages.has(summary.id)).toBe(false);
  expect(result.current.findMessageIndex(summary.id)).toBe(3);

  act(() => setActivityBubbleVisibility('build', agentId, 'never'));
  expect(result.current.messages).toEqual([transcript[0], transcript[2], summary]);
  expect(result.current.disclosures.size).toBe(0);
  rerender({ working: true });
  expect(result.current.messages).toEqual([transcript[0], transcript[2], summary]);
});

it('sets visibility independently for agents and for Chat and Build', () => {
  render(<><ChatActivityBubbleSetting agentId="agent-a" /><BuildActivityBubbleMenu agentId="agent-a" /></>);
  const select = screen.getByRole('combobox', { name: 'Activity bubbles' });
  expect(select).toHaveValue('always');
  fireEvent.change(select, { target: { value: 'while-working' } });
  const { result } = renderHook(() => ({
    chat: useActivityBubbleVisibility('chat', 'agent-a'),
    build: useActivityBubbleVisibility('build', 'agent-a'),
    other: useActivityBubbleVisibility('chat', 'agent-b'),
  }));
  expect(result.current).toEqual({ chat: 'while-working', build: 'always', other: 'always' });

  fireEvent.keyDown(screen.getByRole('button', { name: 'Activity bubbles' }), { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Never show' }));
  fireEvent.change(select, { target: { value: 'always' } });
  expect(result.current).toEqual({ chat: 'always', build: 'never', other: 'always' });
  expect(JSON.parse(localStorage.getItem('deskmate-activity-bubbles-v1')!).state.visibility)
    .toMatchObject({ 'chat:agent-a': 'always', 'build:agent-a': 'never' });
});

it('reopens one turn in order and directs links to the disclosure while it is closed', () => {
  render(<ChatActivityBubbleSetting agentId="agent-view" />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Activity bubbles' }), { target: { value: 'while-working' } });
  const { result, rerender } = renderHook(({ conversationId }) => useActivityBubbleView({
    mode: 'chat', agentId: 'agent-view', conversationId, messages: transcript, working: false,
  }), { initialProps: { conversationId: 'one' } });
  expect(result.current.findMessageIndex('system-1')).toBe(1);
  act(() => result.current.toggleTurn('prompt-1'));
  expect(result.current.messages.slice(0, 4)).toEqual(transcript.slice(0, 4));
  expect(result.current.hiddenReasoning.has('answer-1')).toBe(false);
  expect(result.current.findMessageIndex('system-1')).toBe(3);
  expect(result.current.hiddenMessages.has('tool-2')).toBe(true);

  rerender({ conversationId: 'two' });
  expect(result.current.hiddenMessages.has('system-1')).toBe(true);
});
