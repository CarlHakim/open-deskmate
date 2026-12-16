import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import type { createToolScopeRegistry } from '../../runtime/task-tool-scope';

type Registry = ReturnType<typeof createToolScopeRegistry>;

/** Synthetic app account. No access to local profiles, real credentials or external services. */
export function createAppFixture(registry: Registry) {
  const instance = randomUUID();
  const evidence = randomUUID();
  const server = http.createServer(async (req,res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST' || !registry.resolveToolScope(req.headers)?.build) return reply(403,{ok:false});
    if (req.url === '/plugins/tools/list') return reply(200,{ok:true,tools:[]});
    if (req.url === '/app-connectors/list') {
      return reply(200,{ok:true,connectors:[{connectorId:'obsidian',instanceId:instance,access:'read'}]});
    }
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 4096) return reply(413,{ok:false});
    }
    try {
      const input = JSON.parse(raw);
      const sample = { connector: 'telegram', connectorInstanceId: instance };
      if (req.url === '/messaging/list') return reply(200,{ ok:true, connectors:[sample] });
      if (input.connector === sample.connector && input.connectorInstanceId === instance) {
        if (req.url === '/messaging/discover') return reply(200,{ok:true,...sample,actions:[
          {action:'list_contacts',risk:'read',requiresApproval:false,inputSchema:{properties:{}}}
        ]});
        if (req.url === '/messaging/execute' && input.action === 'list_contacts') {
          return reply(200,{ok:true,...sample,action:input.action,detail:'Read contacts',data:[evidence]});
        }
        // An HTTP success without an actual delivery must never be treated as a send.
        return reply(200,{ok:true,...sample,action:'send',targetId:'demo',targetKind:'dm',detail:'Suppressed',deliveryId:evidence,deliveryStatus:'filtered'});
      }
      const receipt = { ok:true, connector:'obsidian', connectorInstanceId:instance };
      if (input.connector !== 'obsidian' || input.connectorInstanceId !== instance) return reply(403,{ok:false});
      if (req.url === '/app-connectors/discover') return reply(200,{...receipt,actions:[
        {action:'read_note',risk:'read',requiresApproval:false,inputSchema:{required:['path'],properties:{path:{type:'string'}}}}
      ]});
      if (req.url === '/app-connectors/execute' && input.action === 'read_note' && input.args?.path === 'demo.md') {
        return reply(200,{...receipt,action:'read_note',detail:'Read demo.md',data:{content:evidence}});
      }
      return reply(403,{ok:false,error:'access_denied'});
    } catch { return reply(400,{ok:false}); }
  });
  server.listen(0,'127.0.0.1');
  return {server,instance,evidence};
}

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
