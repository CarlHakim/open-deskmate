// This module is copied verbatim into OpenCode's plugin directory. Keep it self-contained.
import { createHash } from 'node:crypto';
type ProviderOptions = { fetch?: typeof fetch };
type Config = { provider?: Record<string, { options?: ProviderOptions }>; enabled_providers?: string[] };
type Model = { providerID: string; api: { npm: string }; limit: { input?: number; context: number; output: number } };
type Usage = Record<string, unknown>;

const ticketHeader = 'x-opendeskmate-budget-ticket';
const supportedSdks = new Set([
  '@ai-sdk/openai', '@ai-sdk/openai-compatible', '@ai-sdk/anthropic', '@ai-sdk/google', '@ai-sdk/xai',
]);

function object(value: unknown): Usage {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Usage : {};
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

type Settle = (tokens: number, cachedInput?: number) => Promise<void>;

function usageObserver(settle: Settle) {
  let total: number | undefined;
  let input: number | undefined;
  let output: number | undefined;
  let cachedInput: number | undefined;
  let finished = false;
  let settled = false;

  function observe(event: Usage) {
    const message = object(event.message);
    const response = object(event.response);
    const usage = object(response.usage ?? event.usage ?? message.usage);
    const google = object(event.usageMetadata);
    // OpenAI and Gemini totals already include cache reads and reasoning. Anthropic
    // sends disjoint input counters at stream start and a cumulative output at the end.
    const reported = usage.total_tokens ?? google.totalTokenCount;
    if (integer(reported) && reported > 0) total = reported;
    const read = object(usage.prompt_tokens_details).cached_tokens ?? object(usage.input_tokens_details).cached_tokens ??
      usage.cache_read_input_tokens ?? usage.prompt_cache_hit_tokens ?? google.cachedContentTokenCount;
    if (integer(read)) cachedInput = read;
    if (integer(usage.input_tokens) && (event.type === 'message_start' || event.type === 'message')) {
      const read = usage.cache_read_input_tokens ?? 0;
      const write = usage.cache_creation_input_tokens ?? 0;
      if (integer(read) && integer(write)) input = usage.input_tokens + read + write;
    }
    if (integer(usage.output_tokens)) output = usage.output_tokens;
    if (event.type === 'message_stop' || event.type === 'response.completed' ||
        (Array.isArray(event.candidates) && event.candidates.some(c => object(c).finishReason))) {
      finished = true;
    }
  }

  return {
    observe,
    done() { finished = true; },
    async reconcile() {
      if (settled || !finished) return;
      const tokens = total ?? (input !== undefined && output !== undefined ? input + output : undefined);
      if (!integer(tokens) || tokens <= 0) return;
      settled = true;
      // The response has already been paid for. A ledger outage must leave the
      // reservation in place and must never turn a successful response into a retry.
      try { await settle(tokens, cachedInput !== undefined && cachedInput <= tokens ? cachedInput : undefined); }
      catch { /* reservation remains available for recovery */ }
    },
  };
}

function observeResponse(response: Response, settle: Settle): Response {
  const mediaType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const sse = mediaType.includes('text/event-stream');
  if (!response.ok || !response.body || (!sse && !mediaType.includes('json'))) return response;
  const observer = usageObserver(settle);
  const decoder = new TextDecoder();
  const maxRecord = 2 * 1024 * 1024;
  let pending = '';
  let discarding = false;
  let eventData: string[] = [];
  let eventSize = 0;
  let eventDiscarded = false;

  function parse(data: string) {
    if (data === '[DONE]') { observer.done(); return; }
    try { observer.observe(object(JSON.parse(data))); } catch { /* incomplete usage is never guessed */ }
  }
  function line(text: string) {
    if (text.endsWith('\r')) text = text.slice(0, -1);
    if (!text) {
      if (!eventDiscarded && eventData.length) parse(eventData.join('\n'));
      eventData = []; eventSize = 0; eventDiscarded = false;
    } else if (text.startsWith('data:') && !eventDiscarded) {
      const data = text.slice(5).replace(/^ /, '');
      eventSize += data.length + 1;
      if (eventSize <= maxRecord) eventData.push(data);
      else { eventDiscarded = true; eventData = []; }
    }
  }
  function append(text: string) {
    if (!discarding && pending.length + text.length <= maxRecord) pending += text;
    else { pending = ''; discarding = true; eventDiscarded = true; }
  }
  function decode(text: string) {
    if (!sse) { append(text); return; }
    const chunks = text.split('\n');
    for (let i = 0; i < chunks.length - 1; i++) {
      append(chunks[i]);
      if (!discarding) line(pending);
      pending = ''; discarding = false;
    }
    append(chunks[chunks.length - 1]);
  }
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      decode(decoder.decode(chunk, { stream: true }));
      await observer.reconcile();
      controller.enqueue(chunk);
    },
    async flush() {
      decode(decoder.decode());
      if (sse) {
        if (!discarding) line(pending);
        line('');
      } else if (!discarding) {
        parse(pending);
        observer.done();
      }
      await observer.reconcile();
    },
  }));
  return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
}

