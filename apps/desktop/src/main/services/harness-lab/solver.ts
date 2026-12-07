import type { SelectedModel } from '@accomplish/shared';
import { getApiKey } from '../../store/secureStorage';
import { maxReply, requestBound } from './evaluation';
import { invokeSolver, localJson, localSolver, solverDigest } from './ollama';

interface Solver {
  origin: string;
  name: string;
  provider: string;
  bound: number;
  immutable: boolean;
}

// Conservative request ceilings for versioned MiniMax models. Unknown aliases
// and custom proxy URLs are intentionally excluded from the credential broker.
// https://platform.minimax.io/docs/api-reference/text-openai-api
const minimaxContext = new Map([
  ['MiniMax-M2', 262144], ['MiniMax-M2.1', 262144], ['MiniMax-M2.1-highspeed', 262144],
  ['MiniMax-M2.5', 262144], ['MiniMax-M2.5-highspeed', 262144],
  ['MiniMax-M2.7', 262144], ['MiniMax-M2.7-highspeed', 262144],
  ['MiniMax-M3', 1048576], ['MiniMax-M3.1-Flash', 1048576], ['MiniMax-M4', 1048576],
]);
export function resolveLabSolver(model: SelectedModel | null, baseUrl?: string): Solver | null {
  const local = localSolver(model, baseUrl);
  if (local) return { ...local, provider: 'ollama', bound: requestBound, immutable: true };
  if (!model || model.provider === 'ollama') return null;
  const prefix = model.provider + '/';
  const name = model.model.startsWith(prefix) ? model.model.slice(prefix.length) : model.model;
  const ceiling = minimaxContext.get(name);
  if (!ceiling) return null;
  try {
    // The host's stored provider URL determines which key may go to this
    // endpoint. A model-level override must never redirect another provider's key.
    const url = new URL(baseUrl || '');
    if (model.baseUrl && new URL(model.baseUrl).origin !== url.origin) return null;
    if (url.protocol !== 'https:' || !['api.minimax.io', 'api.minimax.chat', 'api.minimaxi.com'].includes(url.hostname) ||
      url.username || url.password || url.port || url.search || url.hash || !['', '/', '/v', '/v1', '/v1/'].includes(url.pathname)) return null;
    return { provider: model.provider, origin: url.origin, name, bound: ceiling + maxReply, immutable: false };
  } catch { return null; }
}

export type LabSolver = NonNullable<ReturnType<typeof resolveLabSolver>>;

export function revision(solver: LabSolver, signal: AbortSignal): Promise<string> {
  return solver.immutable ? solverDigest(solver, signal) : Promise.resolve('hosted:' + solver.origin + '/' + solver.name);
}

export async function callSolver(solver: LabSolver, messages: Array<{ role: string; content: string }>, seed: number, signal: AbortSignal): Promise<{text: string; tokens: number; promptTokens: number; cachedInput?: number}> {
  if (solver.immutable) return invokeSolver(solver, messages, seed, signal);
  // Credentials are retrieved by the trusted host only after approval and a
  // durable reservation. No retry or redirect can silently add another call.
  const key = await getApiKey(solver.provider);
  if (!key) throw new Error('Configure the selected MiniMax API key before starting a live trial.');
  signal.throwIfAborted();
  const data = await localJson(solver.origin + '/v1/chat/completions', {
    method: 'POST', signal, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: solver.name, max_tokens: maxReply, messages, stream: false }),
  }, 128 * 1024);
  const usage = data.usage;
  const text = data.choices?.[0]?.message?.content;
  if (data.model !== solver.name || typeof text !== 'string' || !Number.isSafeInteger(usage?.total_tokens) ||
    !Number.isSafeInteger(usage?.prompt_tokens) || !Number.isSafeInteger(usage?.completion_tokens) ||
    usage.prompt_tokens < 0 || usage.completion_tokens < 0 || usage.total_tokens !== usage.prompt_tokens + usage.completion_tokens ||
    usage.total_tokens > solver.bound) throw new Error('MiniMax did not confirm the requested model and bounded total usage.');
  const cached = usage.prompt_tokens_details?.cached_tokens;
  if (cached !== undefined && (!Number.isSafeInteger(cached) || cached < 0 || cached > usage.prompt_tokens)) throw new Error('MiniMax reported inconsistent cached usage.');
  return { text, tokens: Number(usage.total_tokens), promptTokens: Number(usage.prompt_tokens), cachedInput: cached };
}
