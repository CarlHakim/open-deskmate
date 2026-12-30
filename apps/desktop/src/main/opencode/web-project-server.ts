import { randomBytes } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import type { WebRun } from '../services/desk-web/tasks-policy';
import { onDeviceClosed } from '../services/desk-web/events';
import { projectPath } from '../services/desk-web/project-path';

const folder = {
  type: 'string',
  description: 'Optional project-relative folder using / separators. Omit for the project root.',
  maxLength: 720,
};
const catalog = [
  {
    name: 'list',
    description: 'List visible files and folders one level deep inside this project. Results are project-relative.',
    inputSchema: {
      type: 'object',
      properties: {
        path: folder,
        offset: { type: 'integer', minimum: 0, description: 'Use nextOffset for another page.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search',
    description:
      'Find project files by name or literal text, ignoring case. Search a smaller folder if results are limited. Large files and generated directories are skipped.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { path: folder, query: { type: 'string', minLength: 1, maxLength: 160 } },
      additionalProperties: false,
    },
  },
];
const reviewSchema = { type: 'object', properties: {}, additionalProperties: false };
const reviewTools = [
  {
    name: 'check',
    description:
      'Scan this project for JS, TS and JSON syntax errors and merge conflict markers. This limited check does not run tests, scripts or a build.',
    inputSchema: reviewSchema,
  },
  {
    name: 'git_status',
    description:
      'Read this project’s Git branch and compare tracked files to the staging area. Excludes staged and untracked changes. Does not launch Git.',
    inputSchema: reviewSchema,
  },
];

type Row = { name: string; folder?: boolean; line?: string };
async function inspect(run: WebRun, name: string, input: Record<string, unknown>, root: string) {
  if (name === 'check' || name === 'git_status') {
    if (
      !run.tools?.inspect ||
      !run.review ||
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).length
    )
      throw Error('Unsupported project review.');
    const report = await run.review(name);
    const entries = 'issues' in report ? report.issues : report.files;
    let remaining = 6000;
    for (const [index, entry] of entries.entries()) {
      remaining -= JSON.stringify(entry).length + 1;
      if (remaining < 0) {
        entries.length = index;
        report.truncated = true;
        break;
      }
    }
    return report;
  }
  const list = name === 'list';
  if (!list && name !== 'search') throw Error('Unsupported tool');
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => k !== 'path' && k !== (list ? 'offset' : 'query'))
  )
    throw Error('Invalid arguments');
  const folder = input.path === '.' || input.path === undefined ? '' : input.path;
  if (typeof folder !== 'string' || (folder && !lstatSync(projectPath(root, folder)).isDirectory()))
    throw Error('Choose a project directory');
  const offset = list && input.offset !== undefined ? input.offset : 0;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid offset');
  const rows = (await run.inspect!(list ? 'tree' : 'search', { path: folder, query: input.query })) as Row[];
  // A file name match alone (unlike a content match) does not open the file in
  // the browser handler. Validate even those names before sharing with a model.
  const entries: Row[] = [];
  let length = 0;
  let index = offset;
  for (; index < rows.length; index++) {
    const row = rows[index];
    try {
      projectPath(root, row.name);
    } catch {
      continue;
    }
    const size = JSON.stringify(row).length;
    if (length + size > 6000 || entries.length >= 100) break;
    entries.push(row);
    length += size;
  }
  return {
    entries,
    ...(list && index < rows.length && { nextOffset: index }),
    ...(!list && (rows.length >= 100 || index < rows.length) && { limited: true }),
  };
}

// A stateless Streamable HTTP MCP endpoint for a single OpenCode process.
// No gateway, browser cookie, generic filesystem RPC or user-supplied root.
// The CLI receives a fresh capability via its environment, never the prompt
// or the generated config. The same lease checks native file tools in v2.
export async function startWebProjectServer(run: WebRun) {
  const root = run.tools?.root;
  if (!root || !run.inspect) throw Error('Choose an accessible Web project.');
  const tools = run.tools?.inspect && run.review ? [...catalog, ...reviewTools] : catalog;
  const identity = lstatSync(root, { bigint: true });
  let active = true;
  const check = () => {
    if (!active) throw Error('The task has ended.');
    run.check();
    const current = lstatSync(root, { bigint: true });
    if (
      !current.isDirectory() ||
      current.isSymbolicLink() ||
      current.dev !== identity.dev ||
      current.ino !== identity.ino ||
      current.birthtimeNs !== identity.birthtimeNs ||
      path.relative(root, realpathSync.native(root))
    )
      throw Error('The project was replaced. Open it again.');
  };
  check();
  const key = randomBytes(32).toString('base64url');
  let host = '';
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10000 }, async (req, res) => {
    const reject = (status: number) => res.writeHead(status).end();
    if (
      req.headers.host !== host ||
      req.headers.origin !== undefined ||
      req.headers['sec-fetch-site'] !== undefined ||
      req.headers.authorization !== 'Bearer ' + key
    )
      return reject(403);
    if (req.method !== 'POST') return reject(405);
    try {
      check();
      if (req.url === '/access') return reject(204);
      if (req.url !== '/mcp') return reject(404);
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        if ((bytes += chunk.length) > 16384) return reject(413);
        chunks.push(chunk);
      }
      const { id, method, params, jsonrpc } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      check();
      if (jsonrpc !== '2.0') return reject(400);
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') return reject(202);
      if (typeof id !== 'number' && typeof id !== 'string') return reject(400);
      const reply = (data: object) => {
        check();
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ jsonrpc, id, ...data }));
      };
      if (method === 'initialize')
        return reply({
          result: {
            protocolVersion: ['2025-03-26', '2025-06-18', '2025-11-25'].includes(params?.protocolVersion)
              ? params.protocolVersion
              : '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'project', version: '1.0.0' },
          },
        });
      if (method === 'ping') return reply({ result: {} });
      if (method === 'tools/list') return reply({ result: { tools } });
      if (method !== 'tools/call') return reply({ error: { code: -32601, message: 'Method not found' } });
      try {
        const result = await inspect(run, params.name, params.arguments ?? {}, root);
        return reply({ result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
      } catch {
        return reply({
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text:
                  params?.name === 'check' || params?.name === 'git_status'
                    ? 'Review unavailable. Use no arguments and check project inspection access. If a review is already running, wait for it to finish.'
                    : 'Choose a visible project folder, use a literal query up to 160 characters, or narrow the search to fewer than 4,000 entries.',
              },
            ],
          },
        });
      }
    } catch {
      if (!res.headersSent) reject(403);
    }
  });
  server.maxConnections = 12;
  server.setTimeout(15000);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const close = () => {
    if (!active) return;
    active = false;
    unsubscribe();
    server.close();
    server.closeAllConnections();
  };
  const unsubscribe = onDeviceClosed((id) => {
    if (id === run.deviceId) close();
  });
  try {
    check();
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('Unable to serve project tools.');
    host = '127.0.0.1:' + addr.port;
    return { close, url: 'http://' + host + '/mcp', key };
  } catch (error) {
    close();
    throw error;
  }
}
