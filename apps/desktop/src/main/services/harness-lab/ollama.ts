import type { SelectedModel } from '@accomplish/shared';
import { maxReply, solverContext, requestBound } from './evaluation';

export function localSolver(model: SelectedModel | null, configuredUrl?: string): { origin: string; name: string } | null {
  if (model?.provider !== 'ollama') return null;
  try {
    const url = new URL(model.baseUrl || configuredUrl || 'http://127.0.0.1:11434');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    const name = model.model.replace(/^ollama\//, '');
    if (!name || /(?:-cloud|:cloud)(?:$|[-:])/i.test(name)) return null;
    return { origin: url.origin, name };
  } catch { return null; }
}

type Solver = NonNullable<ReturnType<typeof localSolver>>;

export async function localJson(url: string, init: RequestInit, maxBytes: number): Promise<Record<string, any>> {
  const response = await fetch(url, { ...init, redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('The local solver returned HTTP ' + response.status + '.');
  const reader = response.body.getReader();
  const buffers: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error('Solver response exceeded the size limit.');
      buffers.push(value);
    }
    return JSON.parse(Buffer.concat(buffers).toString('utf8'));
  } finally { await reader.cancel().catch(() => undefined); }
}

export async function solverDigest(solver: Solver, signal: AbortSignal): Promise<string> {
  const data = await localJson(solver.origin + '/api/tags', { signal }, 4 * 1024 * 1024);
  const entry = Array.isArray(data.models) && data.models.find(m => m?.name === solver.name || m?.name === solver.name + ':latest');
  if (!entry || !/^[a-f0-9]{64}$/i.test(entry.digest) || entry.remote_model || entry.remote_host) throw new Error('Install the exact solver model locally in Ollama before running this trial.');
  const details = await localJson(solver.origin + '/api/show', { method: 'POST', signal,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: solver.name }) }, 2 * 1024 * 1024);
  if (details.remote_model || details.remote_host || details.details?.format !== 'gguf') throw new Error('Only locally installed model weights can be pinned for a qualifying trial.');
  return entry.digest;
}

export async function invokeSolver(solver: Solver, messages: Array<{ role: string; content: string }>, seed: number, signal: AbortSignal) {
  const data = await localJson(solver.origin + '/api/chat', {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: solver.name, messages, stream: false, options: {
      temperature: 0, seed, num_ctx: solverContext, num_predict: maxReply,
    } }),
  }, 128 * 1024);
  const prompt = data.prompt_eval_count;
  const reply = data.eval_count;
  if (!data.done || ![solver.name, solver.name + ':latest'].includes(data.model) || !Number.isSafeInteger(prompt) || !Number.isSafeInteger(reply) ||
      prompt < 0 || reply < 0 || prompt + reply > requestBound || typeof data.message?.content !== 'string') {
    throw new Error('The selected solver did not confirm a bounded response and its usage.');
  }
  const cached = data.prompt_eval_cached_count;
  if (cached !== undefined && (!Number.isSafeInteger(cached) || cached < 0 || cached > prompt)) throw new Error('Ollama reported inconsistent cached usage.');
  return { text: data.message.content, tokens: prompt + reply, promptTokens: prompt, cachedInput: cached };
}
