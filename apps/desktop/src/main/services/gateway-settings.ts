import type { GatewayConfig } from '@accomplish/shared';
import { getGatewayConfig, setGatewayConfig } from '../store/gatewayConfig';
import { checkGatewayPortChange, DEFAULT_GATEWAY_PORT, gatewayPort } from './gateway-listener';
import { logGatewaySecurity } from './gateway-security';
import { disableTailscaleFunnel, disableTailscaleServe } from './tailscale';

function validateGatewayConfig(config: GatewayConfig): GatewayConfig {
  if (!config || typeof config !== 'object') {
    throw new Error('Gateway config is required');
  }

  const tailscaleModeRaw = typeof config.tailscaleMode === 'string' ? config.tailscaleMode : 'off';
  const tailscaleMode =
    tailscaleModeRaw === 'serve' || tailscaleModeRaw === 'funnel' || tailscaleModeRaw === 'off'
      ? tailscaleModeRaw
      : 'off';

  let authModeRaw = typeof config.authMode === 'string' ? config.authMode : 'none';
  let authMode =
    authModeRaw === 'token' || authModeRaw === 'password' || authModeRaw === 'none'
      ? authModeRaw
      : 'none';

  let allowTailscale = config.allowTailscale !== false;
  const tailscaleResetOnExit = Boolean(config.tailscaleResetOnExit);

  if (tailscaleMode !== 'off' && authMode === 'none') {
    authMode = tailscaleMode === 'funnel' ? 'password' : 'token';
  }
  if (tailscaleMode === 'funnel') {
    authMode = 'password';
    allowTailscale = false;
  }
  if (authMode === 'password') {
    allowTailscale = false;
  }

  const saved = getGatewayConfig();
  const port = saved.port ?? DEFAULT_GATEWAY_PORT;
  if (config.port !== undefined) {
    checkGatewayPortChange(config.port, port, saved.tailscaleMode !== 'off' || tailscaleMode !== 'off');
  }
  if (tailscaleMode !== 'off' && (config.port ?? port) !== gatewayPort()) {
    throw Error('Restart OpenDeskMate to apply the new port before enabling Tailscale.');
  }
  return {
    ...(config.port !== undefined && { port: config.port }),
    authMode,
    allowTailscale,
    tailscaleMode,
    tailscaleResetOnExit,
    ...(typeof config.enableTaskGrouping === 'boolean' && { enableTaskGrouping: config.enableTaskGrouping }),
    recordConnectorDiscovery: config.recordConnectorDiscovery !== false,
  };
}

// A port save, credential refresh or a second change must wait for an in-flight
// sharing change, including the confirmation of the old route's removal.
let pending = Promise.resolve();
export function queueGatewayUpdate<T>(work: () => Promise<T>): Promise<T> {
  const operation = pending.then(work);
  pending = operation.then(() => undefined, () => undefined);
  return operation;
}

export function updateGatewayConfig(
  config: GatewayConfig,
  onDisconnected: () => void,
  apply: () => Promise<void>
) {
  return queueGatewayUpdate(async () => {
    const next = validateGatewayConfig(config);
    const previous = getGatewayConfig();
    if (previous.tailscaleMode !== 'off' && previous.tailscaleMode !== next.tailscaleMode) {
      // Keep the existing authentication policy and port lock until Tailscale
      // confirms the previous connection is gone, including after a restart.
      try {
        if (previous.tailscaleMode === 'serve') await disableTailscaleServe(gatewayPort());
        else await disableTailscaleFunnel(gatewayPort());
      } catch {
        logGatewaySecurity('sharingFailure');
        throw Error('Could not confirm Tailscale was disconnected. Your previous access settings are still in place. Check Tailscale on this PC and try again.');
      }
      onDisconnected();
    }
    const updated = setGatewayConfig(next);
    logGatewaySecurity(updated.port === previous.port ? 'configuration' : 'port');
    await apply();
    return updated;
  });
}
