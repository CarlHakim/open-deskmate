import type {
  AppConnectorActivity,
  AppConnectorRuntimeStatus,
  AppConnectorRuntimeTestResult,
} from '@accomplish/shared';

// Session-only. Never store prompts, account names, provider responses or arguments.
const activity = new Map<string, AppConnectorActivity[]>();
const checks = new Map<string, { at: string; ok: boolean }>();
const generation = new Map<string, number>();
export function credentialVersion(key: string) {
  return generation.get(key) ?? 0;
}
export function invalidateConnection(key: string, removeHistory = false) {
  checks.delete(key);
  generation.set(key, credentialVersion(key) + 1);
  if (removeHistory) activity.delete(key);
}
export function recentActions(key: string) {
  return activity.get(key) ?? [];
}
export function recordAction(key: string, event: AppConnectorActivity) {
  activity.set(key, [event, ...recentActions(key).slice(0, 49)]);
}
export function recordConnectionTest(result: AppConnectorRuntimeTestResult, webhookDelivered = false) {
  if (!result.runtimeKey) return;
  // A local settings check says nothing about reachability. Preserve any recent delivery evidence.
  if (result.ok && result.connectorId === 'email-triggers' && !webhookDelivered) return;
  checks.set(result.runtimeKey, { at: new Date().toISOString(), ok: result.ok });
}
export function withConnectionHealth(status: AppConnectorRuntimeStatus): AppConnectorRuntimeStatus {
  const check = checks.get(status.runtimeKey ?? '');
  const fresh = check && Date.now() - Date.parse(check.at) < 30 * 60_000;
  const health = !status.running
    ? (status.health ?? 'disabled')
    : !fresh
      ? 'unverified'
      : !check.ok
        ? 'failed'
        : 'verified';
  return {
    ...status,
    health,
    lastCheckAt: check?.at,
    lastError: health === 'failed' ? 'Connection test failed. Check access and test again.' : undefined,
  };
}
