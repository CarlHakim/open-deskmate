import Store from 'electron-store';
import { DEFAULT_GATEWAY_PORT, validGatewayPort } from '../services/gateway-listener';
import type { GatewayConfig, GatewayAuthMode, GatewayTailscaleMode } from '@accomplish/shared';

interface GatewayConfigSchema {
  port: number;
  authMode: GatewayAuthMode;
  allowTailscale: boolean;
  tailscaleMode: GatewayTailscaleMode;
  tailscaleResetOnExit: boolean;
  enableTaskGrouping: boolean;
  recordConnectorDiscovery: boolean;
}

const gatewayConfigStore = new Store<GatewayConfigSchema>({
  name: 'gateway-config',
  defaults: {
    port: DEFAULT_GATEWAY_PORT,
    authMode: 'none',
    allowTailscale: true,
    tailscaleMode: 'off',
    tailscaleResetOnExit: false,
    enableTaskGrouping: true,
    recordConnectorDiscovery: true,
  },
});

export function getGatewayConfig(): GatewayConfig {
  const port = gatewayConfigStore.get('port');
  return {
    port: validGatewayPort(port) ? port : DEFAULT_GATEWAY_PORT,
    authMode: gatewayConfigStore.get('authMode'),
    allowTailscale: gatewayConfigStore.get('allowTailscale'),
    tailscaleMode: gatewayConfigStore.get('tailscaleMode'),
    tailscaleResetOnExit: gatewayConfigStore.get('tailscaleResetOnExit'),
    enableTaskGrouping: gatewayConfigStore.get('enableTaskGrouping'),
    recordConnectorDiscovery: gatewayConfigStore.get('recordConnectorDiscovery'),
  };
}

export function setGatewayConfig(config: GatewayConfig): GatewayConfig {
  if (config.port !== undefined) {
    if (!validGatewayPort(config.port)) throw Error('Invalid gateway port');
    gatewayConfigStore.set('port', config.port);
  }
  gatewayConfigStore.set('authMode', config.authMode);
  gatewayConfigStore.set('allowTailscale', config.allowTailscale);
  gatewayConfigStore.set('tailscaleMode', config.tailscaleMode);
  gatewayConfigStore.set('tailscaleResetOnExit', config.tailscaleResetOnExit);
  if (config.enableTaskGrouping !== undefined) {
    gatewayConfigStore.set('enableTaskGrouping', config.enableTaskGrouping);
  }
  if (config.recordConnectorDiscovery !== undefined) {
    gatewayConfigStore.set('recordConnectorDiscovery', config.recordConnectorDiscovery);
  }
  return getGatewayConfig();
}
