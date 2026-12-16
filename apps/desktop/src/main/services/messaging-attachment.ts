import { bounded } from './messaging-transport';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const maxBytes = 3 * 1024 * 1024;
type Media = { name?: string | null; mime?: string | null; size?: number };
type Source =
  | { provider: 'telegram'; token: string; getFilePath: () => Promise<string | undefined> }
  | { provider: 'discord'; url: string };

function attachmentType(file: Media) {
  const mime = file.mime?.split(';')[0]?.trim().toLowerCase();
  const ext = file.name?.split('.').pop()?.toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  if ((!mime || mime === 'text/plain' || mime === 'text/markdown') && (ext === 'txt' || ext === 'md'))
    return ext;
  throw Error('Unsupported file.');
}

async function downloadUrl(source: Source) {
  if (source.provider === 'telegram') {
    const path = await source.getFilePath();
    if (!path || !/^[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(path) || !/^\d+:[a-zA-Z0-9_-]+$/.test(source.token))
      throw Error('Invalid Telegram file.');
    return new URL('https://api.telegram.org/file/bot' + source.token + '/' + path);
  }
  const url = new URL(source.url);
  if (
    url.origin !== 'https://cdn.discordapp.com' ||
    url.username ||
    url.password ||
    !/^\/attachments\/\d+\/\d+\/[^/]+$/.test(url.pathname)
  )
    throw Error('Invalid Discord file.');
  return url;
}

function verifyContent(bytes: Buffer, type: ReturnType<typeof attachmentType>) {
  if (!bytes.length) return false;
  if (type === 'png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (type === 'jpg') return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text);
}

// The sender controls both MIME metadata and the filename. Never use either
// as a path or fetch a URL embedded in the sender's prompt.
export async function receiveAttachment(file: Media, source: Source) {
  if ((file.size ?? 0) > maxBytes) throw Error('File too large.');
  const type = attachmentType(file);
  const url = await downloadUrl(source);
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    await res.body?.cancel();
    throw Error('File unavailable.');
  }
  const bytes = await bounded(res, maxBytes);
  if (!verifyContent(bytes, type)) throw Error('Invalid file contents.');
  const directory = await mkdtemp(join(tmpdir(), 'odm-messaging-'));
  const path = join(directory, 'attachment.' + type);
  const cleanup = async () => {
    await unlink(path).catch(() => {});
    await rmdir(directory).catch(() => {});
  };
  try {
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { path, cleanup };
}

export const invalidAttachment =
  'I could not read this attachment. Send one JPEG, PNG, UTF-8 text or Markdown file up to 3 MiB.';
