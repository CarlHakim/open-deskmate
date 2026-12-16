import { beforeEach, expect, it, vi } from 'vitest';
import { GATEWAY_CONNECTOR_EXTENSION_CATALOG } from '@accomplish/shared';
import { resolveMessagingTurn, latestMessagingAnswer } from '@main/services/messaging-conversation';

const env = vi.hoisted(() => ({ getTask: vi.fn(), getSession: vi.fn() }));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySession: env.getSession }));
vi.mock('@main/store/taskHistory', () => ({ getTask: env.getTask }));
const route = {
  agentId: 'owner',
  channel: 'telegram',
  accountId: 'bot',
  sessionKey: 'chat',
  mainSessionKey: 'desk',
  matchedBy: 'explicit' as const,
};
const session = { ...route, taskId: 'telegram_first', sessionId: 'ses1', lastPrompt: 'Remember this' };
const task = {
  id: session.taskId,
  agentId: route.agentId,
  sessionId: session.sessionId,
  messages: [
    { type: 'user', content: session.lastPrompt },
    { type: 'assistant', content: 'Done' },
  ],
};
beforeEach(() => {
  env.getSession.mockReset().mockReturnValue(session);
  env.getTask.mockReset().mockImplementation((id: string) => (id === task.id ? task : undefined));
});

it.each(GATEWAY_CONNECTOR_EXTENSION_CATALOG.map(({ id }) => id))(
  'reuses the task and runner session for the next %s message',
  (channel) => {
    const taskId = channel + '_first';
    env.getSession.mockReturnValue({ ...session, channel, taskId });
    env.getTask.mockImplementation((id: string) => (id === taskId ? { ...task, id } : undefined));
    const eventTaskId = channel + '_second';
    expect(resolveMessagingTurn({ ...route, channel }, eventTaskId)).toEqual({
      taskId,
      sessionId: 'ses1',
      continuing: true,
    });
    expect(env.getSession).toHaveBeenCalledWith('chat');
    expect(env.getTask).toHaveBeenCalledWith(taskId, 'owner');
  },
);

it('does not re-run the original event, or reuse a session after task deletion or a desktop follow-up', () => {
  expect(resolveMessagingTurn(route, session.taskId)).toBeUndefined();
  for (const prev of [
    undefined,
    { ...task, privacyMode: 'incognito' },
    { ...task, buildMode: true },
    { ...task, sessionId: 'another' },
    { ...task, messages: [...task.messages, { type: 'user', content: 'Private desktop note' }] },
  ]) {
    env.getTask.mockImplementation((id: string) => (id === task.id ? prev : undefined));
    expect(resolveMessagingTurn(route, 'telegram_next')).toEqual({
      taskId: 'telegram_next',
      continuing: false,
    });
  }
});

it('rejects a mismatched account, agent, channel, or non-connector task ID', () => {
  for (const change of [
    { accountId: 'other' },
    { agentId: 'other' },
    { channel: 'discord' },
    { taskId: 'desktop' },
  ]) {
    env.getSession.mockReturnValue({ ...session, ...change });
    expect(resolveMessagingTurn(route, 'telegram_next')).toEqual({
      taskId: 'telegram_next',
      continuing: false,
    });
  }
});

it('never reuses a previous answer when the latest turn only produced a tool result', () => {
  const message = (type: 'assistant' | 'user' | 'tool', content: string) => ({
    id: content,
    type,
    content,
    timestamp: '2026-01-01',
  });
  const past = [
    message('user', 'one'),
    message('assistant', 'old'),
    message('user', 'two'),
    message('tool', 'output'),
  ];
  expect(latestMessagingAnswer(past)).toBeUndefined();
  expect(latestMessagingAnswer([...past, message('assistant', 'new')])).toBe('new');
});
