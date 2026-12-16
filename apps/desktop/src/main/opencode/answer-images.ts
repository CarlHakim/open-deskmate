import type { TaskAttachment } from '@accomplish/shared';

const maxCharacters = 8_000_000;

// Accept embedded native raster files only. A model-provided path, URL, SVG,
// MIME label or attachment name must never initiate an external read.
export function nativeAnswerImages(raw: unknown, existing: readonly TaskAttachment[] = []): TaskAttachment[] {
  const values = Array.isArray(raw) ? raw.slice(0, 16) : [];
  const seen = new Set(existing.map(a => a.data));
  const result: TaskAttachment[] = [];
  let remaining = maxCharacters;
  for (const value of values) {
    if (!value || typeof value !== 'object') continue;
    const part = value as Record<string, unknown>;
    if (part.type !== 'file' && part.type !== 'image') continue;
    if (part.source || (part.role && part.role !== 'assistant')) continue;
    const mime = part.mime ?? part.mimeType;
    const data = typeof part.url === 'string' ? part.url :
      typeof part.data === 'string' && typeof mime === 'string' && mime.length < 30 && part.data.length <= remaining
        ? 'data:' + mime + ';base64,' + part.data : '';
    if (!data || data.length > remaining || seen.has(data)) continue;
    const match = /^data:image\/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(data);
    if (!match || match[2].length % 4 !== 0) continue;
    const type = match[1].toLowerCase().replace(/^jpg$/, 'jpeg');
    if (mime !== undefined && (typeof mime !== 'string' || mime.toLowerCase().replace('/jpg', '/jpeg') !== 'image/' + type)) continue;
    const start = Buffer.from(match[2].slice(0, 24), 'base64');
    if (type === 'png' && start.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') continue;
    if (type === 'jpeg' && start.subarray(0, 3).toString('hex') !== 'ffd8ff') continue;
    if (type === 'webp' && (start.toString('ascii', 0, 4) !== 'RIFF' || start.toString('ascii', 8, 12) !== 'WEBP')) continue;
    if (type === 'gif' && !/^GIF8[79]a/.test(start.toString('ascii', 0, 6))) continue;
    seen.add(data);
    remaining -= data.length;
    const label = typeof part.filename === 'string' ? part.filename.split(/[\\/]/).pop()?.slice(0, 128) : '';
    result.push({ type: 'image', data, label: label || 'Image ' + (result.length + 1) });
    if (result.length >= 8) break;
  }
  return result;
}
