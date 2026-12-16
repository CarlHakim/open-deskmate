import type {
  AppConnectorAccess,
  AppConnectorExtensionConfig as Config,
  AppConnectorPolicy,
} from '@accomplish/shared';

const accessModes = new Set(['read', 'ask', 'write', 'custom', 'disabled']);

export function validateConnectorPolicy(input: AppConnectorPolicy): AppConnectorPolicy {
  const result: AppConnectorPolicy = {};
  for (const key of ['accessByAgent', 'allowedActionsByAgent'] as const) {
    const rules = input[key];
    if (rules === undefined) continue;
    if (!rules || typeof rules !== 'object' || Array.isArray(rules))
      throw Error('Invalid connector access rules.');
    for (const [agent, value] of Object.entries(rules)) {
      if (!/^[a-z0-9_-]{1,64}$/.test(agent) || Object.hasOwn(Object.prototype, agent))
        throw Error('Invalid agent identifier.');
      if (
        key === 'accessByAgent'
          ? !accessModes.has(value as string)
          : !Array.isArray(value) ||
            value.length > 256 ||
            !value.every((v) => typeof v === 'string' && /^[a-z0-9_]{1,96}$/.test(v))
      ) {
        throw Error('Invalid connector access rule.');
      }
    }
    Object.assign(result, { [key]: rules });
  }
  return result;
}

export function connectorAccess(config: Config, agent: string, defaultAgent: string): AppConnectorAccess {
  if (!agent || !config.enabled) return 'disabled';
  const rules = config.accessByAgent;
  if (rules && Object.hasOwn(rules, agent)) return accessModes.has(rules[agent]) ? rules[agent] : 'disabled';
  return agent === (config.agentId || defaultAgent) ? 'ask' : 'disabled';
}

export function connectorDecision(
  config: Config,
  agent: string,
  access: AppConnectorAccess,
  spec: { action: string; risk: string },
): 'allow' | 'deny' | 'confirm' {
  if (!config.enabled || access === 'disabled') return 'deny';
  if (access === 'custom') {
    const actions = config.allowedActionsByAgent?.[agent];
    if (!Array.isArray(actions) || !actions.includes(spec.action)) return 'deny';
  }
  if (spec.action === 'request') return access === 'read' ? 'deny' : 'confirm';
  if (spec.risk === 'read') return 'allow';
  if (access === 'read') return 'deny';
  return access === 'ask' ? 'confirm' : 'allow';
}

export function resolveAgentConnector(
  configs: Config[],
  agent: string,
  defaultAgent: string,
  selector: { connector: string; connectorInstanceId?: string; accountId?: string },
) {
  const candidates = configs.filter(
    (c) =>
      c.id === selector.connector &&
      connectorAccess(c, agent, defaultAgent) !== 'disabled' &&
      (selector.connectorInstanceId ? c.instanceId === selector.connectorInstanceId : c.autoBindTools) &&
      (!selector.accountId || c.accountId === selector.accountId),
  );
  if (!candidates.length)
    throw Error(
      'No matching enabled connection for this agent. Check access and the exact instance ID in App Connector Extensions. Do not try another account.',
    );
  if (candidates.length > 1)
    throw Error(
      'Multiple connections match. Use app_connector_list and ask which account to use, then pass its exact connectorInstanceId.',
    );
  return candidates[0];
}
