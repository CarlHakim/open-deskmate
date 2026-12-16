import { bounded, providerUrl } from './messaging-transport';
import type { GatewayConnectorExtensionConfig as Config, MessagingTargetKind } from '@accomplish/shared';
import {
  getGatewayConnectorRuntimeKey,
  getGatewayConnectorExtensionConfig,
} from '../store/gatewayConnectorExtensions';
import { getDiscordToken, getTelegramToken, getGatewayConnectorSecret } from '../store/secureStorage';
import { getConnectorBridgeRuntimeBaseUrl } from './connector-bridge-runtime';
import { nativeBridgeActions } from './messaging-catalog';
import { allowedMessagingTarget } from './messaging-policy';

export type Fields = Record<string, unknown>;
export type Destination = { targetId?: string; targetKind?: MessagingTargetKind };
export type ProviderRequest = Destination & {
  config: Config;
  signal: AbortSignal;
  action: string;
  args: Fields;
};
export function record(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};
}
export function rows(value: unknown): Fields[] {
  if (!Array.isArray(value)) throw Error('Provider did not return the expected list.');
  return value.map(record);
}
export function string(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}
export function segment(value: unknown) {
  const v = string(value);
  if (!v || v === '.' || v === '..' || /[\\/\x00-\x1f]/.test(v))
    throw Error('A single provider ID is required.');
  return encodeURIComponent(v);
}
export function assertMessagingTarget(
  config: Config,
  kind: unknown,
  id: unknown,
): asserts kind is MessagingTargetKind {
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    id.length > 256 ||
    id.trim() !== id ||
    /[\x00-\x1f]/.test(id) ||
    !allowedMessagingTarget(config, kind as MessagingTargetKind, id)
  ) {
    throw Error('Select one permitted messaging recipient and the exact recipient kind.');
  }
}
export function assertMessagingCurrent({
  config,
  targetKind,
  targetId,
  signal,
}: Destination & { config: Config; signal: AbortSignal }) {
  signal.throwIfAborted();
  const current = getGatewayConnectorExtensionConfig(config.id, config.instanceId);
  if (
    !current.enabled ||
    (current.allowedAccountIds?.length &&
      !current.allowedAccountIds.includes(current.accountId || current.instanceId)) ||
    current.id !== config.id ||
    current.instanceId !== config.instanceId ||
    current.accountId !== config.accountId ||
    current.updatedAt !== config.updatedAt ||
    current.bridgeUrl !== config.bridgeUrl
  ) {
    throw Error('Messaging account or permissions changed. Verify the selected account.');
  }
  if (targetKind !== undefined || targetId !== undefined)
    assertMessagingTarget(current, targetKind, targetId);
}
export async function messagingCredential(config: Config) {
  let token = await getGatewayConnectorSecret(getGatewayConnectorRuntimeKey(config.id, config.instanceId));
  if (!token && config.instanceId === 'default') {
    if (config.id === 'telegram') token = await getTelegramToken();
    if (config.id === 'discord') token = await getDiscordToken();
  }
  if (!token || /[\x00-\x1f]/.test(token))
    throw Error('The selected messaging connection needs a valid token.');
  return token;
}
function providerBase(config: Config, token: string): string {
  switch (config.id) {
    case 'telegram':
      return 'https://api.telegram.org/bot' + segment(token).replace('%3A', ':');
    case 'discord':
      return 'https://discord.com/api/v10';
    case 'slack':
      return 'https://slack.com/api';
    case 'msteams':
      return 'https://graph.microsoft.com/v1.0';
    case 'googlechat':
      return 'https://chat.googleapis.com/v1';
    case 'matrix':
      return config.bridgeUrl || 'https://matrix-client.matrix.org';
    case 'mattermost':
      if (!config.bridgeUrl) throw Error('Set the Mattermost server URL.');
      return config.bridgeUrl;
    default:
      return config.bridgeUrl || getConnectorBridgeRuntimeBaseUrl();
  }
}
type Options = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Fields;
  body?: Fields | FormData | Buffer | URLSearchParams;
  mimeType?: string;
};
type HttpContext = Destination & { config: Config; signal: AbortSignal; token: string; action?: string };
function builtInApi(config: Config, token: string, action?: string) {
  if (!nativeBridgeActions(config).some((key) => key === action)) return;
  const meta = config.metadata ?? {};
  switch (config.id) {
    case 'whatsapp':
      return { url: 'https://graph.facebook.com', token };
    case 'line':
      return { url: 'https://api.line.me/v2/bot', token: meta.line_channel_access_token || token };
    case 'signal':
      return {
        url: meta.signal_provider_base_url || 'http://127.0.0.1:8080',
        token: meta.signal_provider_token || token,
      };
    case 'bluebubbles':
    case 'imessage':
      return {
        url: meta[config.id + '_api_base_url'] || 'http://127.0.0.1:1234',
        token: meta[config.id + '_provider_token'] || token,
      };
    case 'nextcloud-talk':
      return { url: meta.nextcloud_api_base_url, token: meta.nextcloud_provider_token || token };
  }
}
export type MessagingHttp = ReturnType<typeof messagingHttp>;

