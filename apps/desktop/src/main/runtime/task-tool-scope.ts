import { randomBytes } from 'node:crypto';

type ToolScope = { taskId: string; agentId: string; build: boolean; workspace: string };
type ToolHeaders = { authorization?: string; origin?: string };

/** Opaque process-lifetime capability. Never persisted, put in model input, or accepted from tool arguments. */
export function createToolScopeRegistry() {
  const active = new Map<string, { scope: ToolScope; controller: AbortController }>();
  function resolveLease(headers: ToolHeaders) {
    if (headers.origin || !headers.authorization?.startsWith('Bearer ')) return;
    return active.get(headers.authorization.slice(7));
  }
  return {
    issueToolScope(scope: ToolScope) {
      const token = randomBytes(32).toString('base64url');
      const controller = new AbortController();
      active.set(token, { scope: Object.freeze({ ...scope }), controller });
      return { token, revoke: () => { active.delete(token); controller.abort(); } };
    },
    resolveToolScope: (headers: ToolHeaders) => resolveLease(headers)?.scope,
    toolScopeSignal: (headers: ToolHeaders) => resolveLease(headers)?.controller.signal,
  };
}

export const { issueToolScope, resolveToolScope, toolScopeSignal } = createToolScopeRegistry();
