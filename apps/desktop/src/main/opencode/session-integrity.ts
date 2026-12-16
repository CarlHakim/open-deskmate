import { runnerDatabase } from './runner-storage';
import fs from 'fs';
import path from 'path';
import type { TaskConfig, TaskMessage, TaskResult } from '@accomplish/shared';
import { isObservationTool } from './tool-outcome';
import { DatabaseSync } from 'node:sqlite';

export interface OpenCodeSessionIntegrityResult {
  healthy: boolean;
  issues: string[];
  replayHistory?: boolean;
}

// Remember only filesystem metadata for JSON objects we've validated in this process.
const MAX_VALIDATED_FILES = 16384;
// Some filesystems give multiple quick writes the same change timestamp.
const TIMESTAMP_SETTLE_NS = 2_000_000_000n;
const validatedFiles = new Map<string, string>();

function fileSignature(stat: fs.BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function listJsonFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
      .map((entry) => path.join(dirPath, entry.name));
  } catch {
    return [];
  }
}

function validateJsonFile(filePath: string, label: string, issues: string[]): void {
  if (issues.length >= 12) return;
  try {
    const stat = fs.lstatSync(filePath, { bigint: true });
    if (!stat.isFile() || stat.size > 16n * 1024n * 1024n) { issues.push(label + ' is not a supported session record'); return; }
    const signature = fileSignature(stat);
    if (validatedFiles.get(filePath) === signature) return;
    validatedFiles.delete(filePath);
    if (stat.size === 0n) {
      issues.push(`${label} is empty`);
      return;
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) {
      issues.push(`${label} has no JSON content`);
      return;
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      issues.push(`${label} is not a JSON object`);
      return;
    }

    // Cache only stable reads with usable file identity and change timestamps.
    const settled = stat.ino !== 0n && stat.ctimeNs > 0n
      && BigInt(Date.now()) * 1_000_000n - stat.ctimeNs > TIMESTAMP_SETTLE_NS;
    if (settled && signature === fileSignature(fs.statSync(filePath, { bigint: true }))) {
      if (validatedFiles.size >= MAX_VALIDATED_FILES) {
        const oldest = validatedFiles.keys().next();
        if (!oldest.done) validatedFiles.delete(oldest.value);
      }
      validatedFiles.set(filePath, signature);
    }
  } catch {
    issues.push(`${label} failed to parse as a saved record`);
  }
}

function inspectMessageParts(storageRoot: string, messageId: string, issues: string[]): void {
  const partDir = path.join(storageRoot, 'part', messageId);
  for (const filePath of listJsonFiles(partDir)) {
    validateJsonFile(filePath, `part/${messageId}/${path.basename(filePath)}`, issues);
    if (issues.length >= 12) return;
  }
}

function inspectSessionMetadata(storageRoot: string, sessionId: string, issues: string[]): void {
  const sessionRoot = path.join(storageRoot, 'session');
  if (!fs.existsSync(sessionRoot)) return;

  try {
    const projectDirs = fs.readdirSync(sessionRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory());

    for (const entry of projectDirs) {
      const filePath = path.join(sessionRoot, entry.name, `${sessionId}.json`);
      if (!fs.existsSync(filePath)) continue;
      validateJsonFile(filePath, `session/${entry.name}/${sessionId}.json`, issues);
      if (issues.length >= 12) return;
    }
  } catch {
    // Ignore directory scan failures; the goal is to detect obvious corruption.
  }
}

export function inspectOpenCodeSessionIntegrity(
  sessionId: string, provider?: string, workingDirectory?: string,
): OpenCodeSessionIntegrityResult {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) {
    return { healthy: true, issues: [] };
  }

  if (!/^[\w.-]{1,128}$/.test(normalizedSessionId) || ['.', '..'].includes(normalizedSessionId)) {
    return { healthy: false, issues: ['Invalid saved session identity.'] };
  }
  const file = runnerDatabase(provider, workingDirectory);
  const state = inspectDatabase(file, normalizedSessionId);
  // A native v2 session supersedes any stale 1.x JSON files. Checking the
  // active database first also avoids walking project folders on every turn.
  if (!state.checkLegacyFiles || state.issues.length) {
    return { healthy: !state.issues.length, issues: state.issues, replayHistory: state.replayHistory };
  }
  const storageRoot = path.join(path.dirname(file), 'storage');
  const issues: string[] = [];
  const messageDir = path.join(storageRoot, 'message', normalizedSessionId);
  const messageFiles = listJsonFiles(messageDir);

  for (const filePath of messageFiles) {
    const fileName = path.basename(filePath);
    validateJsonFile(filePath, `message/${normalizedSessionId}/${fileName}`, issues);
    if (issues.length >= 12) break;
  }

  for (const filePath of messageFiles) {
    if (issues.length >= 12) break;
    const messageId = path.basename(filePath, '.json');
    inspectMessageParts(storageRoot, messageId, issues);
  }

  inspectSessionMetadata(storageRoot, normalizedSessionId, issues);
  return { healthy: !issues.length, issues, replayHistory: state.replayHistory || messageFiles.length > 0 };
}

