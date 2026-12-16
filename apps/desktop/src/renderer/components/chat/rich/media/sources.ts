export type MediaSource = { url: string; label: string; ext: string; kind: 'local' | 'https' | 'embedded' };
export const imageTypes: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
};
export const videoTypes: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};
const supported =
  /\.(png|jpe?g|gif|webp|bmp|avif|pdf|docx|xlsx|pptx|zip|txt|md|csv|tsv|json|mp3|wav|ogg|m4a|mp4|webm|html?|svg)$/i;

export function mediaSource(raw: unknown, asImage = false): MediaSource | null {
  const item = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const value = typeof raw === 'string' ? raw : item.url;
  if (typeof value !== 'string') return null;
  const title = typeof item.label === 'string' ? item.label.slice(0, 150) : '';
  if (value.startsWith('data:')) {
    if (value.length > 12_000_000) return null;
    const match = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+={0,2}$/i.exec(value);
    return match
      ? { url: value, label: title || 'Generated image', kind: 'embedded', ext: match[1].toLowerCase() }
      : null;
  }
  if (!value || value.length > 2048 || /[\u0000-\u001f]/.test(value)) return null;
  let url = value;
  let kind: MediaSource['kind'] = 'local';
  let path = value;
  try {
    if (/^https:\/\//i.test(value)) {
      const remote = new URL(value);
      if (remote.username || remote.password) return null;
      path = decodeURIComponent(remote.pathname);
      kind = 'https';
    } else {
      if (/^file:\/\/\//i.test(url)) url = new URL(url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
      path = url = decodeURIComponent(url);
      if (/^(?:[/\\]{2}|[a-z][\w+.-]*:)/i.test(url) && !/^[a-z]:[\\/]/i.test(url)) return null;
      if (url.split(/[\\/]/).includes('..')) return null;
    }
  } catch {
    return null;
  }
  const ext = path.match(supported)?.[1]?.toLowerCase() ?? (asImage && kind === 'https' ? 'image' : '');
  if (!ext || (asImage && ext !== 'image' && !imageTypes[ext])) return null;
  return { url, kind, ext, label: title || path.split(/[\\/]/).pop() || 'Image' };
}

export function linkedMedia(content: string): MediaSource[] {
  const links = new Map<string, MediaSource>();
  const add = (source: MediaSource | null) => {
    if (source && links.size < 16 && !links.has(source.url)) links.set(source.url, source);
  };
  const clean = content.slice(0, 160000).replace(/^[ \t]*\x60{3}[^\n]*\n[\s\S]*?^[ \t]*\x60{3}/gm, '');
  for (const match of clean.matchAll(/(!?)\[([^\]\n]{0,300})\]\(<?([^<>\n)]{1,2048})>?\)/g)) {
    add(mediaSource({ url: match[3].replace(/\s+"[^"]*"$/, ''), label: match[2] }, !!match[1]));
  }
  for (const match of clean.matchAll(/\x60([^\x60\n]{1,2048})\x60/g)) add(mediaSource(match[1]));
  for (const match of clean.matchAll(
    /(?:^|[\s<(])((?:https:\/\/|file:\/\/\/|[a-z]:[\\/])[^\s<>\x60)"]{1,2048})/gi
  ))
    add(mediaSource(match[1].replace(/[,.!?;]+$/, '')));
  return [...links.values()];
}

export function parseMedia(data: Record<string, unknown>): MediaSource[] {
  const list =
    data.type === 'file'
      ? [data.path]
      : data.type === 'image-comparison'
        ? [data.before, data.after]
        : data.type === 'gallery' && Array.isArray(data.images)
          ? data.images
          : [];
  if (list.length > 16) return [];
  const sources = list
    .map((item) => mediaSource(item, data.type !== 'file'))
    .filter((item): item is MediaSource => !!item);
  return sources.length === list.length ? sources : [];
}
