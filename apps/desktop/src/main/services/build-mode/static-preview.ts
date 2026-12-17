// Standalone child process, launched with the bundled Node runtime.
import { createServer } from 'node:http';
import { realpathSync, createReadStream, statSync } from 'node:fs';
import path from 'node:path';

const root = realpathSync(process.cwd());
const port = Number(process.env.PORT);
const types = new Map(Object.entries({
  '.html': 'text/html', '.htm': 'text/html', '.svg': 'image/svg+xml', '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.gif': 'image/gif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.avif': 'image/avif',
}));
createServer((req, res) => {
  const deny = () => res.writeHead(404).end();
  if (req.headers.host !== '127.0.0.1:' + port || !['HEAD', 'GET'].includes(req.method ?? '')) return deny();
  try {
    let name = decodeURIComponent((req.url ?? '/').split('?')[0]).slice(1);
    if (!name) name = 'index.html';
    if (/[\\:\0]/.test(name) || name.split('/').some(s => !s || s.startsWith('.') || s === 'node_modules')) return deny();
    const type = types.get(path.extname(name).toLowerCase());
    if (!type) return deny();
    const file = realpathSync(path.join(root, name));
    if (file !== path.join(root, name) || !file.startsWith(root + path.sep) || !statSync(file).isFile()) return deny();
    res.writeHead(200, {
      'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-site',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'",
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch { deny(); }
}).listen(port, '127.0.0.1', () => console.log('Static preview http://127.0.0.1:' + port));
