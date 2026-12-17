import { useEffect, useRef, useState } from 'react';
import { useRichAnswer } from '../context';
import type { Chart, Kind, Marker } from './model';
import { asTable } from './model';
import { availableKinds, chartOptions, directions, mapOptions } from './options';
import { exportChart, exportMatrix } from './export';
import { getAccomplish } from '@/lib/accomplish';
import type { ECharts } from 'echarts/core';
import { control } from './controls';

type PlotProps =
  | { title: string; markers: Marker[]; chart?: never; route?: boolean }
  | {
      title: string;
      chart: Chart;
      markers?: never;
      onTable: () => void;
    };

export function Plot(props: PlotProps) {
  const { chart, markers, title } = props;
  const { draft, display } = useRichAnswer();
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<ECharts | null>(null);
  const [requested, setRequested] = useState<Kind>(chart?.chartType || 'bar');
  const kinds = chart ? availableKinds(chart) : [];
  const kind = kinds.includes(requested) ? requested : 'bar';
  const [selected, setSelected] = useState<number>();
  const [route, setRoute] = useState(Boolean(props.markers && props.route));
  const trip = markers && route ? directions(markers) : undefined;
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [point, setPoint] = useState('');
  const marker = selected === undefined ? undefined : markers?.[selected];

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    let cancelled = false;
    const dark = () => document.documentElement.classList.contains('dark');
    let theme = dark();
    function draw() {
      if (!instance.current) return;
      const option = chart
        ? chartOptions(chart, kind, theme)
        : mapOptions(markers || [], theme, selected, route);
      instance.current.setOption(option, { notMerge: true });
    }
    const resize =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            // A hidden or detached map has no valid coordinate transform.
            if (!node.isConnected || !node.clientWidth || !node.clientHeight) return;
            if (
              instance.current &&
              (node.clientWidth !== instance.current.getWidth() ||
                node.clientHeight !== instance.current.getHeight())
            ) {
              instance.current.resize();
            }
          });
    const observer = new MutationObserver(() => {
      if (dark() !== theme) {
        theme = dark();
        draw();
      }
    });
    async function render() {
      const { init, registerWorld } = await import('./plotEngine');
      if (markers) await registerWorld();
      if (cancelled || !node) return;
      const graph = init(node, undefined, { renderer: 'svg' });
      instance.current = graph;
      draw();
      graph.on('click', (event) => {
        if (event.componentType !== 'series') return;
        const i = event.dataIndex;
        if (markers && markers[i]) setSelected(i);
        else if (chart) {
          const index = kind === 'treemap' ? i - 1 : kind === 'heatmap' ? i % chart.labels.length : i;
          const name = kind === 'radar' ? chart.series[i]?.name : chart.labels[index];
          if (!name) return;
          const value =
            kind === 'radar'
              ? chart.series[i].values.join(', ')
              : chart.series.map((s) => s.name + ' ' + s.values[index]).join(', ');
          setPoint(name + ' — ' + value);
        }
      });
      resize?.observe(node);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      setReady(true);
    }
    setError('');
    setReady(false);
    void render().catch(() => {
      if (!cancelled) setError('Preview unavailable. The data is still available below.');
    });
    return () => {
      cancelled = true;
      resize?.disconnect();
      observer.disconnect();
      instance.current?.dispose();
      instance.current = null;
    };
  }, [kind, chart, markers, selected, route]);

  const save = async (format: 'png' | 'svg' | 'csv') => {
    if (ready) setError('');
    try {
      if (format === 'csv' && chart) return await exportMatrix(asTable(chart), format);
      if (format !== 'csv' && instance.current)
        await exportChart(title, instance.current.renderToSVGString(), format);
    } catch {
      setError(format === 'png'
        ? 'Could not create the PNG image. Try exporting as SVG instead.'
        : `Could not export this chart as ${format.toUpperCase()}.`);
    }
  };

  return (
    <div className="ra-pane min-w-0 space-y-2 text-xs">
      <div className="ra-chart-actions flex flex-wrap items-center gap-1">
        {chart && (
          <select
            className={control}
            aria-label="Chart type"
            value={kind}
            onChange={(event) => {
              setRequested(event.target.value as Kind);
              setPoint('');
            }}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k === 'horizontal' ? 'Horizontal bar' : k[0].toUpperCase() + k.slice(1)}
              </option>
            ))}
          </select>
        )}
        {props.chart && (
          <button className={control} type="button" onClick={props.onTable}>
            Table
          </button>
        )}
        {markers && (
          <select
            className={control + ' max-w-48'}
            aria-label="Focus location"
            value={selected ?? ''}
            onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : undefined)}
          >
            <option value="">All locations</option>
            {markers.map((m, i) => (
              <option key={i} value={i}>
                {route && i + 1 + '. '}
                {m.label}
              </option>
            ))}
          </select>
        )}
        {markers && markers.length >= 2 && (
          <button
            className={control}
            type="button"
            aria-pressed={route}
            onClick={() => {
              setSelected(undefined);
              setRoute(!route);
            }}
          >
            Connect stops
          </button>
        )}
        {(['png', 'svg', ...(chart ? ['csv' as const] : [])] as const).map((format) => (
          <button
            key={format}
            type="button"
            disabled={!ready && format !== 'csv'}
            className={control}
            onClick={() => void save(format)}
          >
            {format.toUpperCase()}
          </button>
        ))}
      </div>
      {chart && kind !== requested && <p role="status">Showing bars to fit these values.</p>}
      {error && <p role="alert">{error}</p>}
      <div
        ref={element}
        role="img"
        aria-label={title}
        className="ra-fill w-full min-w-0 overflow-hidden rounded-md"
        style={{
          height: kind === 'sparkline' ? 100 : display === 'compact' ? 178 : 'clamp(235px, 35vh, 500px)',
        }}
      />
      {point && (
        <div className="flex flex-wrap items-center gap-1 break-words">
          <span>{point}</span>
          {draft && (
            <button
              className={control}
              type="button"
              onClick={() =>
                draft(('Explain the selected value in “' + title + '”\n' + point).slice(0, 4000))
              }
            >
              Ask about point
            </button>
          )}
        </div>
      )}
      {markers && (
        <div className="text-muted-foreground">
          {marker && (
            <div className="mb-1 space-y-1">
              <p>
                <strong className="text-foreground">{marker.label}</strong> · {marker.lat}, {marker.lng}
              </p>
              {marker.detail && <p>{marker.detail}</p>}
              <button
                type="button"
                className={control}
                onClick={() => {
                  void getAccomplish()
                    .openExternal(
                      'https://www.openstreetmap.org/?mlat=' +
                        marker.lat +
                        '&mlon=' +
                        marker.lng +
                        '#map=13/' +
                        marker.lat +
                        '/' +
                        marker.lng
                    )
                    .catch(() => setError('Could not open OpenStreetMap.'));
                }}
              >
                Open in OpenStreetMap
              </button>
            </div>
          )}
          Offline map · Natural Earth · Scroll to zoom, drag to pan.
          {route && (
            <div className="mt-1 space-y-1">
              <p>Lines show stop order. They do not follow roads.</p>
              {trip ? (
                <button
                  className={control}
                  type="button"
                  title="Open Google Maps with all listed coordinates"
                  onClick={() =>
                    void getAccomplish()
                      .openExternal(trip)
                      .catch(() => setError('Could not open Google Maps.'))
                  }
                >
                  Open directions in Google Maps
                </button>
              ) : (
                <p>Directions support up to 11 stops.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
