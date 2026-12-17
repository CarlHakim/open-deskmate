import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readdir, lstat, unlink } from 'node:fs/promises';
import path from 'node:path';

// Never execute generated markup or overwrite a workspace file during handoff.
export async function stageBuildAnswer(root: string, source: unknown, language: unknown) {
  if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > 4 * 1024 * 1024)
    throw new Error('Choose a non-empty source up to 4 MB to attach to Build Mode.');
  const dir = path.join(root, 'build-answer-sources');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await lstat(dir)).isSymbolicLink()) throw new Error('Invalid Build attachment directory.');
  const expiry = Date.now() - 30 * 86400000;
  for (const name of await readdir(dir)) {
    if (!/^answer-[a-f0-9-]{36}\.[a-z0-9]{1,24}\.txt$/.test(name)) continue;
    const file = path.join(dir, name);
    const stat = await lstat(file).catch(() => undefined);
    if (stat?.isFile() && stat.mtimeMs < expiry) await unlink(file).catch(() => undefined);
  }
  const ext = typeof language === 'string' && /^[a-z0-9]{1,24}$/i.test(language) ? language.toLowerCase() : 'source';
  const file = path.join(dir, 'answer-' + randomUUID() + '.' + ext + '.txt');
  await writeFile(file, source, { flag: 'wx', mode: 0o600 });
  return file;
}
