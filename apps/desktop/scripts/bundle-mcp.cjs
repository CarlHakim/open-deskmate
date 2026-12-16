const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { build } = require('esbuild');

const servers = [
  'file-permission', 'node-tools', 'memory-tools', 'canvas',
  'ask-user-question', 'build-runtime-tools', 'tool-discovery',
];

// Each CLI turn starts these in separate processes. Bundle their JS dependencies
// once at packaging time, leaving native SQLite next to its original node_modules.
async function bundleMcp(output) {
  const skills = path.join(__dirname, '..', 'skills');
  await build({
    entryPoints: Object.fromEntries(servers.map(name => [name + '/server', path.join(skills, name, 'src', 'index.ts')])),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    outdir: output,
    outExtension: { '.js': '.mjs' },
    external: ['better-sqlite3'],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
}

// Exercise the actual packaged entry points, not the source tree's module
// resolution. A healthy desktop window alone does not establish tool readiness.
function verifyMcp(skills, electron, node) {
  const binDir = path.dirname(node);
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_BIN_PATH: binDir,
    PATH: binDir + path.delimiter + process.env.PATH };
  const input = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {},
      clientInfo: { name: 'package-check', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list', params: {} },
  ].map(request => JSON.stringify({ jsonrpc: '2.0', ...request }) + '\n').join('');
  for (const name of servers) {
    const cwd = path.join(skills, name);
    const runtime = name === 'memory-tools' ? node : electron;
    const output = execFileSync(runtime, [path.join(cwd, 'server.mjs')], {
      cwd, env, input, encoding: 'utf8', windowsHide: true, timeout: 20000,
    });
    const replies = output.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    if (!replies.find(r => r.id === 1)?.result || !replies.find(r => r.id === 2)?.result?.tools?.length) {
      throw new Error('Packaged tool server failed to list tools: ' + name);
    }
  }
}

module.exports = { bundleMcp, verifyMcp };
