import { createHash } from 'node:crypto';
import { GATEWAY_CONNECTOR_EXTENSION_BINDING_PREFIX } from '@accomplish/shared';
import { getDefaultAgentId, listAgents, normalizeAgentIdForStore } from '../store/agents';
import { listGatewayBindings, type GatewayPeerKind } from '../store/gatewayBindings';

export type GatewayRoutePeer = {
  kind: GatewayPeerKind;
  id: string;
};

export type GatewayRouteMatchKind =
  | 'binding.peer'
  | 'binding.guild'
  | 'binding.team'
  | 'binding.account'
  | 'binding.channel'
  | 'explicit'
  | 'default';

export interface ResolveGatewayRouteInput {
  channel: string;
  accountId?: string | null;
  peer?: GatewayRoutePeer | null;
  guildId?: string | null;
  teamId?: string | null;
  agentIdOverride?: string | null;
  /** Fallback chosen in the connector settings, after matching specific routing rules. */
  connectorAgentId?: string;
  connectorInstanceId?: string;
  credentialScope?: string;
  threadId?: string;
  dmScope?: 'main' | 'per-peer' | 'per-channel-peer';
}

export interface ResolvedGatewayRoute {
  agentId: string;
  channel: string;
  accountId: string;
  sessionKey: string;
  mainSessionKey: string;
  matchedBy: GatewayRouteMatchKind;
}

const DEFAULT_ACCOUNT_ID = 'default';

function normalizeToken(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase();
}

function normalizeText(value: string | undefined | null): string {
  return (value ?? '').trim();
}

export function normalizeGatewayChannel(channel: string | undefined | null): string {
  return normalizeToken(channel) || 'unknown';
}

export function normalizeGatewayAccountId(accountId: string | undefined | null): string {
  const normalized = normalizeText(accountId);
  return normalized || DEFAULT_ACCOUNT_ID;
}

function pickExistingAgentId(agentId: string | undefined | null): string {
  const normalized = normalizeAgentIdForStore(agentId);
  const known = new Set(listAgents().map((agent) => agent.id));
  if (known.has(normalized)) return normalized;
  const fallback = normalizeAgentIdForStore(getDefaultAgentId());
  if (known.has(fallback)) return fallback;
  return normalized || 'main';
}

function matchAccount(bindingAccountId: string | undefined, actualAccountId: string): boolean {
  const expected = normalizeText(bindingAccountId);
  if (!expected) return actualAccountId === DEFAULT_ACCOUNT_ID;
  if (expected === '*') return true;
  return expected === actualAccountId;
}

export function buildGatewayMainSessionKey(agentId: string): string {
  return `agent:${normalizeAgentIdForStore(agentId)}:main`;
}

export function buildGatewaySessionKey(params: {
  agentId: string;
  channel: string;
  accountId?: string;
  connectorInstanceId?: string;
  credentialScope?: string;
  threadId?: string;
  peer?: GatewayRoutePeer | null;
  dmScope?: 'main' | 'per-peer' | 'per-channel-peer';
}): string {
  const normalizedAgent = normalizeAgentIdForStore(params.agentId);
  const normalizedChannel = normalizeGatewayChannel(params.channel);
  const peer = params.peer;

  if (!peer) {
    return buildGatewayMainSessionKey(normalizedAgent);
  }

  // Legacy session keys are case-folded by the store. Hash exact opaque provider IDs
  // together, including the instance, to avoid collisions and delimiter ambiguity.
  if (params.connectorInstanceId) {
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          params.connectorInstanceId,
          params.accountId,
          peer.kind,
          peer.id,
          params.threadId || '',
          ...(params.credentialScope ? [params.credentialScope] : []),
        ]),
      )
      .digest('hex');
    return 'agent:' + normalizedAgent + ':' + normalizedChannel + ':' + peer.kind + ':' + key;
  }
  const peerKind = peer.kind;
  const peerId = normalizeText(peer.id).toLowerCase() || 'unknown';
  if (peerKind === 'dm') {
    const dmScope = params.dmScope ?? 'per-peer';
    if (dmScope === 'main') return buildGatewayMainSessionKey(normalizedAgent);
    if (dmScope === 'per-channel-peer') {
      return `agent:${normalizedAgent}:${normalizedChannel}:dm:${peerId}`;
    }
    return `agent:${normalizedAgent}:dm:${peerId}`;
  }

  return `agent:${normalizedAgent}:${normalizedChannel}:${peerKind}:${peerId}`;
}

