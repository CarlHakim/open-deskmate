import { Children, isValidElement, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useRichAnswer } from './context';
import { ChartGrid, Grid } from './data/Grid';
import { MilestoneTask } from './data/MilestoneTask';
import { Plot } from './data/Plot';
import { control } from './data/controls';
import { readVisual, type Metric, type Milestone } from './data/model';

export const isDataVisual = (data: Record<string, unknown>) => !!readVisual(data);

export function DataVisual({ data }: { data: Record<string, unknown> }) {
  const visual = useMemo(() => readVisual(data), [data]);
  if (!visual) return null;
  switch (visual.type) {
    case 'table':
      return <Grid matrix={visual.matrix} />;
    case 'chart':
      return <ChartGrid chart={visual.chart} />;
    case 'metrics':
      return <MetricCards items={visual.items} />;
    case 'timeline':
    case 'gantt':
      return <Timeline items={visual.items} defaultGantt={visual.type === 'gantt'} />;
    case 'map':
      return (
        <Plot
          title={typeof data.title === 'string' ? data.title : 'Map'}
          markers={visual.markers}
          route={visual.route}
        />
      );
  }
}

function cellText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (isValidElement<{ children?: ReactNode; alt?: string }>(child)) {
        return child.type === 'br' ? '\n' : (child.props.alt ?? cellText(child.props.children));
      }
      return String(child ?? '');
    })
    .join('');
}

function decodeTable(children: ReactNode) {
  function elements(nodes: ReactNode, tag: string) {
    return Children.toArray(nodes).flatMap((node) =>
      isValidElement<{ children?: ReactNode }>(node) && node.type === tag ? [node.props.children] : []
    );
  }
  const header = elements(elements(children, 'thead'), 'tr');
  const headings = elements(header, 'th');
  const body = elements(elements(children, 'tbody'), 'tr').map((row) => elements(row, 'td'));
  if (
    !headings.length ||
    headings.length > 64 ||
    !body.length ||
    body.length > 5000 ||
    body.some((row) => row.length !== headings.length)
  )
    return;
  const matrix = {
    title: 'Answer table',
    columns: headings.map(cellText),
    rows: body.map((row) => row.map(cellText)),
  };
  return { matrix, headings, body };
}

// Keep the original React nodes, including Markdown links and inline formatting, for visible cells.
export function RichTable({ children, node: _node, ...table }: ComponentProps<'table'> & { node?: unknown }) {
  const { display } = useRichAnswer();
  const grid = useMemo(() => (display === 'text' ? undefined : decodeTable(children)), [children, display]);
  if (!grid) return <table {...table}>{children}</table>;
  return <Grid {...grid} expandable />;
}

function Sparkline({ values }: { values: number[] }) {
  const low = Math.min(...values);
  const range = Math.max(...values) - low;
  const points = values
    .map(
      (value, i) =>
        (i * 98) / Math.max(1, values.length - 1) + 1 + ',' + (range ? 23 - (21 * (value - low)) / range : 12)
    )
    .join(' ');
  return (
    <svg
      className="h-7 w-full text-primary"
      role="img"
      aria-label={'Trend ' + values.join(', ')}
      viewBox="0 0 100 25"
      preserveAspectRatio="none"
    >
      <polyline
        stroke="currentColor"
        fill="none"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        points={points}
      />
    </svg>
  );
}

function MetricCards({ items }: { items: Metric[] }) {
  return (
    <div
      className="grid gap-2"
      style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,130px),1fr))' }}
    >
      {items.map((m, i) => (
        <div
          key={i}
          className="space-y-1 rounded-lg border border-border bg-muted/25 p-3 text-xs [overflow-wrap:anywhere]"
        >
          <span className="text-muted-foreground">{m.label}</span>
          <div className="flex items-center justify-between gap-1">
            <strong className="text-lg tabular-nums">
              {typeof m.value === 'number' ? m.value.toLocaleString() : m.value}
            </strong>
            {m.progress !== undefined && (
              <svg
                className="size-8 shrink-0 text-primary"
                viewBox="0 0 32 32"
                role="img"
                aria-label={m.progress + '%'}
              >
                <circle
                  cx="16"
                  cy="16"
                  r="13"
                  stroke="currentColor"
                  strokeWidth="3"
                  opacity=".15"
                  fill="none"
                />
                <circle
                  cx="16"
                  cy="16"
                  r="13"
                  stroke="currentColor"
                  strokeWidth="3"
                  fill="none"
                  pathLength="100"
                  strokeDasharray={m.progress + ' 100'}
                  transform="rotate(-90 16 16)"
                />
              </svg>
            )}
          </div>
          {m.delta !== undefined && (
            <span className="font-medium tabular-nums">
              {typeof m.delta === 'number' && m.delta > 0 ? '+' : ''}
              {m.delta}
            </span>
          )}
          {m.trend && <Sparkline values={m.trend} />}
          {m.detail && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">Details</summary>
              {m.detail}
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

function Timeline({ items, defaultGantt }: { items: Milestone[]; defaultGantt: boolean }) {
  const [gantt, setGantt] = useState(defaultGantt);
  const ordered = [...items].sort((a, b) => a.start.localeCompare(b.start));
  const first = ordered[0].start;
  const last = ordered
    .map((item) => item.end || item.start)
    .sort()
    .at(-1)!;
  const span = Date.parse(last) - Date.parse(first) + 86400000;
  return (
    <div className="ra-pane space-y-2 text-xs">
      <div className="flex items-center gap-1">
        <button className={control} type="button" aria-pressed={!gantt} onClick={() => setGantt(false)}>
          Timeline
        </button>
        <button className={control} type="button" aria-pressed={gantt} onClick={() => setGantt(true)}>
          Gantt
        </button>
      </div>
      {gantt && (
        <div className="flex justify-between text-muted-foreground">
          <span>{first}</span>
          <span>{last}</span>
        </div>
      )}
      <div className="ra-fill max-h-[55vh] overflow-auto">
        {ordered.map((item, index) => {
          const dates = item.start + (item.end ? ' – ' + item.end : '');
          const from = ((Date.parse(item.start) - Date.parse(first)) / span) * 100;
          const width =
            ((Date.parse(item.end || item.start) - Date.parse(item.start) + 86400000) / span) * 100;
          return (
            <details
              key={index}
              className={
                gantt ? 'border-b border-border py-2' : 'ml-1 border-l-2 border-primary/40 pb-3 pl-3'
              }
            >
              <summary className="cursor-pointer [overflow-wrap:anywhere]">
                <span className="font-semibold">{item.label}</span>
                <span className="ml-1 text-muted-foreground">
                  {dates}
                  {item.progress !== undefined && ' · ' + item.progress + '%'}
                </span>
                {gantt && (
                  <span className="mt-1 block overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-2 rounded-full bg-primary/40"
                      style={{ marginLeft: from + '%', width: width + '%', minWidth: 3 }}
                    >
                      <span
                        className="block h-full rounded-full bg-primary"
                        style={{ width: (item.progress ?? 100) + '%' }}
                      />
                    </span>
                  </span>
                )}
              </summary>
              {item.detail && <p className="my-1">{item.detail}</p>}
              <MilestoneTask item={item} />
            </details>
          );
        })}
      </div>
    </div>
  );
}
