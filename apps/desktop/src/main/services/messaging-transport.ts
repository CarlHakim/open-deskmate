export function providerUrl(base: string, endpoint: string, query?: Record<string, unknown>) {
  const origin = new URL(base);
  if (
    (origin.protocol !== 'https:' &&
      !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname))) ||
    origin.username ||
    origin.password ||
    origin.hash ||
    origin.search
  )
    throw Error('Use an HTTPS provider address or local bridge without embedded credentials.');
  if (!/^\/[^/]/.test(endpoint) || /[\\?#\x00-\x1f]/.test(endpoint) || /(^|\/)\.{1,2}(\/|$)/.test(endpoint)) {
    throw Error('Invalid messaging endpoint.');
  }
  const url = new URL(base.replace(/\/+$/, '') + endpoint);
  if (url.origin !== origin.origin || !url.pathname.startsWith(origin.pathname.replace(/\/+$/, '') + '/'))
    throw Error('Messaging request outside configured provider.');
  for (const [key, value] of Object.entries(query ?? {}))
    if (value !== undefined) url.searchParams.set(key, String(value));
  return url;
}
export async function bounded(response: Response, limit: number) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw Error('Provider result exceeds the size limit. Narrow the request.');
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw Error('Provider result exceeds the size limit. Narrow the request.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
