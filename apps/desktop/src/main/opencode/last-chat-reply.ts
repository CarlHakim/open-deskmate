import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import type { OpenCodeStepFinishMessage } from '@accomplish/shared';

export type ExportedMessage = {
  info?: { id?: string; sessionID?: string; role?: string; parentID?: string; time?: { created?: number; completed?: number } };
  parts?: { id?: string; type?: string; tool?: string; text?: string; reason?: string; tokens?: OpenCodeStepFinishMessage['part']['tokens']; cost?: number }[];
};

/** Recover only the latest finished answer to this invocation's user turn from the pinned CLI. */
export function readLastChatReply(file: string, sessionId: string, startedAt: number): ExportedMessage[] | undefined {
  if (!startedAt || !fs.existsSync(file)) return;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const user = db.prepare(`SELECT id, data FROM message WHERE session_id = ? AND time_created >= ?
      AND json_extract(data, '$.role') = 'user' ORDER BY time_created DESC, id DESC LIMIT 1`).get(sessionId, startedAt);
    if (!user || typeof user.id !== 'string') return;
    const reply = db.prepare(`SELECT id, data FROM message WHERE session_id = ? AND time_created >= ?
      AND json_extract(data, '$.role') = 'assistant' AND json_extract(data, '$.parentID') = ?
      ORDER BY time_created DESC, id DESC LIMIT 1`).get(sessionId, startedAt, user.id);
    if (!reply || typeof reply.id !== 'string') return;
    const parts = db.prepare(`SELECT id, data FROM part WHERE session_id = ? AND message_id = ?
      AND json_extract(data, '$.type') IN ('text','step-finish') ORDER BY id`).all(sessionId, reply.id)
      .map(row => ({ ...JSON.parse(String(row.data)), id: row.id }));
    const finish = [...parts].reverse().find(part => part.type === 'step-finish');
    if (!['stop', 'end_turn'].includes(finish?.reason) || !parts.some(part => part.type === 'text' && part.text?.trim())) return;
    return [{ info: { ...JSON.parse(String(user.data)), id: user.id } }, { info: { ...JSON.parse(String(reply.data)), id: reply.id }, parts }];
  } catch {
    // Older, locked or migrated databases can still be read through the CLI export command.
    return;
  } finally { db?.close(); }
}
