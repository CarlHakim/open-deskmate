import { createHash } from 'node:crypto';
import type { TaskConfig } from '@accomplish/shared';
import { getAgent } from '../../store/agents';
import { getOllamaConfig } from '../../store/appSettings';
import { getPermissionPolicySettings } from '../../permissions/policy-store';
import { resolveRuntimeToolsetIds } from '../toolsets';

export function deliverableFamily(rules?: TaskConfig['buildDeliverables']) {
  return (rules || []).map(rule => rule.operation + '/' + (rule.format || 'file')).sort().join(',') || 'general';
}
export function capabilityProfile(agentId:string, provider: string, config?: TaskConfig) {
  const profile = getAgent(agentId);
  const local = provider === 'ollama';
  const settings = local ? getOllamaConfig() : undefined;
  const tools = config?.toolsetOverrideIds?.length ? config.toolsetOverrideIds : resolveRuntimeToolsetIds({
    agentToolsetIds:profile?.toolsetIds, localModel:local, ollamaToolMode:settings?.toolMode, ollamaToolsetIds:settings?.toolsetIds,
    buildRuntimeToolsEnabled: !local || settings?.toolMode === 'desktop' || settings?.toolMode === 'full',
  });
  const policy = [profile?.permissionProfile,getPermissionPolicySettings()];
  return createHash('sha256').update(JSON.stringify([tools.slice().sort(), settings?.toolMode,
    config?.deferredToolDiscoveryOverride ?? !!profile?.deferredToolDiscoveryEnabled, config?.allowedTools?.slice().sort(), policy])).digest('hex');
}
