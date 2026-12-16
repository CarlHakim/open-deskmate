import type { TaskMessage } from '@accomplish/shared';

export type Fields = Record<string, unknown>;
export function parseWidget(source: string): Fields | undefined {
  if (source.length > 16000) return;
  try {
    const data = JSON.parse(source);
    if (
      data &&
      typeof data.type === 'string' &&
      typeof data.title === 'string' &&
      data.title.trim() &&
      data.title.length <= 200
    )
      return data;
  } catch {
    /* Continue displaying partial answers as source. */
  }
}

export function linkKey(url: string) {
  try {
    if (url.length > 2048 || /[\u0000-\u001f]/.test(url)) return;
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return;
    u.hash = '';
    return u.href;
  } catch {
    return;
  }
}

type Metadata = {
  title?: string;
  author?: string;
  published?: string;
  excerpt?: string;
  sourceType?: string;
};
export type Evidence = Metadata & {
  at: string;
  tool: string;
  fetched: boolean;
  status?: number;
  observations: number;
  differences: string[];
};

function field(value: unknown, limit = 180) {
  if (typeof value !== 'string') return;
  const cleaned = value
    .slice(0, 1500)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069\s]+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, limit) : undefined;
}

function metadata(entry: Fields, text = ''): Metadata {
  const tags = new Map<string, string>();
  for (const [tag] of text.slice(0, 16000).matchAll(/<meta\s+[^>]{1,1200}>/gi)) {
    const name = tag.match(/(?:name|property)\s*=\s*["']([^"']+)["']/i)?.[1];
    const value = tag.match(/content\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (name && value) tags.set(name.toLowerCase(), value[1] || value[2]);
  }
  const title =
    field(entry.title) ||
    field(tags.get('og:title')) ||
    field(text.match(/^(?:Title:[ \t]*|#\s+)(.+)$/im)?.[1]) ||
    field(text.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1]);
  const author =
    field(entry.author) ||
    field(entry.byline) ||
    field(tags.get('author')) ||
    field(text.match(/^(?:Author|Byline):[ \t]*(.+)$/im)?.[1]);
  const published =
    field(
      entry.publishedDate ??
        entry.datePublished ??
        entry.published_at ??
        entry.published ??
        tags.get('article:published_time'),
      48
    ) || field(text.match(/^(?:Published(?: Date)?|Publication Date):[ \t]*(.+)$/im)?.[1], 48);
  const excerpt =
    field(
      entry.snippet ??
        entry.excerpt ??
        entry.description ??
        entry.summary ??
        tags.get('description') ??
        tags.get('og:description'),
      240
    ) ||
    field(text.match(/^(?:Text|Snippet|Excerpt|Description):[ \t]*(.+)$/im)?.[1], 240) ||
    field(
      text
        .split(/\r?\n/, 40)
        .find(
          (line) =>
            /^[\p{L}]/u.test(line) && line.length >= 50 && !/^(?:\w{1,20}:|https?|\w+\s+date:)/i.test(line)
        ),
      240
    );
  const sourceType = field(entry.sourceType ?? entry.source_type, 40);
  return {
    title,
    author,
    published,
    excerpt: excerpt?.split(' ').slice(0, 24).join(' '),
    sourceType: sourceType && /^(primary|secondary)( source)?$/i.test(sourceType) ? sourceType : undefined,
  };
}

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Bind only to evidence already in the current request. A successful search
// proves a URL was returned, never that the linked page was opened.
export function sourceEvidence(messages: TaskMessage[], id: string) {
  const sources = new Map<string, Evidence>();
  const started = new Map<string, TaskMessage>();
  const end = messages.findIndex((msg) => msg.id === id);
  if (end < 0 && messages.some((msg) => msg.type === 'assistant')) return sources;
  const stop = end < 0 ? messages.length : end;
  let begin = stop;
  while (begin > 0 && stop - begin < 400 && messages[begin - 1].type !== 'user') begin--;
  for (let i = begin; i < stop; i++) {
    const msg = messages[i];
    const outcome = msg.toolExecution;
    if (msg.type !== 'tool' || !outcome) continue;
    if (outcome.status === 'started' && outcome.callId) started.set(outcome.callId, msg);
    if (outcome.status !== 'completed' || outcome.failure || outcome.exitCode) continue;
    const start = outcome.callId ? started.get(outcome.callId) : undefined;
    const tool = msg.toolName === 'tool_result' || !msg.toolName ? start?.toolName : msg.toolName;
    if (
      !tool ||
      !/web[_-]?(?:fetch|read|search)|browser|navigate|search_web|fetch_url|^fetch$|^search$/i.test(tool)
    )
      continue;
    const input = msg.toolInput ?? start?.toolInput;
    const target =
      object(input) && typeof input.url === 'string' && /fetch|navigate|web[_-]?read/i.test(tool)
        ? linkKey(input.url)
        : undefined;
    const content = msg.content.slice(0, 80000).trim();
    let result: unknown;
    if (/^[{[]/.test(content)) {
      try {
        result = JSON.parse(content);
      } catch {
        /* Truncated tool results can still contain references. */
      }
    }
    if (object(result) && (result.ok === false || result.error)) continue;
    if (object(result) && object(result.result)) result = result.result;
    const entry = object(result) ? result : {};
    const status = Number(
      entry.status ?? entry.statusCode ?? content.match(/^HTTP(?:\/[\d.]+)?\s+(\d{3})\b/i)?.[1]
    );
    if (
      entry.ok === false ||
      entry.error ||
      status >= 400 ||
      /^(?:Error:|Failed to fetch|Access denied)/i.test(content)
    )
      continue;
    const seen = new Set<string>();
    function record(url: unknown, fetched: boolean, meta: Metadata = {}) {
      const key = typeof url === 'string' ? linkKey(url) : undefined;
      if (!key || seen.has(key) || sources.size > 800 || !tool) return;
      seen.add(key);
      const old = sources.get(key);
      const differences = new Set(old?.differences);
      if (old)
        for (const k of ['author', 'published', 'title'] as const) {
          const a = old[k],
            b = meta[k];
          if (a && b && a.toLowerCase() !== b.toLowerCase()) differences.add(k);
        }
      const keep = old && !fetched && (old.fetched || !Object.values(meta).some(Boolean));
      sources.set(key, {
        ...(keep
          ? old
          : {
              ...meta,
              tool,
              at: msg.timestamp,
              fetched,
              status: fetched && status >= 100 ? status : undefined,
            }),
        observations: (old?.observations ?? 0) + 1,
        differences: [...differences],
      });
    }
    if (target) {
      const final = typeof entry.url === 'string' ? linkKey(entry.url) : undefined;
      const body =
        typeof entry.text === 'string'
          ? entry.text
          : typeof entry.content === 'string'
            ? entry.content
            : result
              ? ''
              : content;
      const detail = metadata(entry, body);
      record(target, true, detail);
      if (final && final !== target && entry.ok === true && status >= 200 && status < 300)
        record(final, true, detail);
    }
    const rows = Array.isArray(result) ? result : Array.isArray(entry.results) ? entry.results : [entry];
    for (const row of rows.slice(0, 80)) {
      if (object(row))
        record(row.url ?? row.link, false, metadata(row, typeof row.text === 'string' ? row.text : ''));
    }
    if (!result && /search/i.test(tool)) {
      for (const block of content.split(/^(?=Title:)/im, 80)) {
        const url = block.match(/^URL:[ \t]*(https?:\/\/\S+)/im)?.[1];
        if (url) record(url, false, metadata({}, block));
      }
    }
    for (const match of content.matchAll(/https?:\/\/[^\s"'<>\\)\]]+/g))
      record(match[0].replace(/[.,;:!?]+$/, ''), false);
  }
  return sources;
}

export type Revision = { source: string; label: string };
export function agentVersions(
  messages: TaskMessage[],
  id: string,
  name: string,
  lang: string,
  current: string
) {
  const entries: Revision[] = [];
  if (name && id && messages.some((m) => m.id === id)) {
    for (const msg of messages) {
      if (msg.id === id) break;
      if (msg.type !== 'assistant' || !msg.content.includes('artifact=')) continue;
      for (const match of msg.content.matchAll(
        /^\`\`\`([\w+-]+)[ \t]+artifact=([\w.-]+)[ \t]*\r?\n([\s\S]*?)\r?\n\`\`\`[ \t]*\r?$/gm
      )) {
        if (match[1].toLowerCase() !== lang || match[2] !== name || match[3].length > 160000) continue;
        entries.push({ source: match[3], label: 'Agent' });
        if (entries.length > 24) entries.shift();
      }
    }
  }
  return [...entries, { source: current, label: 'Answer' }];
}

export function inferLanguage(source: string) {
  const s = source.trimStart();
  if (/^<(?:!doctype html|html|body|head)[ >]/i.test(s)) return 'html';
  if (/^<svg[\s>]/i.test(s)) return 'svg';
  if (/^(?:sequenceDiagram|flowchart |graph (?:TD|LR)|classDiagram|stateDiagram|erDiagram)/.test(s))
    return 'mermaid';
  if (/^(?:def |from \S+ import |import \w+\n|print\()/.test(s)) return 'python';
  if (/^(?:const |let |function |console\.log\()/.test(s)) return 'javascript';
  if (/^(?:select|insert into|create table)\s/i.test(s)) return 'sql';
  if (/^[{[]/.test(s)) {
    try {
      JSON.parse(s);
      return 'json';
    } catch {
      /* code */
    }
  }
  return 'text';
}
