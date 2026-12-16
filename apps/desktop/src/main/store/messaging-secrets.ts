import { safeStorage } from 'electron';
import {
  isMessagingSecretKey as sensitive,
  type GatewayConnectorExtensionConfig as Config,
} from '@accomplish/shared';

const mask = '••••••••';
const prefix = 'protected-v1:';

type Metadata = Record<string, string>;

export function sealMessage(value: string) {
  if (!safeStorage.isEncryptionAvailable())
    throw Error('Windows secure storage is unavailable. Try again after signing in.');
  return prefix + safeStorage.encryptString(value).toString('base64');
}

export function openMessage(value: string) {
  if (!value.startsWith(prefix)) throw Error('Invalid encrypted message.');
  return safeStorage.decryptString(Buffer.from(value.slice(prefix.length), 'base64'));
}

function mapSecrets(metadata: Metadata | undefined, transform: (value: string, key: string) => string) {
  if (!metadata) return;
  return Object.fromEntries(
    Object.entries(metadata).map(([key, v]) => [key, sensitive(key) ? transform(v, key) : v]),
  );
}
export function encodeMessagingConfig(config: Config): Config {
  return { ...config, metadata: mapSecrets(config.metadata, sealMessage) };
}
export function decodeMessagingMetadata(metadata?: Metadata) {
  return mapSecrets(metadata, (v) => (v.startsWith(prefix) ? openMessage(v) : v));
}
export function hasUnprotectedMetadata(config: Config) {
  return Object.entries(config.metadata ?? {}).some(([k, v]) => sensitive(k) && !v.startsWith(prefix));
}
export function publicMessagingConfig(config: Config): Config {
  return { ...config, metadata: mapSecrets(config.metadata, () => mask) };
}
export function restoreSavedSecrets(metadata: Metadata, existing?: Metadata) {
  return mapSecrets(metadata, (v, k) => {
    if (v !== mask) return v;
    if (!existing?.[k]) throw Error('Enter a value for the new credential.');
    return existing[k];
  });
}
