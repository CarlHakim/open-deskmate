import type { PermissionRequest } from '@accomplish/shared';
import { webChanged } from '../services/desk-web/events';

// Keep desktop CLI decisions local. Publishing them to the older webhook
// permission queue would also send them to unrelated messaging channels.
const cli = new Map<string, Map<string, PermissionRequest | null>>();

export function rememberDesktopRequest(taskId: string, value: unknown) {
  const request = value as PermissionRequest | undefined;
  if (!request?.id || request.taskId !== taskId || !request.type) return;
  let requests = cli.get(taskId);
  if (!requests) cli.set(taskId, (requests = new Map()));
  if (!requests.has(request.id)) requests.set(request.id, request);
  webChanged();
}

export function desktopRequests(taskId: string) {
  return [...(cli.get(taskId)?.values() || [])].filter((r): r is PermissionRequest => !!r);
}

export function claimDesktopRequest(taskId: string, requestId: string) {
  const requests = cli.get(taskId);
  if (!requests?.has(requestId)) return undefined;
  if (!requests.get(requestId)) return false;
  requests.set(requestId, null);
  webChanged();
  return true;
}

export function clearDesktopRequests(taskId: string) {
  if (cli.delete(taskId)) webChanged();
}
