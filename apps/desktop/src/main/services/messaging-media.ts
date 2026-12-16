import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { decodeMedia } from './messaging-catalog';

type Input = Record<string, unknown>;
const formats: Record<string, string> = {
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
};
const max = 1024 * 1024;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const downloads = new Map<string, { key: string; bytes: Buffer }>();
export function rememberDownload(key: string, data: unknown, signal: AbortSignal) {
  const file = data as Input;
  if (!file || typeof file.base64 !== 'string') throw Error('Download returned no valid attachment.');
  const bytes = decodeMedia(file.base64);
  const id = randomUUID();
  signal.throwIfAborted();
  if (downloads.size >= 32) downloads.delete(downloads.keys().next().value!);
  downloads.set(id, { key, bytes });
  signal.addEventListener('abort', () => downloads.delete(id), { once: true });
  return {
    attachmentId: id,
    name: file.name,
    mimeType: file.mimeType,
    size: bytes.length,
    sha256: hash(bytes),
    nextOffset: 0,
  };
}
export function downloadChunk(key: string, id: string, offset: number) {
  const item = downloads.get(id);
  if (!item || item.key !== key || offset >= item.bytes.length)
    throw Error('Attachment not available at this offset in this task and account.');
  const end = Math.min(offset + 8192, item.bytes.length);
  return {
    base64: item.bytes.subarray(offset, end).toString('base64'),
    nextOffset: end < item.bytes.length ? end : null,
  };
}

// Resolve and snapshot one regular workspace file. Approval applies to precisely these bytes.
export async function messagingMedia(input: Input, workingDirectory?: string) {
  const { filePath, base64, ...fields } = input;
  let bytes: Buffer;
  let filename: string | undefined;
  if (typeof filePath === 'string') {
    if (!workingDirectory || !path.isAbsolute(workingDirectory))
      throw Error('Choose a workspace before sharing a local file.');
    const root = await fs.realpath(workingDirectory);
    const relative = path.relative(root, path.resolve(root, filePath));
    const safe = (p: string) =>
      !path.isAbsolute(p) &&
      !p
        .split(path.sep)
        .some(
          (part) =>
            !part ||
            part.startsWith('.') ||
            /[:\x00-\x1f]|[. ]$/.test(part) ||
            /^(con|prn|nul|aux|com\d|lpt\d)(\.|$)/i.test(part),
        );
    if (!safe(relative)) throw Error('Choose a non-hidden file inside the current workspace.');
    filename = await fs.realpath(path.join(root, relative));
    if (path.relative(root, filename) !== relative || !safe(path.relative(root, filename)))
      throw Error('Linked files and folders are not supported.');
    const file = await fs.open(filename, 'r');
    try {
      const info = await file.stat();
      if (!info.isFile() || info.nlink > 1 || !info.size || info.size > max)
        throw Error('Choose one regular file of up to 1 MiB.');
      bytes = Buffer.alloc(info.size);
      const read = await file.read(bytes, 0, bytes.length, 0);
      if (read.bytesRead !== bytes.length) throw Error('Attachment changed during preparation.');
    } finally {
      await file.close();
    }
    fields.name = path.basename(filename);
    fields.mimeType =
      formats[path.extname(filename).toLowerCase()] ?? fields.mimeType ?? 'application/octet-stream';
  } else bytes = decodeMedia(String(base64 ?? ''));
  const digest = hash(bytes);
  return {
    args: { ...fields, base64: bytes.toString('base64') },
    preview: { ...fields, file: filename ?? 'Inline attachment', size: bytes.length, sha256: digest },
  };
}
