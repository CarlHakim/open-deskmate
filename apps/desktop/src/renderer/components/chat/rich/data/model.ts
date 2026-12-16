// Input is model output. Only normalized primitives cross into rendering and export.
export type Cell = string | number | boolean | null;
export type Matrix = { title: string; columns: string[]; rows: Cell[][] };
export type Series = { name: string; values: number[] };
export const kinds = [
  'bar',
  'horizontal',
  'line',
  'area',
  'stacked',
  'pie',
  'doughnut',
  'scatter',
  'heatmap',
  'waterfall',
  'treemap',
  'radar',
  'sparkline',
] as const;
export type Kind = (typeof kinds)[number];
export type Chart = { title: string; chartType: Kind; labels: string[]; series: Series[] };
export type Marker = { label: string; lat: number; lng: number; detail?: string };
export type Metric = {
  label: string;
  value: string | number;
  delta?: string | number;
  trend?: number[];
  progress?: number;
  detail?: string;
};
export type Milestone = { label: string; start: string; end?: string; detail?: string; progress?: number };
type Visual =
  | { type: 'chart'; chart: Chart }
  | { type: 'table'; matrix: Matrix }
  | { type: 'metrics'; items: Metric[] }
  | { type: 'map'; markers: Marker[]; route: boolean }
  | { type: 'timeline' | 'gantt'; items: Milestone[] };

const text = (value: unknown, limit = 200): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const numeric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e30;
const scalar = (value: unknown) => text(value) || numeric(value);
const cell = (value: unknown) =>
  value === null ||
  typeof value === 'boolean' ||
  numeric(value) ||
  (typeof value === 'string' && value.length <= 4000);
const validDay = (value: unknown) =>
  text(value, 10) &&
  /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const list = (value: unknown, count: number): value is unknown[] =>
  Array.isArray(value) && value.length > 0 && value.length <= count;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const described = (value: unknown): value is Record<string, unknown> =>
  object(value) && text(value.label) && (value.detail === undefined || text(value.detail, 1500));
const percentage = (n: unknown) => n === undefined || (numeric(n) && n >= 0 && n <= 100);

export function readVisual(data: Record<string, unknown>): Visual | null {
  const { type, items, labels, columns, rows, markers } = data;
  const title = text(data.title) ? data.title : 'Answer data';
  if (type === 'chart' && list(labels, 2000) && labels.every((label) => text(label) || numeric(label))) {
    const input = data.series ?? [{ name: 'Value', values: data.values }];
    if (!list(input, 16)) return null;
    const series: Series[] = [];
    for (const entry of input) {
      if (
        !object(entry) ||
        !text(entry.name, 120) ||
        !Array.isArray(entry.values) ||
        entry.values.length !== labels.length ||
        !entry.values.every(numeric)
      )
        return null;
      series.push({ name: entry.name, values: entry.values });
    }
    const raw =
      typeof data.chartType === 'string' ? data.chartType.toLowerCase().replace(/[-_ ]+/g, '') : 'bar';
    const kind = raw === 'donut' ? 'doughnut' : raw === 'horizontalbar' ? 'horizontal' : raw;
    const chartType = kinds.find((k) => k === kind);
    if (!chartType) return null;
    return { type, chart: { title, chartType, labels: labels.map(String), series } };
  }
  if (
    type === 'table' &&
    list(columns, 64) &&
    columns.every((c) => text(c)) &&
    list(rows, 5000) &&
    rows.every((row) => Array.isArray(row) && row.length === columns.length && row.every(cell))
  ) {
    return { type, matrix: { title, columns: columns as string[], rows: rows as Cell[][] } };
  }
  if (
    type === 'metrics' &&
    list(items, 32) &&
    items.every(
      (m): m is Metric =>
        described(m) &&
        scalar(m.value) &&
        (m.delta === undefined || scalar(m.delta)) &&
        percentage(m.progress) &&
        (m.trend === undefined || (list(m.trend, 200) && m.trend.every(numeric)))
    )
  ) {
    return { type, items };
  }
  if (
    (type === 'timeline' || type === 'gantt') &&
    list(items, 250) &&
    items.every(
      (m): m is Milestone =>
        described(m) &&
        validDay(m.start) &&
        percentage(m.progress) &&
        (m.end === undefined || (validDay(m.end) && String(m.end) >= String(m.start)))
    )
  ) {
    return { type, items };
  }
  if (
    type === 'map' &&
    list(markers, 300) &&
    markers.every(
      (m): m is Marker =>
        described(m) && numeric(m.lat) && Math.abs(m.lat) <= 90 && numeric(m.lng) && Math.abs(m.lng) <= 180
    )
  ) {
    return { type, markers, route: data.route === true && markers.length > 1 };
  }
  return null;
}

export function asNumber(cell: Cell): number | undefined {
  if (typeof cell === 'number') return cell;
  if (typeof cell !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(cell.trim()))
    return;
  const n = Number(cell);
  if (numeric(n)) return n;
}

export function asChart(matrix: Matrix): Chart | null {
  if (!matrix.rows.length || matrix.rows.length > 2000) return null;
  const numbers = matrix.columns.flatMap((name, i) => {
    if (i === 0 && matrix.columns.length > 1) return [];
    const values = matrix.rows.map((row) => asNumber(row[i]));
    return values.every((n): n is number => n !== undefined) ? [{ name, values }] : [];
  });
  if (!numbers.length || numbers.length > 16) return null;
  return {
    title: matrix.title,
    chartType: 'bar',
    series: numbers,
    labels: matrix.rows.map((row, i) => String(matrix.columns.length === 1 ? i + 1 : (row[0] ?? i + 1))),
  };
}

export function asTable(chart: Chart): Matrix {
  return {
    title: chart.title,
    columns: ['Label', ...chart.series.map((s) => s.name)],
    rows: chart.labels.map((label, i) => [label, ...chart.series.map((s) => s.values[i])]),
  };
}
