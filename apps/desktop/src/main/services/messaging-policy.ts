import type {
  GatewayConnectorExtensionConfig as Config,
  MessagingActionSpec,
  MessagingAccess,
  MessagingContact,
  MessagingPolicy,
  MessagingTargetKind,
} from '@accomplish/shared';
import { z } from 'zod';

const identity = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]+$/);
const agentKey = z
  .string()
  .regex(/^[a-z0-9_-]{1,64}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k));
const access = z.enum(['disabled', 'read', 'ask', 'write', 'custom']);
const actionList = z.array(z.string().regex(/^[a-z0-9_]{1,96}$/)).max(256);
const policySchema = z.object({
  accessByAgent: z.record(agentKey, access).optional(),
  allowedActionsByAgent: z.record(agentKey, actionList).optional(),
  contacts: z
    .array(
      z.strictObject({ name: identity(100), id: identity(256), kind: z.enum(['dm', 'group', 'channel']) }),
    )
    .max(500)
    .optional(),
  defaultRecipient: z.string().trim().max(100).optional(),
  notifications: z.enum(['off', 'away', 'always']).optional(),
});

export function validateMessagingPolicy(input: MessagingPolicy): MessagingPolicy {
  const result = policySchema.safeParse(input);
  if (!result.success)
    throw Error('Check messaging permissions, contact names, IDs and notification settings.');
  const names = new Set<string>();
  for (const contact of result.data.contacts ?? []) {
    const key = contact.name.toLowerCase();
    if (names.has(key)) throw Error('Give each messaging contact a unique name.');
    names.add(key);
  }
  if (
    result.data.defaultRecipient &&
    result.data.contacts &&
    !names.has(result.data.defaultRecipient.toLowerCase())
  ) {
    throw Error('Choose a saved contact as the default recipient.');
  }
  return result.data;
}

export function messagingAccess(config: Config, agent: string, defaultAgent: string): MessagingAccess {
  if (!agent || !config.enabled || !accountAllowed(config)) return 'disabled';
  if (config.accessByAgent && Object.hasOwn(config.accessByAgent, agent)) {
    return access.safeParse(config.accessByAgent[agent]).data ?? 'disabled';
  }
  return agent === (config.agentId || defaultAgent) ? 'ask' : 'disabled';
}

export function messagingDecision(
  config: Config,
  agent: string,
  mode: MessagingAccess,
  spec: MessagingActionSpec,
) {
  if (!config.enabled || mode === 'disabled') return 'deny';
  if (mode === 'custom') {
    const actions = config.allowedActionsByAgent?.[agent];
    if (!Array.isArray(actions) || !actions.includes(spec.action)) return 'deny';
  }
  if (spec.risk === 'read') return 'allow';
  if (mode === 'read') return 'deny';
  if (mode === 'ask' || ['send_file', 'send_voice', 'send_image'].includes(spec.action)) return 'confirm';
  return 'allow';
}

function accountAllowed(config: Config) {
  return (
    !config.allowedAccountIds?.length ||
    config.allowedAccountIds.includes(config.accountId || config.instanceId)
  );
}

export function allowedMessagingTarget(config: Config, kind: MessagingTargetKind, id: string): boolean {
  if (!config.enabled || !id || !['dm', 'group', 'channel'].includes(kind)) return false;
  if (!accountAllowed(config)) return false;
  if (kind === 'dm' && (config.accessPolicyMode === 'disabled' || config.metadata?.dm_policy === 'disabled'))
    return false;
  const ids =
    kind === 'dm'
      ? config.allowedUserIds
      : kind === 'group'
        ? config.allowedGroupIds
        : config.allowedChannelIds;
  if (ids?.length) return ids.includes(id);
  if (
    [config.allowedUserIds, config.allowedGroupIds, config.allowedChannelIds].some((list) =>
      list?.includes(id),
    )
  )
    return false;
  if (
    config.contacts?.some((c) => c.id === id) &&
    !config.contacts.some((c) => c.id === id && c.kind === kind)
  )
    return false;
  return config.accessPolicyMode !== 'allowlist';
}

export function resolveMessagingAccount(
  configs: Config[],
  agent: string,
  defaultAgent: string,
  selector: {
    connector: string;
    connectorInstanceId?: string;
    accountId?: string;
  },
): Config {
  const matches = configs.filter(
    (c) =>
      c.id === selector.connector &&
      messagingAccess(c, agent, defaultAgent) !== 'disabled' &&
      (selector.connectorInstanceId === undefined || c.instanceId === selector.connectorInstanceId) &&
      (selector.accountId === undefined || c.accountId === selector.accountId),
  );
  if (!matches.length)
    throw Error(
      'No matching enabled messaging account for this agent. Check the instance, account and access. Do not substitute another account.',
    );
  if (matches.length > 1)
    throw Error('Several accounts match. Use messaging_list_accounts and ask which instance to use.');
  return matches[0];
}

export function resolveRecipient(
  config: Config,
  request: {
    recipient?: string;
    targetKind?: string;
    targetId?: string;
  },
): MessagingContact {
  const { recipient, targetId, targetKind } = request;
  if (recipient !== undefined && targetId !== undefined)
    throw Error('Choose one contact name or one exact target ID.');
  const kind = ['space', 'room', 'chat'].includes(targetKind ?? '') ? 'channel' : targetKind;
  let result: MessagingContact;
  if (targetId !== undefined) {
    const id = identity(256).parse(targetId);
    const matches = (config.contacts ?? []).filter((c) => c.id === id && (!kind || c.kind === kind));
    const inferred = kind ?? (matches.length === 1 ? matches[0].kind : undefined);
    if (!inferred || !['dm', 'group', 'channel'].includes(inferred))
      throw Error('Specify targetKind (dm, group or channel) for this target.');
    result = { id, kind: inferred as MessagingTargetKind, name: matches[0]?.name ?? id };
  } else {
    const name = recipient === undefined ? config.defaultRecipient : identity(100).parse(recipient);
    if (!name)
      throw Error(
        'No recipient specified. Ask the user or select an approved contact. Never guess from previous activity.',
      );
    const matches = (config.contacts ?? []).filter(
      (c) => c.name.toLowerCase() === name.toLowerCase() && (!kind || c.kind === kind),
    );
    if (matches.length !== 1)
      throw Error('No unique saved contact with that name. Ask which exact recipient to use.');
    result = matches[0];
  }
  if (!allowedMessagingTarget(config, result.kind, result.id))
    throw Error('This recipient is outside the messaging access rules.');
  return result;
}
