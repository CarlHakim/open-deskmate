import fs from 'node:fs';
import path from 'node:path';
import { projectPath, hidden, secret, segments } from './project-path';
import { createHash, randomUUID } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { undoVerifiedFile } from '../build-mode/undo-file';
import type { WebContext } from './context';

const transferLimit = 24 * 1024 * 1024;
const editorLimit = 2 * 1024 * 1024;

function readBytes(file: string, limit: number) {
  const inspected = fs.lstatSync(file, { bigint: true });
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.ino !== inspected.ino ||
      stat.dev !== inspected.dev ||
      stat.size > limit ||
      path.relative(file, fs.realpathSync.native(file))
    )
      throw Error('File changed or exceeds the size limit.');
    const data = Buffer.alloc(Number(stat.size));
    if (fs.readSync(fd, data, 0, data.length, 0) !== data.length) throw Error('File changed. Refresh and retry.');
    return data;
  } finally {
    fs.closeSync(fd);
  }
}

export function readText(root: string, name: string) {
  const data = readBytes(projectPath(root, name), editorLimit);
  if (data.includes(0)) throw Error('Use Download for binary files.');
  return {
    text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data),
    version: createHash('sha256').update(data).digest('hex'),
  };
}

export function saveText(root: string, name: string, version: string, text: string) {
  if (Buffer.byteLength(text) > editorLimit || text.includes('\0')) throw Error('Edit UTF-8 files up to 2 MB.');
  const current = readText(root, name);
  if (current.version !== version) return { conflict: true, ...current };
  // The desktop undo primitive verifies the original bytes again after claiming
  // the file and publishes exclusively, so a concurrent recreation wins.
  if (!undoVerifiedFile(root, projectPath(root, name), randomUUID(), text, current.text)) {
    return { conflict: true, ...readText(root, name) };
  }
  return { conflict: false, text, version: createHash('sha256').update(text).digest('hex') };
}

function entries(root: string, directory: string) {
  const target = directory ? projectPath(root, directory) : root;
  return fs
    .readdirSync(target, { withFileTypes: true })
    .filter(
      (e) => !secret.test(e.name) && !hidden.test(e.name) && !e.isSymbolicLink() && (e.isFile() || e.isDirectory())
    )
    .map((e) => ({ name: directory ? directory + '/' + e.name : e.name, folder: e.isDirectory() }))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}

function walk(root: string, prefix: string, visit: (name: string) => boolean) {
  const dirs = [prefix];
  let scanned = 0;
  while (dirs.length) {
    for (const entry of entries(root, dirs.pop()!)) {
      if (++scanned > 4000) throw Error('Select a smaller folder (up to 4,000 entries).');
      if (entry.folder) dirs.push(entry.name);
      else if (!visit(entry.name)) return;
    }
  }
}

function unpack(root: string, destination: string, data: Buffer) {
  const target = projectPath(root, destination, true);
  if (fs.existsSync(target)) throw Error('Extract to a new folder.');
  let count = 0;
  let total = 0;
  const seen = new Set<string>();
  const files = unzipSync(data, {
    filter(entry) {
      if (++count > 1000 || (total += entry.originalSize) > transferLimit) throw Error('Archive too large.');
      const name = entry.name.replace(/\/$/, '');
      segments(destination + '/' + name);
      if (seen.has(name.toLowerCase())) throw Error('Duplicate archive entry.');
      seen.add(name.toLowerCase());
      return !entry.name.endsWith('/');
    },
  });
  if (!Object.keys(files).length) throw Error('No files found.');
  // Never extract into an existing directory, interpret symlinks or overwrite a file.
  fs.mkdirSync(projectPath(root, destination, true));
  for (const [name, bytes] of Object.entries(files)) {
    const components = segments(name);
    let dir = destination;
    for (const segment of components.slice(0, -1)) {
      dir += '/' + segment;
      const folder = projectPath(root, dir, true);
      if (!fs.existsSync(folder)) fs.mkdirSync(folder);
    }
    fs.writeFileSync(projectPath(root, destination + '/' + name, true), bytes, { flag: 'wx' });
  }
  return { count: Object.keys(files).length };
}

