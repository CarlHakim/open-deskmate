import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import type { createToolScopeRegistry } from '../../runtime/task-tool-scope';

type Registry = ReturnType<typeof createToolScopeRegistry>;

/** Only this read-only endpoint and the two synthetic log rows exist in a trial. */
export function createRuntimeLogsFixture(registry: Registry) {
  const rows = [randomUUID(), randomUUID()];
  let fault: 'unavailable' | 'wrong-output' | undefined;
  const server = http.createServer(async (req, res) => {
    function reply(status: number, body: unknown) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    }
    if (!registry.resolveToolScope(req.headers)?.build) return reply(403, { ok: false, error: 'Expired fixture lease' });
    if (req.method !== 'POST' || req.url !== '/build-runtime/get_runtime_logs') return reply(404, { ok: false });
    if (fault === 'unavailable') return reply(503, { ok: false, error: 'Log service unavailable' });
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 4096) return reply(413, { ok: false });
    }
    let cursor: number;
    try {
      const request = JSON.parse(raw);
      if (![0, 1].includes(request.cursor) || request.limit !== 1) return reply(400, { ok: false });
      cursor = request.cursor;
    } catch { return reply(400, { ok: false }); }
    reply(200, {
      ok: true, logs: [{ line: fault === 'wrong-output' ? 'wrong row' : rows[cursor] }],
      nextCursor: cursor + 1, truncated: cursor === 0,
    });
  });
  server.listen(0, '127.0.0.1');
  return {
    server, rows,
    setFault(value?: typeof fault) { fault = value; },
  };
}

export async function listeningPort(server: http.Server) {
  if (!server.listening) await once(server, 'listening');
  return String((server.address() as AddressInfo).port);
}

export function closeLocalServer(server: http.Server) {
  const closed = new Promise<void>(resolve => server.close(() => resolve()));
  server.closeAllConnections();
  return closed;
}
