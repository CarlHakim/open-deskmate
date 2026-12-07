import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { readLastChatReply } from '@main/opencode/last-chat-reply';

it('reads only a completed answer to this turn/session and defers unsupported schemas to export', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'deskmate-chat-recovery-'));
  const file = path.join(dir, 'fixture.db');
  const db = new DatabaseSync(file);
  try {
    expect(readLastChatReply(file, 'regular', 20)).toBeUndefined();
    db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT); CREATE TABLE part (id TEXT, session_id TEXT, message_id TEXT, data TEXT)');
    const message = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?)');
    const part = db.prepare('INSERT INTO part VALUES (?, ?, ?, ?)');
    function turn(scope: string, time: number, done: boolean) {
      const user = 'user' + time;
      const reply = 'reply' + time;
      message.run(user, scope, time, JSON.stringify({ role: 'user', time: { created: time } }));
      message.run(reply, scope, time + 1, JSON.stringify({ role: 'assistant', parentID: user, time: { created: time + 1 } }));
      part.run('a', scope, reply, JSON.stringify({ type: 'text', text: scope + time }));
      part.run('b', scope, reply, JSON.stringify({ type: 'step-finish', reason: done ? 'stop' : 'tool_use' }));
    }
    turn('regular', 10, true);
    turn('private', 22, true);
    expect(readLastChatReply(file, 'regular', 20)).toBeUndefined();
    turn('regular', 24, true);
    expect(readLastChatReply(file, 'regular', 20)?.[1].parts?.[0].text).toBe('regular24');
    turn('regular', 26, false);
    expect(readLastChatReply(file, 'regular', 20)).toBeUndefined();
    expect(readLastChatReply(path.join(dir, 'other.db'), 'private', 20)).toBeUndefined();
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
