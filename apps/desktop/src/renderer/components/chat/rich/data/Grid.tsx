import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChartColumn,
  Expand,
  SlidersHorizontal,
  Table2,
} from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useRichAnswer } from '../context';
import { asNumber, asChart, asTable, type Chart, type Matrix } from './model';
import { asDelimited, exportMatrix } from './export';
import { Plot } from './Plot';
import { control } from './controls';

type GridProps = {
  matrix: Matrix;
  chart?: Chart;
  headings?: ReactNode[];
  body?: ReactNode[][];
  expandable?: boolean;
};

const pageSize = 25;
const formatter = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 });

export function Grid({ matrix, chart, headings, body, expandable }: GridProps) {
  const { columns, rows, title } = matrix;
  const { draft } = useRichAnswer();
  const [sort, setSort] = useState<{ col: number; direction: 1 | -1 }>();
  const [query, setQuery] = useState('');
  const [column, setColumn] = useState(-1);
  const [page, setPage] = useState(0);
  const [widths, setWidths] = useState<Record<number, number>>({});
  const [checked, setChecked] = useState<number[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [actions, setActions] = useState(false);
  const [wide, setWide] = useState(false);
  const [showChart, setShowChart] = useState(!!chart);
  const [summary, setSummary] = useState(false);
  const [feedback, setFeedback] = useState('');

  const order = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const indices = rows
      .map((_, i) => i)
      .filter(
        (i) =>
          !needle ||
          rows[i].some(
            (value, j) =>
              (column === -1 || column === j) &&
              String(value ?? '')
                .toLocaleLowerCase()
                .includes(needle)
          )
      );
    if (sort) {
      const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      indices.sort((a, b) => {
        const lhs = rows[a][sort.col],
          rhs = rows[b][sort.col];
        const left = asNumber(lhs),
          right = asNumber(rhs);
        return (
          (left !== undefined && right !== undefined
            ? left - right
            : byText.compare(String(lhs ?? ''), String(rhs ?? ''))) * sort.direction
        );
      });
    }
    return indices;
  }, [sort, rows, query, column]);
  const filtered = useMemo(
    () => ({ columns, title, rows: order.map((i) => rows[i]) }),
    [columns, order, rows, title]
  );
  const checks = useMemo(() => new Set(checked), [checked]);
  const selected = useMemo(() => order.filter((i) => checks.has(i)), [order, checks]);
  const source = useMemo(
    () => (selected.length ? selected.map((i) => rows[i]) : filtered.rows),
    [filtered, selected, rows]
  );
  const result = useMemo(() => {
    if (!picked.length) return { title, columns, rows: source };
    const exportCols = columns.map((_, i) => i).filter((i) => picked.includes(i));
    return {
      title,
      columns: exportCols.map((i) => columns[i]),
      rows: source.map((row) => exportCols.map((i) => row[i])),
    };
  }, [picked, columns, source, title]);
  const plot = useMemo(() => {
    if (chart && !query && !sort && !picked.length && !selected.length) return chart;
    const shown = asChart(result);
    if (shown && chart) shown.chartType = chart.chartType;
    return shown;
  }, [result, chart, query, sort, picked, selected]);
  const totalPages = Math.ceil(order.length / pageSize);
  const current = Math.max(0, Math.min(totalPages - 1, page));
  const list = order.slice(current * pageSize, (current + 1) * pageSize);
  const stats = useMemo(
    () =>
      !summary
        ? []
        : columns.map((_, i) => {
            const values = filtered.rows.map((row) => asNumber(row[i]));
            if (!values.length || !values.every((n): n is number => n !== undefined)) return;
            const total = values.reduce((a, b) => a + b, 0);
            return { total, average: total / values.length, max: Math.max(...values.map(Math.abs)) };
          }),
    [filtered, columns, summary]
  );

  const doExport = async (target: 'csv' | 'xlsx' | 'copy') => {
    try {
      if (target === 'copy') await navigator.clipboard.writeText(asDelimited(result, '\t'));
      else await exportMatrix(result, target);
      setFeedback(target === 'copy' ? 'Copied' : '');
    } catch {
      setFeedback('Could not export the data.');
    }
  };

  const panel =
    showChart && plot ? (
      <Plot title={title} chart={plot} onTable={() => setShowChart(false)} />
    ) : (
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            className={control}
            aria-expanded={actions}
            onClick={() => {
              if (actions) {
                setChecked([]);
                setPicked([]);
                setFeedback('');
              }
              setActions(!actions);
            }}
          >
            <SlidersHorizontal className="size-3" />
            Table tools
          </button>
          {plot && (
            <button type="button" className={control} onClick={() => setShowChart(true)}>
              <ChartColumn className="size-3" />
              Chart
            </button>
          )}
          <span className="ml-auto text-[11px] text-muted-foreground">
            {order.length}
            {order.length !== rows.length && ' / ' + rows.length} rows
          </span>
        </div>
        {actions && (
          <div className="space-y-1 rounded-lg border border-border p-2 text-xs">
            <div className="flex flex-wrap items-center gap-1">
              <input
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1"
                type="search"
                aria-label="Search rows"
                placeholder="Search rows"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
              <select
                className={control + ' max-w-36'}
                aria-label="Filter column"
                value={column}
                onChange={(e) => {
                  setColumn(Number(e.target.value));
                  setPage(0);
                }}
              >
                <option value={-1}>All columns</option>
                {columns.map((c, i) => (
                  <option key={i} value={i}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                className={control}
                aria-pressed={summary}
                onClick={() => setSummary(!summary)}
              >
                Summarize
              </button>
              <button type="button" className={control} onClick={() => void doExport('copy')}>
                Copy
              </button>
              <button type="button" className={control} onClick={() => void doExport('csv')}>
                CSV
              </button>
              <button type="button" className={control} onClick={() => void doExport('xlsx')}>
                Excel
              </button>
              <button
                type="button"
                className={control}
                onClick={() => {
                  setChecked([]);
                  setPicked([]);
                  setColumn(-1);
                  setQuery('');
                  setWidths({});
                  setSort(undefined);
                  setPage(0);
                  setSummary(false);
                  setFeedback('');
                }}
              >
                Reset
              </button>
              {feedback && <span role="status">{feedback}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1 text-muted-foreground">
              {selected.length || picked.length
                ? result.rows.length + ' rows × ' + result.columns.length + ' columns selected'
                : 'Select rows and columns to copy or export cells.'}
              {selected.length > 0 && draft && (
                <button
                  type="button"
                  className={control}
                  onClick={() =>
                    draft(
                      (
                        'Analyse these selected rows from “' +
                        title +
                        '”\n' +
                        asDelimited(result, '\t')
                      ).slice(0, 8000)
                    )
                  }
                >
                  Ask about rows
                </button>
              )}
            </div>
          </div>
        )}
        <div
          className="overflow-auto rounded-lg border border-border"
          style={{ maxHeight: wide ? '62vh' : '22rem' }}
        >
          <table className="w-full border-separate border-spacing-0 text-left text-xs tabular-nums">
            <thead className="sticky top-0 z-[1] bg-muted">
              <tr>
                {actions && (
                  <th className="w-6 px-2">
                    <span className="sr-only">Select</span>
                  </th>
                )}
                {columns.map((name, i) => {
                  const direction = sort?.col === i ? sort.direction : undefined;
                  const Icon = !direction ? ArrowUpDown : direction === 1 ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={i}
                      scope="col"
                      style={{ minWidth: widths[i] ?? 88, maxWidth: widths[i] ?? 360 }}
                      aria-sort={!direction ? 'none' : direction === 1 ? 'ascending' : 'descending'}
                      className="relative border-b border-border p-2 align-middle font-semibold"
                    >
                      <div className="flex items-center justify-between gap-1 [overflow-wrap:anywhere]">
                        <span>
                          {actions && (
                            <input
                              type="checkbox"
                              className="mr-1"
                              aria-label={'Select column ' + name}
                              checked={picked.includes(i)}
                              onChange={() =>
                                setPicked(picked.includes(i) ? picked.filter((n) => n !== i) : [...picked, i])
                              }
                            />
                          )}
                          {headings?.[i] ?? name}
                        </span>
                        <button
                          type="button"
                          className="rounded p-1 hover:bg-accent"
                          aria-label={'Sort by ' + name}
                          title={'Sort by ' + name}
                          onClick={() => {
                            setSort(direction === -1 ? undefined : { col: i, direction: direction ? -1 : 1 });
                            setPage(0);
                          }}
                        >
                          <Icon className="size-3" />
                        </button>
                      </div>
                      <span
                        className="absolute inset-y-1 right-0 w-1 cursor-col-resize touch-none rounded hover:bg-primary/60"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={'Resize ' + name}
                        title="Drag to resize this column"
                        onPointerDown={(e) => {
                          e.currentTarget.setPointerCapture(e.pointerId);
                          e.currentTarget.dataset.offset = String(
                            e.currentTarget.parentElement!.offsetWidth - e.clientX
                          );
                        }}
                        onPointerMove={(e) => {
                          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                          const width = Math.min(
                            900,
                            Math.max(72, e.clientX + Number(e.currentTarget.dataset.offset))
                          );
                          setWidths((previous) => ({ ...previous, [i]: width }));
                        }}
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {list.map((i) => (
                <tr key={i} className="hover:bg-muted/50">
                  {actions && (
                    <td className="px-2">
                      <input
                        type="checkbox"
                        aria-label={'Select row ' + (i + 1)}
                        checked={checks.has(i)}
                        onChange={() =>
                          setChecked(checks.has(i) ? checked.filter((n) => n !== i) : [...checked, i])
                        }
                      />
                    </td>
                  )}
                  {rows[i].map((cell, j) => {
                    const value = asNumber(cell);
                    const stat = stats[j];
                    const fill = stat?.max && value !== undefined ? (Math.abs(value) / stat.max) * 100 : 0;
                    return (
                      <td
                        key={j}
                        className="border-b border-border/60 p-2 align-top [overflow-wrap:anywhere] data-[selected=true]:bg-primary/10"
                        data-selected={
                          actions &&
                          !!(selected.length || picked.length) &&
                          (!picked.length || picked.includes(j)) &&
                          (!selected.length || checks.has(i))
                        }
                        style={{
                          maxWidth: widths[j] ?? 360,
                          background: fill
                            ? 'linear-gradient(90deg, hsl(var(--' +
                              (value! < 0 ? 'destructive' : 'primary') +
                              ') / 0.13) ' +
                              fill +
                              '%, transparent ' +
                              fill +
                              '%)'
                            : undefined,
                        }}
                      >
                        {body?.[i]?.[j] ?? String(cell ?? '')}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {summary && (
              <tfoot className="bg-muted/50">
                {(['total', 'average'] as const).map((key) => (
                  <tr key={key}>
                    {actions && <td />}
                    {columns.map((_, i) => (
                      <td key={i} className="p-2 font-semibold">
                        {stats[i] && (key === 'total' ? 'Sum ' : 'Avg ') + formatter.format(stats[i]![key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tfoot>
            )}
          </table>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-end gap-2 text-xs">
            <button
              className={control}
              type="button"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              Previous
            </button>
            {current + 1} / {totalPages}
            <button
              className={control}
              type="button"
              disabled={current >= totalPages - 1}
              onClick={() => setPage(current + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
    );

  const content = (
    <div className="not-prose min-w-0 space-y-1 text-foreground">
      {expandable && (
        <button
          type="button"
          className="float-right ml-1 rounded-md p-1.5 hover:bg-accent"
          aria-label="Expand table"
          title="Expand table"
          onClick={() => setWide(true)}
        >
          <Expand className="size-4" />
        </button>
      )}
      {panel}
    </div>
  );
  if (!expandable) return content;
  return (
    <div className="my-3 min-w-0">
      {!wide && content}
      <Dialog open={wide} onOpenChange={setWide}>
        <DialogContent
          className="not-prose max-h-[92vh] max-w-[94vw] overflow-auto text-foreground"
          aria-describedby={undefined}
        >
          <DialogTitle className="flex items-center gap-2">
            <Table2 className="size-4" />
            {title}
          </DialogTitle>
          {panel}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function ChartGrid({ chart }: { chart: Chart }) {
  const matrix = useMemo(() => asTable(chart), [chart]);
  return <Grid chart={chart} matrix={matrix} />;
}
