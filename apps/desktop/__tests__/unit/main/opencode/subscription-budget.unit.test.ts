import { afterEach, expect, it, vi } from 'vitest';
import { zstdCompressSync } from 'node:zlib';
import transport from '@main/opencode/build-budget-transport';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  for (const key of ['build-budget-transport', 'build-budget-request-sent']) {
    Reflect.deleteProperty(globalThis, Symbol.for('opendeskmate.' + key));
  }
});

it.each(['deepseek', 'openai', 'fallback'])('bounds the actual outbound request for %s', async mode => {
  const providerID = mode === 'deepseek' ? mode : 'openai';
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_PROVIDER', providerID);
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_URL', 'http://127.0.0.1:1234');
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_KEY', 'local-fixture');
  const url = mode === 'deepseek' ? 'https://api.deepseek.com/chat/completions' : 'https://api.openai.com/v1/responses';
  let reserved = 0;
  vi.stubGlobal('fetch', async (target: string, init: RequestInit) => {
    if (target.endsWith('/input_tokens')) return Response.json(mode === 'fallback' ? {} : { object:'response.input_tokens', input_tokens:123 });
    if (target.endsWith('/reserve')) reserved = JSON.parse(String(init.body)).tokens;
    if (target === url) {
      expect(reserved).toBe(mode === 'openai' ? 256123 : mode === 'deepseek' ? 1065536 : 1256000);
      if (mode === 'deepseek') expect(JSON.parse(new TextDecoder().decode(init.body as ArrayBuffer)).max_tokens).toBe(65536);
    }
    return Response.json({});
  });
  const { guardedFetch } = await transport();
  await guardedFetch(new Request(url, {method:'POST', body:JSON.stringify(mode === 'deepseek' ?
    {max_tokens:256000, messages:[]} : {input:'abc', max_output_tokens:256000})}), {providerID,limit:{context:1000000,output:256000}});
  expect(reserved).toBeGreaterThan(0);
});

it.each(['openai', 'google-ai-plan'])('reserves and settles %s requests including cached tokens', async providerID => {
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_PROVIDER', providerID);
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_URL', 'http://127.0.0.1:1234');
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_KEY', 'local-fixture');
  const google = providerID === 'google-ai-plan';
  const url = google ? 'https://fixture.invalid/v1beta/interactions:createPerUserQuota' : 'https://fixture.invalid/backend-api/codex/responses';
  const payload = JSON.stringify({ model: 'test' });
  const body = google ? Buffer.from(payload) : zstdCompressSync(payload);
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (target: string, init: RequestInit) => {
    const route = new URL(target).pathname;
    calls.push(route);
    if (target === url) {
      expect(Buffer.from(init.body as ArrayBuffer)).toEqual(body);
      const event = google
        ? { event_type: 'interaction.complete', interaction: { usage: { total_tokens: 73, total_cached_tokens: 25 } } }
        : { type: 'response.completed', response: { usage: { total_tokens: 73, input_tokens_details: { cached_tokens: 25 } } } };
      return new Response('data: ' + JSON.stringify(event) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }
    const record = JSON.parse(String(init.body));
    if (route === '/reserve') expect(record.tokens).toBe(5000);
    if (route === '/settle') expect(record).toMatchObject({ tokens: 73, cachedInput: 25 });
    return new Response('{}');
  });
  const guard = await transport();
  const response = await guard.guardedFetch(new Request(url, { method: 'POST', body,
    headers: google ? {} : { 'content-encoding': 'zstd' } }), { providerID, limit: { context: 4000, output: 1000 } });
  await response.text();
  expect(calls).toEqual(['/reserve', new URL(url).pathname, '/settle']);
});

it('distinguishes quota exhaustion from a retryable throttle and retains accounting', async () => {
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_PROVIDER', 'openai');
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_URL', 'http://127.0.0.1:1234');
  vi.stubEnv('OPENDESKMATE_BUILD_BUDGET_KEY', 'local-fixture');
  const settled: number[] = [];
  let calls = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('responses')) return Response.json({ error: {
      code: calls++ === 0 ? 'rate_limit_exceeded' : 'insufficient_quota',
    } }, { status: 429, headers: { 'Retry-After': '3' } });
    if (url.endsWith('settle')) settled.push(JSON.parse(String(init.body)).tokens);
    return new Response('{}');
  });
  const guard = await transport();
  const send = () => guard.guardedFetch(new Request('https://fixture.invalid/responses', { method: 'POST', body: '{}' }),
    { providerID: 'openai', limit: { context: 1000, output: 100 } });
  expect((await send()).headers.get('Retry-After')).toBe('3');
  await expect(send()).rejects.toThrow('exhausted usage quota');
  expect(settled).toEqual([0,0]);
});
