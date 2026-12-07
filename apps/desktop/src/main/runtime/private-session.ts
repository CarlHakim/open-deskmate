import { app } from 'electron';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import path from 'node:path';

const directories = new Map<string, string>();
const events = new EventEmitter();

export function onPrivateSessionForgotten(listener: (taskId: string) => void): void {
  events.on('forget', listener);
}

export function cleanAbandonedPrivateSessions(): void {
  const root = path.join(app.getPath('userData'), 'incognito-runtime');
  if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return;
  const active = new Set(directories.values());
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^session-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const directory = path.join(root, entry.name);
    if (active.has(directory)) continue;
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch {
      // Another process may still be releasing an old database handle.
      console.warn('[Incognito] A temporary session is still in use. Cleanup will retry on the next launch.');
    }
  }
}

export function privateSessionDirectory(taskId: string): string {
  const existing = directories.get(taskId);
  if (existing) return existing;
  const root = path.join(app.getPath('userData'), 'incognito-runtime');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const directory = fs.mkdtempSync(path.join(root, 'session-'));
  directories.set(taskId, directory);
  return directory;
}

export function privateSessionEnvironment(taskId: string): NodeJS.ProcessEnv {
  const root = privateSessionDirectory(taskId);
  return {
    XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_DATA_HOME: path.join(root, 'data'),
    XDG_STATE_HOME: path.join(root, 'state'),
    OPENCODE_DB: path.join(root, 'opencode.db'),
    OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
    OPENCODE_DISABLE_CLAUDE_CODE: 'true',
    OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    OPENCODE_DISABLE_AUTOUPDATE: 'true',
  };
}

export function privateSessionLog(taskId: string): string {
  return path.join(privateSessionDirectory(taskId), 'conversation.jsonl');
}

/** A private continuation may read only the already registered transcript for its own task. */
export function allowedSessionLog(mode: 'normal' | 'incognito' | undefined, taskId?: string, file?: string): string | undefined {
  if (mode !== 'incognito' || !file) return file;
  const directory = taskId && directories.get(taskId);
  if (!directory || path.relative(path.join(directory, 'conversation.jsonl'), file)) return;
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1 || path.relative(file, fs.realpathSync(file)))) return;
  return file;
}

export function forgetPrivateSession(taskId: string): void {
  events.emit('forget', taskId);
  const directory = directories.get(taskId);
  if (!directory) return;
  directories.delete(taskId);
  // Windows can briefly retain an open native DB handle. Clean leftovers on next startup.
  try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* Retry next launch. */ }
}

export function closePrivateSessions(): void {
  for (const taskId of directories.keys()) forgetPrivateSession(taskId);
}
