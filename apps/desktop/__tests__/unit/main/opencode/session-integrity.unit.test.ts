import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inspectOpenCodeSessionIntegrity, guardCorruptSessionRecovery } from '@main/opencode/session-integrity';
import type { TaskConfig, TaskMessage } from '@accomplish/shared';
import { DatabaseSync } from 'node:sqlite';

const fixture = vi.hoisted(() => ({ home: '' }));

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
  fixture.home = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeskmate-integrity-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(fixture.home, { recursive: true, force: true });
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