export function resolveAgentIdFromSessionKey(sessionKey: string | undefined | null): string {
  const key = normalizeToken(sessionKey);
  if (!key.startsWith('agent:')) return pickExistingAgentId(undefined);
  const parts = key.split(':');
  const agentId = parts.length >= 2 ? parts[1] : '';
  return pickExistingAgentId(agentId);
}

export function resolveGatewayRoute(input: ResolveGatewayRouteInput): ResolvedGatewayRoute {
  const channel = normalizeGatewayChannel(input.channel);
  const accountId = normalizeGatewayAccountId(input.accountId);
  const peer = input.peer ? { kind: input.peer.kind, id: normalizeText(input.peer.id) } : null;
  const guildId = normalizeText(input.guildId);
  const teamId = normalizeText(input.teamId);
  const dmScope = input.dmScope ?? 'per-peer';

  const explicitAgentId = normalizeText(input.agentIdOverride);
  const choose = (agentId: string, matchedBy: GatewayRouteMatchKind): ResolvedGatewayRoute => {
    const resolvedAgentId = pickExistingAgentId(agentId);
    return {
      agentId: resolvedAgentId,
      channel,
      accountId,
      sessionKey: buildGatewaySessionKey({
        agentId: resolvedAgentId,
        channel,
        accountId,
        connectorInstanceId: input.connectorInstanceId,
        credentialScope: input.credentialScope,
        threadId: input.threadId,
        peer,
        dmScope,
      }),
      mainSessionKey: buildGatewayMainSessionKey(resolvedAgentId),
      matchedBy,
    };
  };

  if (explicitAgentId) return choose(explicitAgentId, 'explicit');

  // A connector's automatically maintained ext:* binding is a fallback for
  // generic gateway callers. Native ingestion already has the instance config.
  const bindings = listGatewayBindings()
    .filter((binding) => {
      const match = binding.match;
      if (
        input.connectorInstanceId &&
        binding.id.startsWith(GATEWAY_CONNECTOR_EXTENSION_BINDING_PREFIX + ':')
      )
        return false;
      return (
        normalizeGatewayChannel(match.channel) === channel &&
        matchAccount(match.accountId, accountId) &&
        (!match.peer || (match.peer.kind === peer?.kind && normalizeText(match.peer.id) === peer.id)) &&
        (!match.guildId || normalizeText(match.guildId) === guildId) &&
        (!match.teamId || normalizeText(match.teamId) === teamId)
      );
    })
    .sort((a, b) => Number(a.match.accountId === '*') - Number(b.match.accountId === '*'));

  const peerRule = bindings.find((b) => b.match.peer);
  if (peerRule) return choose(peerRule.agentId, 'binding.peer');
  const guildRule = bindings.find((b) => b.match.guildId);
  if (guildRule) return choose(guildRule.agentId, 'binding.guild');
  const teamRule = bindings.find((b) => b.match.teamId);
  if (teamRule) return choose(teamRule.agentId, 'binding.team');
  const accountRule = bindings.find((b) => b.match.accountId !== '*');
  if (accountRule) return choose(accountRule.agentId, 'binding.account');
  if (input.connectorAgentId) return choose(input.connectorAgentId, 'explicit');
  if (bindings.length) return choose(bindings[0].agentId, 'binding.channel');
  return choose(getDefaultAgentId(), 'default');
}
