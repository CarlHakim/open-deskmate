import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

// Node's Dirent doesn't expose Windows hidden/system attributes. Pass paths as JSON on
// stdin, never as commands or parameters, and check all candidates in one bounded batch.
async function hiddenEntries(paths: string[]): Promise<Set<string>> {
  if (process.platform !== 'win32' || !paths.length) return new Set();
  const program = [
    '$ErrorActionPreference="Stop"',
    '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)',
    '$items=(ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()))',
    '$items=@($items)',
    'for ($i=0; $i -lt $items.Length; $i++) {',
    '  try { if ([IO.File]::GetAttributes($items[$i]) -band 1030) { $i } } catch { $i }',
    '}',
  ].join('\n');
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Cannot verify vault file attributes. Check local Windows permissions.'));
    const processCheck = execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-Command', program],
      { timeout: 5000, windowsHide: true, maxBuffer: 8192, encoding: 'utf8' },
      (error, output) => {
        if (error) return fail();
        resolve(
          new Set(
            output
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map((index) => paths[Number(index)]),
          ),
        );
      },
    );
    processCheck.stdin?.on('error', fail);
    processCheck.stdin?.end(JSON.stringify(paths));
  });
}

function safeName(part: string) {
  return (
    !!part &&
    !part.startsWith('.') &&
    !/[:\\/\x00-\x1f]|[. ]$/.test(part) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
  );
}

async function resolvePath(vault: string, value: unknown, folder = false) {
  const relativePath = typeof value === 'string' ? value : '';
  const parts = relativePath.split(/[\\/]/);
  if (
    !relativePath ||
    relativePath.length > 512 ||
    path.isAbsolute(relativePath) ||
    parts.length > 64 ||
    !parts.every(safeName) ||
    (!folder && !/\.md$/i.test(relativePath))
  ) {
    throw new Error(
      'Provide a vault-relative ' + (folder ? 'folder' : 'Markdown note (.md)') + ' outside hidden directories.',
    );
  }
  let absolutePath = fs.realpathSync(vault);
  const existing: string[] = [];
  for (const [i, part] of parts.entries()) {
    absolutePath = path.join(absolutePath, part);
    const stat = fs.lstatSync(absolutePath, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isSymbolicLink() || (folder || i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1)) {
      throw new Error('Only regular files and directories are supported. Linked paths are not allowed.');
    }
    existing.push(absolutePath);
  }
  if ((await hiddenEntries(existing)).size) throw new Error('Hidden files, links and system folders are not supported.');
  // Recheck synchronously after the Windows attribute query, before any file operation.
  let check = fs.realpathSync(vault);
  for (const part of parts) {
    check = path.join(check, part);
    const stat = fs.lstatSync(check, { throwIfNoEntry: false });
    if (stat && (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1))) throw new Error('Vault path changed.');
  }
  if (check !== absolutePath) throw new Error('Vault path changed.');
  return { relativePath, absolutePath };
}

export async function listVaultNotes(vault: string, args: Record<string, unknown>, search: boolean) {
  const query = search && typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  if (search && !query) throw new Error('Provide a note name to search for.');
  const folder = args.folder
    ? await resolvePath(vault, args.folder, true)
    : { relativePath: '', absolutePath: fs.realpathSync(vault) };
  const limit = Number(args.limit ?? 50);
  const offset = Number(args.offset ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset >= 10000) {
    throw new Error('Use a limit of 1–100 and an offset below 10000.');
  }
  const candidates: { path: string; kind: string; index: number; absolute: string }[] = [];
  let index = 0;
  let more = false;
  const dir = await fs.promises.opendir(folder.absolutePath);
  for await (const item of dir) {
    if (index >= Math.min(offset + 1000, 10000) || candidates.length >= 100) {
      more = true;
      break;
    }
    index++;
    if (index <= offset || item.isSymbolicLink() || !safeName(item.name)) continue;
    const directory = item.isDirectory();
    if (directory ? search : !item.isFile() || !/\.md$/i.test(item.name) || !item.name.toLowerCase().includes(query))
      continue;
    const relative = path.posix.join(folder.relativePath.replaceAll('\\', '/'), item.name);
    if (relative.length > 512) continue;
    const absolute = path.join(folder.absolutePath, item.name);
    const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || (!directory && (!stat.isFile() || stat.nlink > 1))) continue;
    candidates.push({ path: relative, kind: directory ? 'folder' : 'note', index, absolute });
  }
  const hidden = await hiddenEntries(candidates.map((item) => item.absolute));
  const entries = [];
  let chars = 0;
  for (const item of candidates) {
    if (hidden.has(item.absolute)) continue;
    chars += item.path.length + 64;
    if (entries.length >= limit || chars > 18000) {
      index = item.index - 1;
      more = true;
      break;
    }
    entries.push({ path: item.path, kind: item.kind });
  }
  return { entries, nextOffset: more && index < 10000 ? index : null, truncated: more && index >= 10000 };
}

export const vaultNotePath = (vault: string, value: unknown) => resolvePath(vault, value);

export function appendVaultNote(filename: string, content: unknown) {
  if (typeof content !== 'string' || !content.trim() || Buffer.byteLength(content) > 1024 * 1024) {
    throw new Error('Provide nonempty Markdown content up to 1 MiB.');
  }
  const fd = fs.openSync(filename, fs.constants.O_WRONLY | fs.constants.O_APPEND);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink > 1 || stat.size + Buffer.byteLength(content) > 16 * 1024 * 1024) {
      throw new Error('Append requires an existing regular Markdown note of at most 16 MiB.');
    }
    fs.writeFileSync(fd, content, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}
