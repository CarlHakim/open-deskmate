import { invalid } from './markup';

type Adapted =
  | { kind: 'layout'; source: string }
  | { kind: 'data'; data: Record<string, unknown> }
  | { kind: 'timeline'; title: string; periods: { period: string; events: string[] }[] };

function malformed(): never {
  throw Error('This diagram uses unsupported syntax. Check the source.');
}

function mindmap(lines: string[]) {
  const branch: { id: string; level: number }[] = [];
  const result = ['flowchart LR'];
  for (const raw of lines) {
    if (/^\s*::/.test(raw)) continue;
    const level = raw.search(/\S/);
    const label = raw
      .trim()
      .replace(/^\w*[\[({]+/, '')
      .replace(/[\])}]+$/, '')
      .replace(/["[\]<>]/g, ' ');
    const id = 'node' + result.length;
    while (branch.length && branch[branch.length - 1].level >= level) branch.pop();
    const parent = branch.at(-1);
    if (!parent && result.length > 1) malformed();
    result.push((parent ? parent.id + ' --> ' : '') + id + '["' + label + '"]');
    branch.push({ level, id });
  }
  return result.join('\n');
}

function ganttTasks(lines: string[]) {
  type Task = { label: string; start: string; end: string; progress?: number; detail?: string };
  const items: Task[] = [];
  const ends = new Map<string, string>();
  let section = '';
  for (const line of lines) {
    if (/^(dateFormat\s+YYYY-MM-DD|axisFormat\s+.+|tickInterval\s+.+|todayMarker\s+.+)$/i.test(line))
      continue;
    if (/^section\s+/i.test(line)) {
      section = line.slice(8);
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 1) malformed();
    const label = line.slice(0, colon).trim();
    const args = line
      .slice(colon + 1)
      .split(',')
      .map((p) => p.trim());
    const flags: string[] = [];
    while (/^(?:crit|done|active|milestone)$/.test(args[0])) flags.push(args.shift()!);
    const id = args.length === 3 ? args.shift() : undefined;
    if (!args.length || args.length > 2) malformed();
    let start = args.length === 2 ? args.shift()! : items.at(-1)?.end;
    if (start?.startsWith('after ')) start = ends.get(start.slice(6));
    if (!start || !/^\d{4}-\d\d-\d\d$/.test(start)) malformed();
    let end = args[0];
    const duration = end.match(/^(\d{1,4})(d|w)$/);
    if (duration) {
      const ms = Date.parse(start) + Number(duration[1]) * (duration[2] === 'w' ? 7 : 1) * 86400000;
      if (!Number.isFinite(ms)) malformed();
      end = new Date(ms).toISOString().slice(0, 10);
    }
    if (id) ends.set(id, end);
    items.push({
      label,
      start,
      end,
      detail: [section, ...flags].filter(Boolean).join(' · ') || undefined,
      progress: flags.includes('done') ? 100 : undefined,
    });
  }
  if (!items.length) malformed();
  return items;
}

export function adaptDiagram(input: string): Adapted {
  if (input.length > 12000) throw Error(invalid);
  const lines = input
    .replace(/\t/g, '  ')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !/^\s*%%/.test(line));
  if (!lines.length || lines.length > 160) throw Error(invalid);
  const header = lines.shift()!.trim();
  if (/^mindmap$/i.test(header)) return { kind: 'layout', source: mindmap(lines) };
  if (!/^(?:pie|gantt|timeline)\b/i.test(header)) return { kind: 'layout', source: input };
  let title = header.match(/\btitle\s+(.+)/i)?.[1];
  const body: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^title\s+/i.test(line)) title = line.slice(6);
    else if (!/^showData$/i.test(line)) body.push(line);
  }
  if (/^pie\b/i.test(header)) {
    const values: number[] = [];
    const labels: string[] = [];
    for (const line of body) {
      const entry = line.match(/^"([^"]+)"\s*:\s*(\d+(?:\.\d+)?)\s*;?$/);
      if (!entry) malformed();
      labels.push(entry[1]);
      values.push(Number(entry[2]));
    }
    return {
      kind: 'data',
      data: { type: 'chart', title: title || 'Breakdown', chartType: 'pie', labels, values },
    };
  }
  if (/^gantt$/i.test(header)) {
    return { kind: 'data', data: { type: 'gantt', title: title || 'Schedule', items: ganttTasks(body) } };
  }
  const periods: { period: string; events: string[] }[] = [];
  let section = '';
  for (const line of body) {
    if (/^section\s+/i.test(line)) {
      section = line.slice(8);
      continue;
    }
    const [period, ...events] = line.split(/\s*:\s+/);
    if (period) periods.push({ period: [section, period].filter(Boolean).join(' · '), events });
    else if (periods.length) periods.at(-1)!.events.push(...events);
  }
  if (!periods.length) malformed();
  return { kind: 'timeline', title: title || 'Timeline', periods };
}
