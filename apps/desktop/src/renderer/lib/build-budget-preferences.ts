import { DEFAULT_BUILD_TOKEN_LIMIT, validBuildBudget, type BuildBudgetPolicy } from '@accomplish/shared';
import { create } from 'zustand';

export type BudgetScope = 'task' | 'workspace' | 'agent' | 'all';
export const fixedBudget = (limit = DEFAULT_BUILD_TOKEN_LIMIT): BuildBudgetPolicy => ({ mode: 'fixed', limit });
export const useBudgetPreferences = create<{ revision: number; workspace?: string; agentId?: string }>(() => ({ revision: 0 }));
const prefix = 'opendeskmate:build-token-limit:v1:';

export function preferenceKey(scope: BudgetScope, agent?: string, workspace?: string) {
  if (scope === 'workspace' && workspace) return prefix + 'workspace:' + workspace.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
  if (scope === 'agent' && agent) return prefix + 'agent:' + agent;
  if (scope === 'all') return prefix + 'global';
}

export function budgetDefaults(agent?: string, workspace?: string, only?: BudgetScope) {
  for (const scope of only ? [only] : ['workspace', 'agent', 'all'] as const) {
    const key = preferenceKey(scope, agent, workspace);
    if (!key) continue;
    try {
      const policy = JSON.parse(localStorage.getItem(key) || 'null');
      if (validBuildBudget(policy)) return policy as BuildBudgetPolicy;
    } catch { /* Missing or invalid settings fall back to the safer default. */ }
  }
  return fixedBudget();
}

export function saveBudgetDefault(scope: BudgetScope, policy: BuildBudgetPolicy | null, agent?: string, workspace?: string) {
  if (scope === 'task') return;
  const key = preferenceKey(scope, agent, workspace);
  if (!key || (policy && !validBuildBudget(policy))) throw new Error('Choose a valid token limit and destination.');
  if (policy) localStorage.setItem(key, JSON.stringify(policy));
  else localStorage.removeItem(key);
  useBudgetPreferences.setState(state => ({ revision: state.revision + 1 }));
}

export function suggestedLimit(used: number, reserved: number, limit: number, bound?: number) {
  const minimum = used + reserved + (bound ?? 0);
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(limit + 100_000, Math.ceil((minimum + Math.max(50_000, (bound ?? 0) * 0.1)) / 50_000) * 50_000));
}
