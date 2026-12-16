import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { needsHistoryReplay, inspectOpenCodeSessionIntegrity, guardCorruptSessionRecovery, prepareRunnerSession } from '@main/opencode/session-integrity';
import type { TaskConfig, TaskMessage } from '@accomplish/shared';
import { DatabaseSync } from 'node:sqlite';
import { runnerDatabase } from '@main/opencode/runner-storage';

const fixture = vi.hoisted(() => ({ home: '' }));

it('retains the saved receipt identity only when replacing the same desktop Build task', () => {
  const saved = { id: 'desktop-task', sessionId: 'native-old', agentId: 'builder' };
  const config: TaskConfig = { taskId: saved.id, sessionId: saved.sessionId, buildMode: true, prompt: 'Continue' };
  prepareRunnerSession(config, saved, false);
  expect(config.sessionId).toBe(saved.sessionId);
  expect(config.buildRecoveryFromSessionId).toBeUndefined();
  for (const reset of [true, false]) {
    expect(() => prepareRunnerSession({ ...config, sessionId: 'another-native' }, saved, reset)).toThrow('another runner session');
    expect(() => prepareRunnerSession({ ...config, agentId: 'different-agent' }, saved, reset)).toThrow('original agent');
  }
  for (const separate of [{ ...config, buildMode: false }, { ...config, taskId: 'new-desktop-task' }]) {
    prepareRunnerSession(separate, saved, true);
    expect(separate.sessionId).toBeUndefined();
    expect(separate.buildRecoveryFromSessionId).toBeUndefined();
  }
  prepareRunnerSession(config, saved, true);
  expect(config.sessionId).toBeUndefined();
  expect(config.buildRecoveryFromSessionId).toBe(saved.sessionId);
});

it('holds a damaged session with an ambiguous side effect until its exact last action is reviewed by the user', () => {
  const config: TaskConfig = { prompt: 'Continue', buildMode: true };
  const tool: TaskMessage = { id: 'm1', type: 'tool', content: 'Using tool: deliver', toolName: 'deliver',
    toolExecution: { status: 'started', callId: 'inv-1' }, timestamp: 'now' };
  const history = { messages: [tool] };
  const review = 'I reviewed the previous actions. Finish the report only.';
  guardCorruptSessionRecovery(config, 'runner', ['part file is empty'], history, review, true);
  expect(config.recoveryHold).toMatchObject({ lastMessageId: 'm1', action: 'deliver', outcome: 'started' });
  const paused = { ...history, result: { status: 'interrupted' as const, recoveryHold: config.recoveryHold } };
  const automatic = { prompt: 'Wake up' } as TaskConfig;
  guardCorruptSessionRecovery(automatic, 'runner', ['part file is empty'], paused, review, false);
  expect(automatic.recoveryHold).toBeDefined();
  const approved: TaskConfig = { prompt: review };
  guardCorruptSessionRecovery(approved, 'runner', ['part file is empty'], paused, review, true);
  expect(approved.recoveryHold).toBeUndefined();
  expect(approved.systemPromptAppend).toContain('Inspect current state before any write');
});
vi.mock('electron', () => ({ app: { getPath: () => fixture.home } }));

it('checks current-format SQLite records for the requested session only', () => {
  const directory = path.join(fixture.home, '.local', 'share', 'opencode');
  fs.mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(path.join(directory, 'opencode.db'));
  try {
    db.exec("CREATE TABLE message (id, session_id, data); CREATE TABLE part (message_id, session_id, data); INSERT INTO message VALUES ('m1','bad','{'); INSERT INTO part VALUES ('missing','bad','{}');");
    expect(inspectOpenCodeSessionIntegrity('good').healthy).toBe(true);
    expect(inspectOpenCodeSessionIntegrity('bad').issues).toEqual([
      expect.stringContaining('invalid message'), expect.stringContaining('without its parent'),
    ]);
  } finally { db.close(); }
});

