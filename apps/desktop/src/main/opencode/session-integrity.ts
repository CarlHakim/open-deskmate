import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import type { TaskConfig, TaskMessage, TaskResult } from '@accomplish/shared';
import { isObservationTool } from './tool-outcome';
import { DatabaseSync } from 'node:sqlite';

export interface OpenCodeSessionIntegrityResult {
  healthy: boolean;
  issues: string[];
}

// Remember only filesystem metadata for JSON objects we've validated in this process.
const MAX_VALIDATED_FILES = 16384;
// Some filesystems give multiple quick writes the same change timestamp.
const TIMESTAMP_SETTLE_NS = 2_000_000_000n;
const validatedFiles = new Map<string, string>();

function fileSignature(stat: fs.BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function getOpenCodeStorageRoot(): string {
  return path.join(app.getPath('home'), '.local', 'share', 'opencode', 'storage');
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

export function inspectOpenCodeSessionIntegrity(sessionId: string): OpenCodeSessionIntegrityResult {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) {
    return { healthy: true, issues: [] };
  }

  const storageRoot = getOpenCodeStorageRoot();
  if (!/^[\w.-]{1,128}$/.test(normalizedSessionId) || ['.', '..'].includes(normalizedSessionId)) {
    return { healthy: false, issues: ['Invalid saved session identity.'] };
  }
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
  const file = path.join(path.dirname(storageRoot), 'opencode.db');
  if (fs.existsSync(file)) {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      for (const table of ['message', 'part']) {
        const invalid = db.prepare('SELECT 1 FROM ' + table + " WHERE session_id = ? AND CASE WHEN json_valid(data) THEN json_type(data) != 'object' ELSE 1 END LIMIT 1").get(normalizedSessionId);
        if (invalid) issues.push('The saved session contains an invalid ' + table + ' record.');
      }
      if (db.prepare('SELECT 1 FROM part p LEFT JOIN message m ON m.id=p.message_id AND m.session_id=p.session_id WHERE p.session_id=? AND m.id IS NULL LIMIT 1').get(normalizedSessionId)) {
        issues.push('The saved session contains a tool or message part without its parent.');
      }
    } catch { issues.push('The saved session database could not be read.'); }
    finally { db?.close(); }
  }

  return {
    healthy: issues.length === 0,
    issues,
  };
}

export function buildOpenCodeSessionResetMessage(issues: string[]): string {
  const firstIssue = issues[0] || 'corrupt OpenCode session data';
  return `Recovered from a corrupt OpenCode session by starting a fresh agent session. Cause: ${firstIssue}.`;
}

/** Reconstruct only tool names and confirmations from the app's separate task history. */
export function guardCorruptSessionRecovery(config: TaskConfig, sessionId: string, issues: string[],
  history: { messages?: TaskMessage[]; result?: TaskResult } | undefined, userInstruction: string, interactive: boolean): void {
  if (!issues.length) return;
  const calls = new Map<string, string>();
  let latest: NonNullable<TaskResult['recoveryHold']> | undefined;
  for (const message of history?.messages ?? []) {
    if (message.type !== 'tool' && !message.toolExecution) continue;
    const execution = message.toolExecution;
    const callId = execution?.callId;
    const name = message.toolName === 'tool_result' && callId ? calls.get(callId) : message.toolName;
    if (callId && name) calls.set(callId, name);
    if (name && isObservationTool(name)) continue;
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
