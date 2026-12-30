import { listStoredAuditEvents, recordAuditEvent } from '../store/auditEvents';

// Keep paths, request bodies, remote identifiers and credentials out of the audit log.
const events = {
  configuration: 'Gateway access settings changed',
  bind: 'Network bind address changed',
  port: 'Gateway port changed',
  token: 'API access token saved or replaced',
  tokenRemoved: 'API access token removed',
  password: 'Gateway password saved or replaced',
  passwordRemoved: 'Gateway password removed',
  blocked: 'Gateway request denied',
  blockedWeb: 'Web request denied',
  blockedSocket: 'Gateway socket connection denied',
  listenerFailure: 'Gateway failed to start',
  sharingFailure: 'Tailscale sharing failed',
} as const;
type Action = keyof typeof events;
const source = 'gateway-security';
const lastDenied = new Map<Action, number>();

export function logGatewaySecurity(action: Action) {
  const denied = action.startsWith('blocked');
  if (denied) {
    const now = Date.now();
    const last = lastDenied.get(action);
    if (last !== undefined && now >= last && now - last < 60_000) return;
    lastDenied.set(action, now);
  }
  try {
    recordAuditEvent({
      category: 'settings', source, action, title: events[action],
      status: denied ? 'warning' : action.endsWith('Failure') ? 'error' : 'success',
    });
  } catch {
    // An unavailable audit store must not change any access decision.
    console.warn('[Gateway] Unable to record security event.');
  }
}

export function getGatewaySecurityEvents() {
  try {
    return listStoredAuditEvents()
      .filter(event => event.source === source && Object.hasOwn(events, event.action))
      .slice(0, 100)
      .map(({ id, timestamp, action, status }) => ({ id, timestamp, title: events[action as Action], status }));
  } catch {
    return undefined;
  }
}
