// The npm mirror does not carry this version. Use the official Windows release.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const zipHash = '0072544b2a8bc9c8abbd866c7989bf41e70e8ff003b077acec8edbe63e7fe430';
const exeHash = 'd0861603553b7c5d247c7ade3b012cfada9214fd3d12b48dc43c64299e33b049';
if (process.platform !== 'win32') return;
const manifest = require.resolve('opencode-ai/package.json');
if (require(manifest).version !== '2.5.1' || process.arch !== 'x64') throw Error('Expected OpenCode 2.5.1 on Windows x64.');
const bin = path.join(path.dirname(manifest), 'bin');
const target = path.join(bin, 'opencode.exe');
if (fs.existsSync(target) && hash(target) === exeHash) return;
fs.mkdirSync(bin, { recursive: true });
const dir = fs.mkdtempSync(path.join(bin, 'install-'));
try {
  const run = (tool, args) => execFileSync(path.join(process.env.SystemRoot, 'System32', tool), args, { cwd: dir, windowsHide: true });
  run('curl.exe', ['--fail', '--location', '--retry', '2', '--max-time', '300', '--silent', '--show-error',
    'https://github.com/anomalyco/opencode/releases/download/v2.5.1/opencode-windows-x64.zip', '-o', 'runtime.zip']);
  if (hash(path.join(dir, 'runtime.zip')) !== zipHash) throw Error('OpenCode archive hash mismatch');
  run('tar.exe', ['-xf', 'runtime.zip', 'opencode.exe']);
  const exe = path.join(dir, 'opencode.exe');
  if (hash(exe) !== exeHash) throw Error('OpenCode executable hash mismatch');
  fs.renameSync(exe, target);
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
