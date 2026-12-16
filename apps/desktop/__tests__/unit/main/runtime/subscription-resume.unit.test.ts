import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareResumeTaskExecution } from '@main/runtime/task-resume-preparation';

const fixture = vi.hoisted(() => ({ home: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.home } }));
vi.mock('@main/services/agent-context', () => ({
  resolveSelectedModelForTask: (task: string) => task === 'desktop'
    ? { provider: 'chatgpt-plan', model: 'chatgpt-plan/gpt-5.4' } : undefined,
  composeAgentSystemPromptAppend: () => '',
}));
vi.mock('@main/store/taskHistory', () => ({}));
vi.mock('@main/runtime/agent-engine', () => ({}));
vi.mock('@main/services/memory', () => ({}));
vi.mock('@main/services/task-intent', () => ({ getRuntimeSpeedMode: () => 'balanced' }));
vi.mock('@main/services/context/prepare-payload', () => ({
  preparePayloadForSend: async () => ({ systemPromptAppend: 'history', resumeSystemPromptAppend: 'current' }),
}));

beforeEach(() => {
  fixture.home = fs.mkdtempSync(path.join(os.tmpdir(), 'odm-resume-'));
  const file = path.join(fixture.home, 'broken.db');
  fs.writeFileSync(file, 'invalid database');
  vi.stubEnv('OPENCODE_DB', file);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(fixture.home, { recursive: true, force: true });
});

it.each([false, true])('resumes ChatGPT without replaying or holding the previous action (Build %s)', async buildMode => {
  const dir = path.join(fixture.home, 'subscription-runtime', 'chatgpt-plan', 'data', 'opencode');
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'opencode.db'));
  try {
    db.exec(`CREATE TABLE session_message(id,session_id,data);
             CREATE TABLE session_part(message_id,session_id,data);
             INSERT INTO session_message VALUES ('m1','native','{}');`);
    const resume = () => prepareResumeTaskExecution({
      agentContext: { agentId: 'desk', agent: { id: 'desk', name: 'Desk', createdAt: '', updatedAt: '' } },
      validatedSessionId: 'native', taskId: 'desktop', validatedPrompt: 'continue', effectivePrompt: 'continue',
      sessionFilePath: '', existingTask: {
        id: 'desktop', agentId: 'desk', buildMode, sessionId: 'native',
        messages: [{ id: 'm', timestamp: '', type: 'tool', content: '', toolName: 'edit' }],
      },
    });
    const turn = await resume();
    expect(turn.validatedConfig.sessionId).toBe('native');
    expect(turn.validatedConfig.recoveryHold).toBeUndefined();
    expect(turn.sessionResetReason).toBeFalsy();
    db.exec("INSERT INTO session_part VALUES ('missing','native','{}')");
    const broken = await resume();
    expect(broken.validatedConfig.sessionId).toBeUndefined();
    expect(broken.validatedConfig.recoveryHold?.action).toBe('edit');
    if (buildMode) expect(broken.validatedConfig.buildRecoveryFromSessionId).toBe('native');
  } finally { db.close(); }
});
