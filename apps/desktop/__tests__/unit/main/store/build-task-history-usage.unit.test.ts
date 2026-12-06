import { expect, test, vi } from 'vitest';
import { listBuildTaskSessions } from '../../../../src/main/store/buildTaskHistory';

vi.mock('electron-store', () => ({
  default: class {
    get(key: string) {
      if (key === 'recentSessionIdsByAgent') return { main: ['s'] };
      if (key === 'sessionsById') return {
        s: {
          id: 's',
          agentId: 'main',
          execution: {},
          runs: [
            { taskId: 't', tokenUsage: { promptTokens: 55 } },
            { taskId: 't', tokenUsage: { promptTokens: 65 } },
            { taskId: 'legacy', tokenUsage: { promptTokens: 10 } },
          ],
        },
      };
      if (key === 'turns') return [
        { taskId: 't', usage: { inputTokens: 100, inputHitTokens: 80, outputTokens: 5 } },
        { taskId: 't', usage: { inputTokens: 120, inputHitTokens: 90, outputTokens: 15 } },
      ];
    }
  },
}));

test('Build history counts shared tasks once and marks older prompt-only estimates', () => {
  const { sessions } = listBuildTaskSessions({ agentId: 'main' });
  expect(sessions[0]).toMatchObject({
    tokenTotal: 250,
    cachedInputTokens: 170,
    includesEstimatedTokens: true,
  });
});
