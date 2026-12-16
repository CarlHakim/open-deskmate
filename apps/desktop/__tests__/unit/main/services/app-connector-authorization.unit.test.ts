import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startAppConnectorOAuthFlow, disconnectAppConnectorOAuth, handleAppConnectorOAuthCallback } from '@main/services/app-connector-oauth';
import { invalidateConnection } from '@main/services/app-connector-activity';

const state = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(async () => true),
  open: vi.fn(async () => undefined),
  metadata: {} as Record<string, string>,
}));
vi.mock('electron', () => ({ shell: { openExternal: state.open } }));
vi.mock('@main/store/gatewayConfig', () => ({}));
vi.mock('@main/services/tailscale', () => ({}));
vi.mock('@main/store/appConnectorExtensions', async () => ({
  listAppConnectorExtensionDefinitions: () => [],
  resolveAppConnectorExtensionConfig: () => ({ instanceId: 'main', updatedAt: 'original', metadata: state.metadata }),
  getAppConnectorRuntimeKey: (id: string) => id + ':main',
}));
vi.mock('@main/store/secureStorage', () => ({
  getAppConnectorSecret: vi.fn(async () => JSON.stringify({ provider:'microsoft', accessToken:'account-token' })),
  storeAppConnectorSecret: state.save,
  deleteAppConnectorSecret: state.remove,
  getAppConnectorOAuthClientSecret: vi.fn(async () => 'client-secret'),
}));

const fetchMock = vi.fn();
const start = () => startAppConnectorOAuthFlow({
  connectorId: 'gmail', instanceId: 'main', clientId: 'test-client', redirectMode: 'loopback',
});

describe('OAuth connection control', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.metadata = {};
    fetchMock.mockImplementation(async () => Response.json({ access_token:'new-token' }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('disconnects Microsoft locally and leaves other applications and browser sessions untouched', async () => {
    const result = await disconnectAppConnectorOAuth({connectorId:'onedrive',instanceId:'main'});
    expect(state.remove).toHaveBeenCalledWith('onedrive:main');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.localCleared).toBe(true);
    expect(result.revoked).toBe(false);
    expect(result.detail).toContain('consent');
  });

  it('does not open untrusted protocols, or sign out a different account', async () => {
    state.metadata = { oauth_authorize_url:'file:///test', oauth_token_url:'https://example.test/tokens' };
    await expect(start()).rejects.toThrow(/HTTPS/);
    expect(state.open).not.toHaveBeenCalled();
    await expect(disconnectAppConnectorOAuth({connectorId:'onedrive',instanceId:'missing'})).rejects.toThrow(/instance/);
    expect(state.remove).not.toHaveBeenCalled();
  });

  it('rejects stale sign-in callbacks after an account has changed', async () => {
    const url = new URL((await start()).authorizeUrl);
    const callback = url.searchParams.get('redirect_uri') + '?state=' + url.searchParams.get('state') + '&code=mock';
    invalidateConnection('gmail:main');
    expect((await handleAppConnectorOAuthCallback(callback))?.status).toBe('error');
    expect(state.save).not.toHaveBeenCalled();
  });

  it('exchanges the code once and stores the token for the selected instance', async () => {
    const url = new URL((await start()).authorizeUrl);
    const callback = url.searchParams.get('redirect_uri') + '?state=' + url.searchParams.get('state') + '&code=mock';
    expect((await handleAppConnectorOAuthCallback(callback))?.status).toBe('completed');
    await handleAppConnectorOAuthCallback(callback);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(state.save).toHaveBeenCalledWith('gmail:main',expect.stringContaining('new-token'));
  });
});
