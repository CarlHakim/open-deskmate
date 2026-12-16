import { publishMessagingRequest, forgetMessagingRequest } from './messaging-permissions';
import type { PermissionRequest, PermissionResponse } from '@accomplish/shared';
import { applyAllowAllForFileRequest, isFilePermissionRequest, resolvePermission } from '../permission-api';
import { hasActiveAgentEngineTask, sendAgentEngineTaskResponse } from '../runtime/agent-engine';

type PendingPermission = PermissionRequest & { createdAtMs: number };

const pendingPermissions = new Map<string, PendingPermission>();
const PERMISSION_TTL_MS = 5 * 60 * 1000;

function sanitizeString(input: unknown, maxLength = 1024): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function pruneExpired(): void {
  const now = Date.now();
  for (const [id, request] of pendingPermissions.entries()) {
    if (!request.createdAtMs || now - request.createdAtMs > PERMISSION_TTL_MS) {
      forgetWebPermissionRequest(id, request.taskId);
    }
  }
}

export function enqueueWebPermissionRequest(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const request = raw as PermissionRequest;
  if (!request.id || !request.taskId) return;
  const createdAt = request.createdAt || new Date().toISOString();
  pruneExpired();
  const prior = pendingPermissions.get(request.id);
  if (prior && prior.taskId !== request.taskId) return;
  pendingPermissions.set(request.id, {
    ...request,
    createdAt,
    createdAtMs: prior?.createdAtMs ?? Date.now(),
  });
  if (!prior)
    void publishMessagingRequest(request).catch(() => {
      console.warn('[Messaging] Could not deliver a decision request. Review it on the desktop.');
    });
}

export function forgetWebPermissionRequest(requestId: string, taskId: string) {
  if (pendingPermissions.get(requestId)?.taskId !== taskId) return;
  pendingPermissions.delete(requestId);
  forgetMessagingRequest(requestId, taskId);
}

export function listWebPermissionRequests(taskId?: string): PermissionRequest[] {
  pruneExpired();
  const all = Array.from(pendingPermissions.values());
  if (!taskId) return all;
  return all.filter((req) => req.taskId === taskId);
}

export async function resolveWebPermissionResponse(
  response: PermissionResponse,
): Promise<{ ok: boolean; error?: string }> {
  pruneExpired();
  const { requestId, taskId, decision } = response;
  if (!requestId || !taskId) {
    return { ok: false, error: 'requestId and taskId are required' };
  }

  const pending = pendingPermissions.get(requestId);
  if (!pending || pending.taskId !== taskId)
    return { ok: false, error: 'Permission request is no longer active for this task.' };
  forgetWebPermissionRequest(requestId, taskId);

  if (pending.type === 'file' && !isFilePermissionRequest(requestId))
    return { ok: false, error: 'File decision expired.' };
  if (isFilePermissionRequest(requestId)) {
    if (decision === 'allow_all') {
      applyAllowAllForFileRequest(requestId);
    }
    const allowed = decision === 'allow' || decision === 'allow_all';
    const resolved = resolvePermission(requestId, allowed);
    return resolved ? { ok: true } : { ok: false, error: 'file permission request not found' };
  }

  if (!hasActiveAgentEngineTask(taskId)) {
    return { ok: false, error: 'task is not active' };
  }

  if (decision === 'allow') {
    const message =
      response.selectedOptions && response.selectedOptions.length > 0
        ? response.selectedOptions.join(', ')
        : sanitizeString(response.message) || 'yes';
    await sendAgentEngineTaskResponse(taskId, message);
  } else {
    await sendAgentEngineTaskResponse(taskId, 'no');
  }

  return { ok: true };
}
