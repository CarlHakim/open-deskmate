// The saved port may differ from the live one until the next restart. OAuth,
// Tailscale and all generated URLs must use the live listener.
export const DEFAULT_GATEWAY_PORT = 18888;
let port = DEFAULT_GATEWAY_PORT;
let host: string | undefined;
let listening = false;
let listenerError: string | undefined;

export function validGatewayPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

export function checkGatewayPortChange(next: number, current: number, sharing: boolean) {
  if (!validGatewayPort(next)) throw Error('Enter a whole port number from 1024 to 65535.');
  if (next !== current && sharing)
    throw Error('Turn off Tailscale sharing before changing the port, then restart before enabling it again.');
}

export function listenerStarting(requestedPort: number, address: string) {
  port = requestedPort;
  host = address;
  listenerError = undefined;
  listening = false;
}

export function listenerReady(boundPort: number) {
  port = boundPort;
  listenerError = undefined;
  listening = true;
}

export function listenerStopped(code?: string) {
  listening = false;
  if (code) listenerError = code === 'EADDRINUSE'
    ? 'Another program is using this port. Close it or choose another port and restart OpenDeskMate.'
    : 'OpenDeskMate could not start the gateway. Check the bind address and port, then restart.';
}

export const gatewayPort = () => port;
export const listenerStatus = () => ({ listening, bindHost: host, listenerError });