export function messagingHttp(context: HttpContext) {
  const { config, token, signal } = context;
  const native = builtInApi(config, token, context.action);
  const base = native?.url || providerBase(config, token);
  async function request(url: URL, options: Options, auth = true) {
    assertMessagingCurrent(context);
    const headers: Record<string, string> = {};
    if (auth && config.id !== 'telegram')
      headers.Authorization = (config.id === 'discord' ? 'Bot ' : 'Bearer ') + (native?.token || token);
    if (native && ['nextcloud-talk', 'imessage', 'bluebubbles'].includes(config.id)) {
      const key = config.id === 'nextcloud-talk' ? 'nextcloud' : config.id;
      const metadata = config.metadata ?? {};
      const header = metadata[key + '_auth_header'] || 'Authorization';
      const scheme = metadata[key + '_auth_scheme'] || 'Bearer';
      if (!/^(?:Authorization|X-[a-z\d-]+|Api-Key)$/i.test(header) || !/^[a-z\d._-]+$/i.test(scheme)) {
        throw Error('Check the configured messaging authentication header.');
      }
      delete headers.Authorization;
      headers[header] =
        key === 'nextcloud' && metadata.nextcloud_auth_mode === 'header'
          ? native.token
          : scheme + ' ' + native.token;
    }
    if (native && config.id === 'nextcloud-talk') {
      headers['OCS-APIRequest'] = 'true';
      headers.Accept = 'application/json';
      if (config.metadata?.nextcloud_auth_mode === 'basic') {
        const user = config.metadata.nextcloud_username;
        if (!user) throw Error('Set the Nextcloud user name before continuing.');
        delete headers[config.metadata?.nextcloud_auth_header || 'Authorization'];
        headers.Authorization = 'Basic ' + Buffer.from(user + ':' + native.token).toString('base64');
      }
    }
    let body: BodyInit | undefined;
    if (options.body instanceof FormData || options.body instanceof URLSearchParams) body = options.body;
    else if (Buffer.isBuffer(options.body)) {
      body = new Uint8Array(options.body);
      headers['Content-Type'] = options.mimeType || 'application/octet-stream';
    } else if (options.body) {
      body = JSON.stringify(options.body);
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: options.method ?? (body ? 'POST' : 'GET'),
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      });
    } catch {
      throw Error(
        'No verified response from the messaging provider. Check the destination before repeating a change.',
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      const reason =
        response.status === 401
          ? 'Reconnect this account.'
          : response.status === 403
            ? 'Check account permissions.'
            : response.status === 404
              ? 'Check the conversation and message IDs.'
              : response.status === 429
                ? 'Rate limited. Wait before retrying.'
                : 'Check the destination before repeating an action.';
      throw Error('Messaging provider HTTP ' + response.status + '. ' + reason);
    }
    return response;
  }
  async function call(endpoint: string, options: Options = {}): Promise<unknown> {
    const response = await request(providerUrl(base, endpoint, options.query), options);
    if (response.status === 204) return null;
    const bytes = await bounded(response, 4 * 1024 * 1024);
    let parsed: unknown;
    try {
      parsed = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw Error('The messaging provider returned no valid receipt. Check the destination.');
    }
    const data = record(parsed);
    if (
      data.error ||
      data.ok === false ||
      data.success === false ||
      (['slack', 'telegram'].includes(config.id) && data.ok !== true)
    ) {
      const code =
        typeof data.error === 'string' && /^[a-z_]{1,60}$/.test(data.error) && !data.error.includes(token)
          ? ' (' + data.error + ')'
          : '';
      throw Error(
        'Messaging provider declined the action' + code + '. Check permissions and the selected destination.',
      );
    }
    return config.id === 'telegram' ? data.result : parsed;
  }
  async function json(endpoint: string, options?: Options) {
    const value = await call(endpoint, options);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw Error('Provider response did not confirm the requested operation.');
    return record(value);
  }
  async function download(resource: string, name: string, service?: 'discord' | 'slack') {
    const url = service ? new URL(resource) : providerUrl(base, resource);
    if (
      service &&
      (url.protocol !== 'https:' ||
        url.port ||
        url.username ||
        url.password ||
        config.id !== service ||
        !(service === 'discord'
          ? url.hostname === 'cdn.discordapp.com' && url.pathname.startsWith('/attachments/')
          : url.hostname === 'files.slack.com'))
    ) {
      throw Error('Attachment not hosted by the selected provider.');
    }
    const response = await request(url, {}, service !== 'discord');
    const bytes = await bounded(response, 1024 * 1024);
    if (!bytes.length) throw Error('The provider returned an empty attachment.');
    const mimeType = response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    return {
      name:
        name
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
          .replace(/^\.+/, '')
          .slice(0, 180) || 'attachment',
      mimeType,
      base64: bytes.toString('base64'),
      size: bytes.length,
    };
  }
  async function uploadSlack(resource: string, bytes: Buffer) {
    const url = new URL(resource);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'files.slack.com' ||
      url.port ||
      url.username ||
      url.password ||
      config.id !== 'slack'
    ) {
      throw Error('Invalid Slack upload destination.');
    }
    const response = await request(url, { body: bytes }, false);
    await response.body?.cancel();
  }
  const redact = (value: string) =>
    [token, native?.token].reduce<string>(
      (text, secret) => (secret && secret.length > 5 ? text.replaceAll(secret, '[hidden]') : text),
      value,
    );
  return { call, json, download, uploadSlack, redact };
}
