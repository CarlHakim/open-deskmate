import { createHash } from 'node:crypto';
import path from 'node:path';
import { app } from 'electron';
import { webRequestType, type WebRequest, type WebDevice } from '@shared/types/desk-web';
import { webChanged, onDeviceClosed } from './events';
import { registry } from './registry';
import { stringField } from './context';
import { contextFor } from './workspaces';

type Receipt = { deviceId: string; digest: string; value: Promise<unknown>; until: number };
const recent = new Map<string, Receipt>();
let closeTools: ((id: string) => void) | undefined;
onDeviceClosed((id) => {
  for (const [k, v] of recent) if (v.deviceId === id) recent.delete(k);
  closeTools?.(id);
});

// Only opaque receipts go to disk. A PC restart must not replay a possibly successful operation.
async function openLedger() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(app.getPath('userData'), 'web-actions.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS actions (device TEXT, id TEXT, stamp INTEGER, PRIMARY KEY (device,id))');
  db.prepare('DELETE FROM actions WHERE stamp < ?').run(Date.now() - 1000 * 60 * 60 * 24 * 91);
  const statement = db.prepare('INSERT OR IGNORE INTO actions VALUES (?, ?, ?)');
  return (device: string, id: string) => statement.run(device, id, Date.now()).changes === 1;
}
let ledger: ReturnType<typeof openLedger> | undefined;
export class ActionConflict extends Error {}

// Never dispatch from a receipt lookup. In particular a browser recovering
// after offline use must not cause a request that didn't reach this PC to run.
export async function actionResult(deviceId: string, id: string) {
  const key = deviceId + ':' + id;
  const item = recent.get(key);
  if (!item || item.until <= Date.now()) {
    recent.delete(key);
    throw new ActionConflict(
      'No recent result is available. Check the task or project on the PC before trying again.'
    );
  }
  const value = await item.value;
  if (recent.get(key) !== item) throw new ActionConflict('Access or history changed. Check the PC.');
  return value;
}
export function once(deviceId: string, id: string, digest: string, run: () => Promise<unknown>): Promise<unknown> {
  const key = deviceId + ':' + id;
  const now = Date.now();
  for (const [k, v] of recent) if (v.until < now) recent.delete(k);
  const prior = recent.get(key);
  if (prior) {
    if (prior.digest !== digest) throw new ActionConflict('That action has already been used.');
    return prior.value;
  }
  const value = Promise.resolve().then(run);
  recent.set(key, { deviceId, digest, value, until: now + 5 * 60000 });
  if (recent.size > 1024) recent.delete(recent.keys().next().value!);
  return value;
}

export async function dispatch(device: WebDevice, request: WebRequest) {
  const op = stringField(request.op, 64);
  if (!/^[A-Za-z]+(?:\.[A-Za-z]+)?$/.test(op)) throw new Error('Invalid operation.');
  const input = request.input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid fields.');
  const ctx = contextFor(device);
  const run = async () => {
    ctx.require();
    if (op === 'action.result') return actionResult(device.deviceId, stringField(input.actionId, 50));
    if (op === 'search') {
      const { search } = await import('./search');
      return search(ctx, input);
    }
    if (op.startsWith('memory.')) {
      const { memory } = await import('./memory');
      return memory(ctx, op.slice(7), input);
    }
    if (
      [
        'work.create',
        'work.read',
        'work.update',
        'work.budget',
        'work.assignees',
        'work.manage',
        'work.change',
        'work.list',
      ].includes(op)
    ) {
      const { workboard } = await import('./workboard');
      return workboard(ctx, op, input);
    }
    if (op === 'assist.automation') {
      const { assistance } = await import('./assistance');
      return assistance(ctx, input);
    }
    if (op.startsWith('scope.')) {
      const { scopeAction } = await import('./scope-reviews');
      return scopeAction(ctx, op, input);
    }
    if (op.startsWith('queue.')) {
      const { queueAction } = await import('./queue');
      return queueAction(ctx, op, input);
    }
    if (op === 'delivery.targets' || op === 'delivery.send') {
      const { delivery } = await import('./delivery');
      return delivery(ctx, op, input);
    }
    if (op.startsWith('task.')) {
      const { tasks } = await import('./tasks');
      ctx.require();
      return tasks(ctx, op.slice(5), input);
    }
    if (op.startsWith('tools.')) {
      const module = await import('./tools');
      ctx.require();
      closeTools = module.closeWebTools;
      return module.tools(ctx, op.slice(6), input);
    }
    const { content } = await import('./content');
    ctx.require();
    return content(ctx, op, input);
  };
  const kind = webRequestType(op);
  if (kind === 'query') return run();
  const id = stringField(request.id, 50);
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid action ID.');
  const digest = createHash('sha256')
    .update(op + '\0' + JSON.stringify(input))
    .digest('hex');
  return once(device.deviceId, id, digest, async () => {
    if (kind !== 'ephemeral') {
      const reserve = await (ledger ??= openLedger());
      ctx.require();
      if (!reserve(device.deviceId, id))
        throw new ActionConflict('Already received on the PC. Review the current state before trying again.');
      if (op !== 'saveDraft' && op !== 'upload') registry().audit(device.name, op);
    }
    const result = await run();
    if (kind !== 'ephemeral' && !op.startsWith('tools.') && op !== 'upload') webChanged();
    return result;
  });
}