function writeFixture(relativePath: string, contents = '{}'): string {
  const file = path.join(fixture.home, '.local', 'share', 'opencode', 'storage', relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

beforeEach(() => {
  vi.stubEnv('OPENCODE_DB', undefined);
  vi.stubEnv('XDG_DATA_HOME', undefined);
  fixture.home = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeskmate-integrity-'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(fixture.home, { recursive: true, force: true });
});

function createRunner(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE session_v2 (id TEXT PRIMARY KEY);
    CREATE TABLE session_message (id TEXT, session_id TEXT, data TEXT);
    CREATE TABLE session_part (message_id TEXT, session_id TEXT, data TEXT);
    INSERT INTO session_v2 VALUES ('chat');
    INSERT INTO session_message VALUES ('m1', 'chat', '{}');
    INSERT INTO session_part VALUES ('m1', 'chat', '{}');
  `);
  return db;
}

it.each(['chatgpt-plan', 'google-ai-plan'])('checks only the %s profile, even with a broken global database', provider => {
  const wrong = path.join(fixture.home, 'broken.db');
  fs.writeFileSync(wrong, 'not a sqlite database');
  vi.stubEnv('OPENCODE_DB', wrong);
  const file = path.join(fixture.home, 'subscription-runtime', provider, 'data', 'opencode', 'opencode.db');
  const db = createRunner(file);
  try {
    expect(inspectOpenCodeSessionIntegrity('chat', 'openai').healthy).toBe(false);
    expect(inspectOpenCodeSessionIntegrity('chat', provider)).toMatchObject({ healthy: true, replayHistory: false });
    expect(inspectOpenCodeSessionIntegrity('another-profile', provider)).toMatchObject({ healthy: true, replayHistory: true });
    db.exec("UPDATE session_part SET data = '[]'");
    expect(inspectOpenCodeSessionIntegrity('chat', provider).issues).toEqual([expect.stringContaining('invalid session_part')]);
  } finally { db.close(); }
});

it('retains the session on a transient exclusive lock and ignores obsolete JSON for a valid v2 turn', () => {
  const db = createRunner(runnerDatabase());
  writeFixture('message/chat/stale.json', '{');
  try {
    db.exec('BEGIN EXCLUSIVE');
    expect(inspectOpenCodeSessionIntegrity('chat')).toMatchObject({ healthy: true, replayHistory: false });
    db.exec('ROLLBACK');
    expect(inspectOpenCodeSessionIntegrity('chat')).toMatchObject({ healthy: true, replayHistory: false });
  } finally { db.close(); }
});

it('uses the runner data home and relative database override and tolerates a schema in transition', () => {
  vi.stubEnv('XDG_DATA_HOME', path.join(fixture.home, 'data'));
  expect(runnerDatabase()).toBe(path.join(fixture.home, 'data', 'opencode', 'opencode.db'));
  vi.stubEnv('OPENCODE_DB', 'alternate.db');
  const db = new DatabaseSync(path.join(fixture.home, 'alternate.db'));
  try {
    db.exec('CREATE TABLE session_message (new_session_id TEXT)');
    expect(inspectOpenCodeSessionIntegrity('chat', 'openai', fixture.home)).toMatchObject({ healthy: true, replayHistory: false });
  } finally { db.close(); }
});

it('replays 1.x history until the session is present in the new database', () => {
  const file = path.join(fixture.home, 'opencode.db');
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE message(session_id TEXT); INSERT INTO message VALUES ('old');");
    expect(needsHistoryReplay(file, 'old')).toBe(true);
    db.exec("CREATE TABLE session_message(session_id TEXT); INSERT INTO session_message VALUES ('old');");
    expect(needsHistoryReplay(file, 'old')).toBe(false);
  } finally { db.close(); }
});

it('reuses successful validations and still discovers new messages, parts and metadata', () => {
  writeFixture('message/chat/one.json');
  writeFixture('part/one/text.json');
  writeFixture('session/project/chat.json');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
  const read = vi.spyOn(fs, 'readFileSync');

  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);
  expect(read).toHaveBeenCalledTimes(3);
  read.mockClear();
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);
  expect(read).not.toHaveBeenCalled();

  writeFixture('message/chat/two.json', '[]');
  writeFixture('part/one/extra.json', '[]');
  writeFixture('session/other/chat.json', '[]');
  const result = inspectOpenCodeSessionIntegrity('chat');
  expect(result.healthy).toBe(false);
  expect(result.issues).toHaveLength(3);
  expect(read).toHaveBeenCalledTimes(3);
  read.mockClear();
  expect(inspectOpenCodeSessionIntegrity('chat')).toEqual(result);
  expect(read).toHaveBeenCalledTimes(3);
});

it('revalidates in-place edits and replacement files with the original size and mtime', async () => {
  const file = writeFixture('message/chat/one.json');
  const timestamp = new Date('2025-01-01T00:00:00Z');
  fs.utimesSync(file, timestamp, timestamp);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);

  // Allow coarse filesystem change clocks to advance between the fixture writes.
  await new Promise(resolve => setTimeout(resolve, 30));
  fs.writeFileSync(file, '[]');
  fs.utimesSync(file, timestamp, timestamp);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(false);

  fs.writeFileSync(file, '{}');
  fs.utimesSync(file, timestamp, timestamp);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(true);

  const replacement = writeFixture('replacement.json', '!!');
  fs.utimesSync(replacement, timestamp, timestamp);
  fs.renameSync(replacement, file);
  expect(inspectOpenCodeSessionIntegrity('chat').healthy).toBe(false);
});