export default async function buildBudgetTransport() {
  if (process.env.OPENDESKMATE_BUILD_REQUEST !== '1' && !process.env.OPENDESKMATE_BUILD_BUDGET_URL) return {};
  const address = process.env.OPENDESKMATE_BUILD_BUDGET_URL;
  const secret = process.env.OPENDESKMATE_BUILD_BUDGET_KEY;
  const providerId = process.env.OPENDESKMATE_BUILD_BUDGET_PROVIDER;
  const tickets = new Map<string, Model>();
  const modelTickets = new WeakMap<Model, string>();
  const recentFailures = new Map<string, { attempts: number; terminal: boolean }>();
  const networkFetch = globalThis.fetch;
  const worker = globalThis as Record<symbol, unknown>;
  const sentRequest = Symbol.for('opendeskmate.build-budget-request-sent');
  let sessionId: string | undefined;
  let reportedPause = false;
  function pause(message: string): Error {
    const error = 'Build paused before sending a model request. ' + message;
    if (!reportedPause) {
      reportedPause = true;
      // Some CLI exits record the SDK exception only in OpenCode's own session
      // log. Emit the normal desktop event before unwinding the model call.
      process.stdout.write(JSON.stringify({
        type: 'error', sessionID: sessionId, error, buildNoRequestsDispatched: worker[sentRequest] !== true,
      }) + '\n');
    }
    return new Error(error);
  }
  async function ledger(route: string, requestId: string, tokens: number, cachedInput?: number) {
    if (!address || !/^http:\/\/127\.0\.0\.1:\d+$/.test(address) || !secret) throw new Error('The task allowance is unavailable.');
    const reply = await networkFetch(address + route, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId, tokens, cachedInput }),
    });
    if (!reply.ok) {
      const detail = object(await reply.json().catch(() => null)).error;
      throw new Error(typeof detail === 'string' ? detail : 'The task allowance could not be verified.');
    }
    await reply.body?.cancel();
  }

  async function guardedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const model = tickets.get(headers.get(ticketHeader) ?? '');
    if (!model || !init || typeof init.body !== 'string' || init.method?.toUpperCase() !== 'POST') {
      throw pause('This provider request has no verified token bound.');
    }
    headers.delete(ticketHeader);
    const body = object(JSON.parse(init.body));
    const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
    if (!/(?:\/chat\/completions|\/messages|\/responses|:(?:streamGenerateContent|generateContent))\/?$/.test(path) ||
        (body.n !== undefined && body.n !== 1) || (body.best_of !== undefined && body.best_of !== 1) ||
        (object(body.generationConfig).candidateCount ?? 1) !== 1) {
      throw pause('This provider operation cannot be bounded as a single model request.');
    }
    // The verified provider/model input ceiling bounds *all* assembled history,
    // tool schemas, images and hidden framing. A byte/character estimate does not.
    const inputLimit = model.limit.input || model.limit.context;
    const wireOutput = body.max_tokens ?? body.max_completion_tokens ?? body.max_output_tokens ??
      object(body.generationConfig).maxOutputTokens ?? model.limit.output;
    if (!integer(inputLimit) || inputLimit < 1 || !integer(wireOutput) || wireOutput < 1 ||
        !integer(model.limit.output) || model.limit.output < 1) {
      throw pause('This model has no verified input or output token ceiling.');
    }
    const tokens = inputLimit + wireOutput;
    if (!Number.isSafeInteger(tokens)) throw pause('The token ceiling is invalid.');
    const requestKey = createHash('sha256').update(input instanceof Request ? input.url : input.toString())
      .update('\0').update(init.body).digest('hex');
    const failure = recentFailures.get(requestKey);
    if (failure?.terminal || (failure?.attempts ?? 0) >= 3) {
      throw pause(failure?.terminal ? 'The provider rejected the request. Check the model, credentials and allowance.' :
        'The provider did not respond successfully after two retries.');
    }
    const recordFailure = (terminal: boolean) => {
      if (recentFailures.size >= 64 && !recentFailures.has(requestKey)) recentFailures.delete(recentFailures.keys().next().value!);
      recentFailures.set(requestKey, { attempts: (recentFailures.get(requestKey)?.attempts ?? 0) + 1, terminal });
    };
    const requestId = crypto.randomUUID();
    try { await ledger('/reserve', requestId, tokens); }
    catch (error) { throw pause(error instanceof Error ? error.message : 'The task allowance could not be verified.'); }
    // A redirect would be another outbound attempt without a reservation.
    worker[sentRequest] = true;
    let res: Response;
    try { res = await networkFetch(input, { ...init, headers, redirect: 'error' }); }
    catch (error) { recordFailure(false); throw error; }
    if (res.ok) recentFailures.delete(requestKey);
    else recordFailure([400, 401, 402, 403, 404, 413, 422].includes(res.status));
    return observeResponse(res, (amount, cachedInput) => ledger('/settle', requestId, amount, cachedInput));
  }

  return {
    async config(config: Config) {
      // The desktop process supplies a deny-by-default provider allowlist in its
      // inline config. If OpenCode skips a missing/broken plugin, it cannot
      // resolve a real provider, even if *both* generated guard plugins failed.
      if (!providerId || !config.enabled_providers?.includes('opendeskmate-budget-guard-pending')) return;
      const providers = config.provider ??= {};
      const provider = providers[providerId] ??= {};
      const options = provider.options ??= {};
      // A custom transport may do more than HTTP (authentication, signing, etc.).
      // Leave it intact; the hook below refuses an unguarded model request.
      if (!options.fetch) options.fetch = guardedFetch as typeof fetch;
      if (options.fetch === guardedFetch) {
        config.enabled_providers = [providerId];
        (globalThis as Record<symbol, unknown>)[Symbol.for('opendeskmate.build-budget-transport')] = true;
      }
    },
    async 'chat.headers'({ sessionID, message, model, provider }: { sessionID: string; message?: { id?: string }; model: Model; provider: { options?: ProviderOptions } },
      { headers }: { headers: Record<string, string> }) {
      if (!sessionId) {
        sessionId = sessionID;
        // The native CLI can exit before it flushes step_start/text. Preserve the
        // session ID so the desktop can recover this turn's result from its export.
        process.stdout.write(JSON.stringify({
          type: 'step_start', sessionID, part: { type: 'step-start', id: crypto.randomUUID(), sessionID, messageID: message?.id },
        }) + '\n');
      }
      if (process.env.OPENCODE_EXPERIMENTAL_NATIVE_LLM !== 'false' ||
          model.providerID !== providerId || !supportedSdks.has(model.api.npm) ||
          provider.options?.fetch !== guardedFetch) {
        throw pause('This model transport cannot verify the Build token limit.');
      }
      let ticket = modelTickets.get(model);
      if (!ticket) {
        ticket = crypto.randomUUID();
        modelTickets.set(model, ticket);
        tickets.set(ticket, model);
      }
      headers[ticketHeader] = ticket;
    },
  };
}