// A browser clipboard holds only a project-relative source and version. Inspect
// every descendant including hidden entries before a move, so a folder cannot
// smuggle links, secrets or skipped contents through a directory rename.
function clipboard(ctx: WebContext, root: string, op: string, source: string, input: Record<string, unknown>) {
  const mode = input.mode;
  if (mode !== 'copy' && mode !== 'cut') throw Error('Choose Copy or Cut.');
  const hash = createHash('sha256').update(JSON.stringify([ctx.deviceId, root, mode, source]));
  const items: Array<{ suffix: string; data?: Buffer }> = [];
  let remaining = transferLimit;
  const visit = (name: string) => {
    if (items.length >= 1000) throw Error('Select up to 1,000 project entries.');
    const file = projectPath(root, name);
    const stat = fs.lstatSync(file, { bigint: true });
    const suffix = name.slice(source.length);
    hash.update(
      JSON.stringify([
        suffix,
        String(stat.dev),
        String(stat.ino),
        String(stat.size),
        String(stat.mtimeNs),
        String(stat.ctimeNs),
      ])
    );
    if (stat.isDirectory()) {
      items.push({ suffix });
      for (const leaf of fs.readdirSync(file).sort()) visit(name + '/' + leaf);
    } else {
      const data = readBytes(file, remaining);
      remaining -= data.length;
      hash.update(data);
      items.push({ suffix, data });
    }
  };
  visit(source);
  const version = hash.digest('hex');
  if (op === 'clipboard') return { version, count: items.length, bytes: transferLimit - remaining };
  if (input.version !== version) throw Error('The source changed. Review it and select Copy or Cut again.');
  const next = input.next;
  if (typeof next !== 'string' || (mode === 'cut' && input.confirm !== next))
    throw Error('Confirm the destination.');
  const origin = projectPath(root, source);
  const destination = projectPath(root, next, true);
  if (fs.existsSync(destination)) throw Error('Destination already exists. Choose another name.');
  const relative = path.relative(origin, destination);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
    throw Error('A folder cannot be pasted inside itself.');
  }
  for (const item of items) segments(next + item.suffix);
  if (!ctx.active()) throw Error('Project access changed.');
  if (mode === 'cut') {
    // No copy/delete fallback. Keep the original in place when a move fails.
    if (items[0].data) {
      fs.linkSync(origin, destination);
      const from = fs.lstatSync(origin, { bigint: true });
      const to = fs.lstatSync(destination, { bigint: true });
      if (
        !from.isFile() ||
        !to.isFile() ||
        from.dev !== to.dev ||
        from.ino !== to.ino ||
        from.nlink !== 2n ||
        path.relative(origin, fs.realpathSync.native(origin)) ||
        path.relative(destination, fs.realpathSync.native(destination))
      )
        throw Error('The move changed. Review both files on the PC.');
      fs.unlinkSync(origin);
    } else fs.renameSync(origin, destination);
  } else {
    for (const item of items) {
      const file = projectPath(root, next + item.suffix, true);
      if (item.data) fs.writeFileSync(file, item.data, { flag: 'wx' });
      else fs.mkdirSync(file);
    }
  }
  return { path: next, count: items.length };
}

