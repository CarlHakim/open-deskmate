// This module is copied verbatim into OpenCode's plugin directory. Keep it self-contained.
import { zstdDecompressSync } from 'node:zlib';
import { createHash } from 'node:crypto';
type Model = { providerID: string; limit: { input?: number; context: number; output: number } };
type Usage = Record<string, unknown>;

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
    const usage = object(response.usage ?? event.usage ?? message.usage ?? object(event.interaction).usage);
    const google = object(event.usageMetadata);
    // OpenAI and Gemini totals already include cache reads and reasoning. Anthropic
    // sends disjoint input counters at stream start and a cumulative output at the end.
    const reported = usage.total_tokens ?? google.totalTokenCount;
    if (integer(reported) && reported > 0) total = reported;
    const read = object(usage.prompt_tokens_details).cached_tokens ?? object(usage.input_tokens_details).cached_tokens ??
      usage.total_cached_tokens ?? usage.cache_read_input_tokens ?? usage.prompt_cache_hit_tokens ?? google.cachedContentTokenCount;
    if (integer(read)) cachedInput = read;
    if (integer(usage.input_tokens) && (event.type === 'message_start' || event.type === 'message')) {
      const read = usage.cache_read_input_tokens ?? 0;
      const write = usage.cache_creation_input_tokens ?? 0;
      if (integer(read) && integer(write)) input = usage.input_tokens + read + write;
    }
    if (integer(usage.output_tokens)) output = usage.output_tokens;
    if (event.type === 'message_stop' || event.type === 'response.completed' || event.event_type === 'interaction.complete' ||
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
  if (!process.env.OPENDESKMATE_BUILD_BUDGET_URL) throw new Error('Missing Build allowance.');
  const address = process.env.OPENDESKMATE_BUILD_BUDGET_URL;
  const secret = process.env.OPENDESKMATE_BUILD_BUDGET_KEY;
  const providerId = process.env.OPENDESKMATE_BUILD_BUDGET_PROVIDER;
  const recentFailures = new Map<string, { attempts: number; terminal: boolean }>();
  const networkFetch = globalThis.fetch;
  const worker = globalThis as Record<symbol, unknown>;
  const sentRequest = Symbol.for('opendeskmate.build-budget-request-sent');
  function pause(message: string): Error {
    return new Error('Build paused before sending a model request. ' + message);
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

  async function guardedFetch(input: Request, model: Model): Promise<Response> {
    const bytes = await input.clone().arrayBuffer();
    const encoding = input.headers.get('content-encoding');
    if (encoding && encoding !== 'zstd' && encoding !== 'identity') throw pause('Unsupported request encoding.');
    const decoded = encoding === 'zstd' ? zstdDecompressSync(Buffer.from(bytes), { maxOutputLength: 128 * 1024 * 1024 }) : bytes;
    const init = { method: input.method, body: bytes, headers: input.headers, signal: input.signal };
    // The CLI can keep running when an optional plugin fails to load. Do this
    // check after plugin initialization and before reserving or spending tokens.
    if (process.env.OPENDESKMATE_REQUIRE_ACTION_RECOVERY === '1' &&
        worker[Symbol.for('opendeskmate.build-action-recovery-ready')] !== true) {
      throw pause('The shell recovery guard did not load. Restart Build Mode to restore it.');
    }
    const headers = new Headers(input.headers);
    if (!model?.limit || model.providerID !== providerId || init.method !== 'POST') {
      throw pause('This provider request has no verified token bound.');
    }
    const body = object(JSON.parse(new TextDecoder().decode(decoded)));
    const path = new URL(input.url).pathname;
    if (!/(?:\/chat\/completions|\/messages|\/responses|:(?:streamGenerateContent|generateContent)|\/interactions(?::createPerUserQuota)?)\/?$/.test(path) ||
        (body.n !== undefined && body.n !== 1) || (body.best_of !== undefined && body.best_of !== 1) ||
        (object(body.generationConfig).candidateCount ?? 1) !== 1) {
      throw pause('This provider operation cannot be bounded as a single model request.');
    }
    // The verified provider/model input ceiling bounds *all* assembled history,
    // tool schemas, images and hidden framing. A byte/character estimate does not.
    let inputLimit = model.limit.input || model.limit.context;
    const url = new URL(input.url);
    // Use the provider's counter only for stateless, immutable input with local
    // function tools. Never forward a subscription credential to another origin.
    if (url.href === 'https://api.openai.com/v1/responses' && providerId === 'openai' &&
        body.input && !body.previous_response_id && !body.conversation && !body.prompt &&
        (!body.tools || (Array.isArray(body.tools) && body.tools.every(t => object(t).type === 'function'))) &&
        !/"(?:input_image|input_file|input_audio)"/.test(JSON.stringify(body.input))) {
      try {
        const countHeaders = new Headers(headers);
        countHeaders.delete('content-encoding');
        countHeaders.delete('content-length');
        const { stream, stream_options, max_output_tokens, store, ...payload } = body;
        const response = await networkFetch(url.href + '/input_tokens', {
          headers: countHeaders, method: 'POST', redirect: 'error', body: JSON.stringify(payload),
          signal: AbortSignal.any([input.signal, AbortSignal.timeout(5000)]),
        });
        const count = object(await response.json());
        if (response.ok && count.object === 'response.input_tokens' && integer(count.input_tokens) && count.input_tokens > 0)
          inputLimit = Math.min(inputLimit, count.input_tokens);
      } catch { /* Offline or unsupported counter: retain the full input ceiling. */ }
    }
    // Reduce oversized generation defaults on the wire, never just in the ledger.
    if (url.origin === 'https://api.deepseek.com' && /\/chat\/completions$/.test(path) &&
        (!encoding || encoding === 'identity') && integer(body.max_tokens) && body.max_tokens > 65536 &&
        body.max_completion_tokens === undefined && body.max_tokens === model.limit.output) {
      body.max_tokens = 65536;
      init.body = new TextEncoder().encode(JSON.stringify(body)).buffer;
      headers.delete('content-length');
    }
    const wireOutput = body.max_tokens ?? body.max_completion_tokens ?? body.max_output_tokens ??
      object(body.generationConfig).maxOutputTokens ?? model.limit.output;
    if (!integer(inputLimit) || inputLimit < 1 || !integer(wireOutput) || wireOutput < 1 ||
        !integer(model.limit.output) || model.limit.output < 1) {
      throw pause('This model has no verified input or output token ceiling.');
    }
    const tokens = inputLimit + wireOutput;
    if (!Number.isSafeInteger(tokens)) throw pause('The token ceiling is invalid.');
    const requestKey = createHash('sha256').update(input.url)
      .update('\0').update(new Uint8Array(init.body)).digest('hex');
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
    try { res = await networkFetch(input.url, { ...init, headers, redirect: 'error' }); }
    catch (error) { recordFailure(false); throw error; }
    // A structured rejection before generation is different from a lost
    // response. Keep ambiguous attempts reserved, and never retry a hard quota.
    if (res.status === 429 || res.status === 402) {
      const problem = object(await res.clone().json().catch(() => null));
      const error = object(problem.error);
      const detail = [error.code, error.type, error.status, error.message].join(' ');
      const exhausted = res.status === 402 || /insufficient_quota|exceeded your current quota|insufficient (?:credits|balance)|usage_limit_reached|token plan usage limit|billing_hard_limit|daily quota|per.day/i.test(detail);
      if (!problem.usage && !problem.usageMetadata && !error.usage &&
          /insufficient_quota|rate_limit_exceeded|rate_limit_error|RESOURCE_EXHAUSTED|usage_limit_reached/i.test(detail)) {
        try { await ledger('/settle', requestId, 0); } catch { /* Stay reserved on ledger failure. */ }
      }
      if (exhausted) {
        recordFailure(true);
        throw pause('The model provider reported an exhausted usage quota. Switch models or retry after it resets.');
      }
      // OpenCode handles the provider's Retry-After. The v2 retry hook caps
      // attempts and wait time. Every new attempt requires its own reservation.
    }
    if (res.ok) recentFailures.delete(requestKey);
    else recordFailure([400, 401, 402, 403, 404, 413, 422].includes(res.status));
    return observeResponse(res, (amount, cachedInput) => ledger('/settle', requestId, amount, cachedInput));
  }

  worker[Symbol.for('opendeskmate.build-budget-transport')] = true;
  return { guardedFetch };

}
