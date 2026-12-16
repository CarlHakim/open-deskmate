import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

type Scope = { agentId?: string; buildBudgetScopeId?: string; buildRequestId?: string };
let sequence = 0;

export function steeringDirectory(taskId: string, scope: Scope): string {
  // The original request (including tasks saved by older installations) uses the legacy key.
  const identity = [scope.agentId, scope.buildBudgetScopeId ?? taskId, taskId];
  if (scope.buildRequestId) identity.push(scope.buildRequestId);
  const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return path.join(app.getPath('userData'), 'build-steering', key);
}

export function queueBuildCorrection(directory: string, text: string): string {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const id = 'msg_' + (BigInt(Date.now()) * 4096n + BigInt(sequence++ % 4096)).toString(16).padStart(12, '0')
    + randomUUID().replaceAll('-', '').slice(0, 12);
  const destination = path.join(directory, id + '.json');
  fs.writeFileSync(destination + '.tmp', JSON.stringify({ id, text }), { mode: 0o600, flag: 'wx', flush: true });
  fs.renameSync(destination + '.tmp', destination);
  return id;
}

export function pendingBuildCorrections(directory: string): { id: string; text: string }[] {
  if (!fs.existsSync(directory)) return [];
  const pending: { id: string; text: string }[] = [];
  for (const name of fs.readdirSync(directory).filter(name => /^msg_[0-9a-f]+\.json$/.test(name)).sort()) {
    try { pending.push(JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))); }
    catch (error) {
      // The runner may have just acknowledged this correction.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return pending;
}