// Fixed read-only metadata. Do not run Git in a project that could inherit
// its parent's repo, and do not expose the rest of the hidden build tree.
export function projectFingerprint(root: string) {
  let packageName: string | undefined, packageVersion: string | undefined;
  let isNextProject = ['js', 'mjs', 'ts', 'cjs'].some((ext) =>
    fs.lstatSync(path.join(root, 'next.config.' + ext), { throwIfNoEntry: false })?.isFile()
  );
  if (fs.lstatSync(path.join(root, 'package.json'), { throwIfNoEntry: false })) {
    const data = readText(root, 'package.json').text;
    try {
      const pkg = JSON.parse(data.replace(/^\uFEFF/, ''));
      packageName = typeof pkg.name === 'string' ? pkg.name.slice(0, 200) : undefined;
      packageVersion = typeof pkg.version === 'string' ? pkg.version.slice(0, 100) : undefined;
      isNextProject ||= !!(pkg.dependencies?.next || pkg.devDependencies?.next);
    } catch {
      /* Malformed metadata does not make the project inaccessible. */
    }
  }
  let buildId: string | undefined;
  const next = path.join(root, '.next');
  const folder = fs.lstatSync(next, { throwIfNoEntry: false });
  if (folder) {
    if (!folder.isDirectory() || folder.isSymbolicLink() || path.relative(next, fs.realpathSync.native(next)))
      throw Error('Review the redirected build folder on the PC.');
    const file = path.join(next, 'BUILD_ID');
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry) {
      if (!entry.isFile() || entry.nlink !== 1 || entry.isSymbolicLink())
        throw Error('Invalid build identity file.');
      const id = readBytes(file, 512).toString('utf8').trim();
      if (/^[\w.-]{1,256}$/.test(id)) buildId = id;
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    packageName,
    packageVersion,
    next: { isNextProject, buildDirExists: !!folder, buildId },
  };
}

export function fileTools(ctx: WebContext, root: string, op: string, input: Record<string, unknown>) {
  ctx.require('files');
  const name = typeof input.path === 'string' ? input.path : '';
  if (op === 'tree') return entries(root, name);
  if (op === 'search') {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 160)
      throw Error('Enter a search term.');
    const query = input.query.toLowerCase();
    const matches: { name: string; line?: string }[] = [];
    let remaining = 8 * 1024 * 1024;
    walk(root, name, (file) => {
      if (file.toLowerCase().includes(query)) matches.push({ name: file });
      else if (remaining > 0) {
        try {
          const content = readBytes(projectPath(root, file), Math.min(remaining, 256 * 1024));
          remaining -= content.length;
          if (!content.includes(0)) {
            const line = content
              .toString('utf8')
              .split('\n')
              .find((l) => l.toLowerCase().includes(query));
            if (line) matches.push({ name: file, line: line.trim().slice(0, 130) });
          }
        } catch {
          /* Skip inaccessible files. */
        }
      }
      return matches.length < 100;
    });
    return matches;
  }
  if (op === 'read') return readText(root, name);
  if (op === 'download') return { data: readBytes(projectPath(root, name), transferLimit).toString('base64') };
  if (op === 'zip') {
    const files: Record<string, Uint8Array> = Object.create(null);
    let remaining = transferLimit;
    walk(root, name, (file) => {
      const data = readBytes(projectPath(root, file), remaining);
      remaining -= data.length;
      files[name ? file.slice(name.length + 1) : file] = data;
      return true;
    });
    return { data: Buffer.from(zipSync(files, { level: 0 })).toString('base64') };
  }
  ctx.require('edit');
  if (op === 'clipboard' || op === 'paste') return clipboard(ctx, root, op, name, input);
  if (op === 'save' && typeof input.version === 'string' && typeof input.text === 'string') {
    return saveText(root, name, input.version, input.text);
  }
  if ((op === 'upload' || op === 'unzip') && typeof input.data === 'string') {
    const data = Buffer.from(input.data, 'base64');
    if (data.length > transferLimit) throw Error('Use a file smaller than 24 MB.');
    if (op === 'unzip') return unpack(root, name, data);
    fs.writeFileSync(projectPath(root, name, true), data, { flag: 'wx' });
  } else if (op === 'create') {
    const target = projectPath(root, name, true);
    if (input.folder === true) fs.mkdirSync(target);
    else fs.writeFileSync(target, '', { flag: 'wx' });
  } else if (op === 'rename' && typeof input.next === 'string') {
    const file = projectPath(root, name);
    const next = projectPath(root, input.next, true);
    if (fs.existsSync(next)) throw Error('Destination already exists.');
    fs.renameSync(file, next);
  } else if (op === 'delete' && input.confirm === name) {
    const file = projectPath(root, name);
    if (fs.lstatSync(file).isDirectory()) fs.rmdirSync(file);
    else fs.unlinkSync(file);
  } else throw Error('Unknown file operation or confirmation missing.');
  return { ok: true };
}