function inspectDatabase(file: string, id: string) {
  const result = { checkLegacyFiles: true, replayHistory: false, issues: [] as string[] };
  if (!fs.existsSync(file)) return result;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec('BEGIN');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    const current = tables.has('session_message')
      && !!db.prepare('SELECT 1 FROM session_message WHERE session_id=? LIMIT 1').get(id);
    const legacy = !current && tables.has('message')
      && !!db.prepare('SELECT 1 FROM message WHERE session_id=? LIMIT 1').get(id);
    result.checkLegacyFiles = !current && !legacy;
    // Keep migrated conversations and provider switches on the desktop's
    // history path when the target runner has no native copy of this turn.
    result.replayHistory = legacy || (!current && tables.has('session_v2') && tables.has('session_message'));
    const [messages, parts] = current || (!legacy && tables.has('session_message'))
      ? ['session_message', 'session_part'] : ['message', 'part'];
    if (!tables.has(messages) || !tables.has(parts)) return result;
    for (const table of [messages, parts]) {
      const invalid = db.prepare('SELECT 1 FROM ' + table + " WHERE session_id = ? AND CASE WHEN json_valid(data) THEN json_type(data) != 'object' ELSE 1 END LIMIT 1").get(id);
      if (invalid) result.issues.push('The saved session contains an invalid ' + table + ' record.');
    }
    if (db.prepare('SELECT 1 FROM ' + parts + ' p LEFT JOIN ' + messages + ' m ON m.id=p.message_id AND m.session_id=p.session_id WHERE p.session_id=? AND m.id IS NULL LIMIT 1').get(id)) {
      result.issues.push('The saved session contains a tool or message part without its parent.');
    }
  } catch (error) {
    // SQLITE_BUSY, read-only WAL access and unfamiliar schemas are inconclusive.
    // Let OpenCode open the original ID. Only explicit corruption justifies a reset.
    const code = Number((error as { errcode?: number }).errcode) & 0xff;
    if (code === 11 || code === 26) { // SQLITE_CORRUPT / SQLITE_NOTADB
      result.issues.push('SQLite reported a malformed session database.');
    } else {
      console.warn('[OpenCode] Session inspection unavailable, retaining the runner session.', { sqliteCode: code });
      result.replayHistory = false;
      result.checkLegacyFiles = false;
    }
  } finally { db?.close(); }
  return result;
}

export function needsHistoryReplay(file: string, sessionId: string): boolean {
  return !!sessionId && inspectDatabase(file, sessionId).replayHistory;
}

/** Native conversation history can be reset. A Build task's action receipts survive that reset. */
export function prepareRunnerSession(config: TaskConfig, savedTask: { id?: string; agentId?: string; sessionId?: string } | undefined, reset: boolean): void {
  const owner = savedTask?.id && savedTask.id === config.taskId ? savedTask : undefined;
  if (config.buildMode && owner?.agentId && config.agentId && owner.agentId !== config.agentId) {
    throw new Error('Resume this Build task with its original agent so its action receipts stay available.');
  }
  const savedSession = owner?.sessionId;
  if (config.buildMode && savedSession && savedSession !== config.sessionId) {
    throw new Error('The saved Build task belongs to another runner session. Reopen the task to continue.');
  }
  if (reset) {
    if (config.buildMode && savedSession) config.buildRecoveryFromSessionId = savedSession;
    delete config.sessionId;
  }
}

export function buildOpenCodeSessionResetMessage(issues: string[]): string {
  const firstIssue = issues[0] || 'corrupt OpenCode session data';
  return `Recovered from a corrupt OpenCode session by starting a fresh agent session. Cause: ${firstIssue.replace(/[.]+$/, '')}.`;
}

/** Reconstruct only tool names and confirmations from the app's separate task history. */
export function guardCorruptSessionRecovery(config: TaskConfig, sessionId: string, issues: string[],
  history: { messages?: TaskMessage[]; result?: TaskResult } | undefined, userInstruction: string, interactive: boolean): void {
  if (!issues.length) return;
  const calls = new Map<string, {name:string; input:unknown}>();
  let latest: NonNullable<TaskResult['recoveryHold']> | undefined;
  for (const message of history?.messages ?? []) {
    if (message.type !== 'tool' && !message.toolExecution) continue;
    const execution = message.toolExecution;
    const callId = execution?.callId;
    const previousCall = callId ? calls.get(callId) : undefined;
    const name = message.toolName === 'tool_result' ? previousCall?.name : message.toolName;
    const input = message.toolInput ?? previousCall?.input;
    if (callId && name) calls.set(callId, {name, input});
    if (name && isObservationTool(name, input)) continue;
    latest = { sessionId, lastMessageId: message.id, action: (name || 'tool action').slice(0, 100),
      outcome: execution?.status ?? 'unconfirmed', cause: issues[0].slice(0, 200) };
  }
  if (!latest) return;
  const previous = history?.result?.recoveryHold;
  if (interactive && previous?.sessionId === sessionId && previous.lastMessageId === latest.lastMessageId
    && /^I reviewed the previous actions\.\s+\S/i.test(userInstruction.trim())) {
    config.systemPromptAppend = [config.systemPromptAppend, 'Recover using the approved goal and original checkpoint. The user reviewed the previous '
      + latest.action + ' action (' + latest.outcome + '). Inspect current state before any write. Do not replay a previous action.'].filter(Boolean).join('\n\n');
    return;
  }
  config.recoveryHold = latest;
}
