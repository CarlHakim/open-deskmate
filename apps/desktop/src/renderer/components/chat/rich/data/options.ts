import type { CustomSeriesOption } from 'echarts/charts';
import type { Chart, Kind, Marker } from './model';

export function availableKinds(chart: Chart): Kind[] {
  const values = chart.series.flatMap((s) => s.values);
  const nonNegative = values.every((n) => n >= 0) && values.some((n) => n > 0);
  const available: Kind[] = [
    'bar',
    'horizontal',
    'line',
    'area',
    'stacked',
    'scatter',
    'heatmap',
    'sparkline',
  ];
  if (chart.series.length === 1) {
    available.push('waterfall');
    if (nonNegative) available.push('pie', 'doughnut', 'treemap');
  }
  if (chart.labels.length >= 3 && chart.labels.length <= 24 && nonNegative) available.push('radar');
  return available;
}

const palette = ['#25afac', '#8e88ef', '#db9a34', '#e2758c', '#539fdd', '#5fa665', '#c187d2', '#b69067'];

function surface(dark: boolean) {
  const ink = dark ? '#dce3ee' : '#263751';
  return {
    animation: false,
    backgroundColor: dark ? '#121824' : '#ffffff',
    textStyle: { color: ink, fontFamily: 'DM Sans, sans-serif', fontSize: 11 },
    color: palette,
    tooltip: { renderMode: 'richText', confine: true, appendToBody: false },
    legend: { type: 'scroll', top: 2, bottom: 'auto', textStyle: { color: ink, fontSize: 11 } },
  };
}

const drawRange: CustomSeriesOption['renderItem'] = (_params, api) => {
  const a = api.coord([api.value(0), api.value(1)]);
  const b = api.coord([api.value(0), api.value(2)]);
  const size = api.size?.([1, 0]);
  const width = Math.max(1, Math.min(42, (Array.isArray(size) ? size[0] : 10) * 0.62));
  return {
    type: 'rect',
    shape: {
      x: a[0] - width / 2,
      y: Math.min(a[1], b[1]),
      width,
      height: Math.max(1, Math.abs(a[1] - b[1])),
    },
    style: { fill: b[1] > a[1] ? palette[3] : palette[0] },
  };
};

// We construct all chart options locally. Model output never supplies ECharts options or callbacks.
export function chartOptions(chart: Chart, kind: Kind, dark: boolean) {
  const { labels, series } = chart;
  const base = surface(dark);
  const multi = series.length > 1;
  const rows = labels.map((name, i) => ({ name, value: series[0].values[i] }));
  if (kind === 'pie' || kind === 'doughnut') {
    return {
      ...base,
      series: [
        {
          type: 'pie',
          radius: [kind === 'pie' ? 0 : '43%', '70%'],
          center: ['50%', '55%'],
          label: { show: false },
          data: rows,
        },
      ],
    };
  }
  if (kind === 'treemap')
    return {
      ...base,
      legend: undefined,
      series: [
        {
          type: 'treemap',
          roam: false,
          nodeClick: false,
          top: 4,
          bottom: 4,
          left: 4,
          right: 4,
          breadcrumb: { show: false },
          data: rows,
        },
      ],
    };
  if (kind === 'radar')
    return {
      ...base,
      legend: multi ? base.legend : undefined,
      radar: {
        center: ['50%', '54%'],
        radius: '62%',
        axisName: { width: 54, overflow: 'truncate', color: base.textStyle.color },
        indicator: labels.map((name) => ({ name, max: Math.max(...series.flatMap((s) => s.values)) * 1.1 })),
      },
      series: [{ type: 'radar', data: series.map((s) => ({ name: s.name, value: s.values })) }],
    };
  const horizontal = kind === 'horizontal';
  const compact = kind === 'sparkline';
  const zoom = !compact && labels.length > 4;
  const axis = {
    axisLabel: {
      color: base.textStyle.color,
      hideOverlap: true,
      width: 80,
      overflow: 'truncate',
      fontSize: 10,
    },
    splitLine: { lineStyle: { color: dark ? '#293340' : '#e5e9f0' } },
    show: !compact,
  };
  const category = {
    ...axis,
    type: 'category',
    data: labels,
    inverse: horizontal,
    splitLine: { show: false },
  };
  const numeric = { ...axis, type: 'value' };
  const coordinates = {
    ...base,
    legend: multi && !compact ? base.legend : undefined,
    grid: {
      top: multi && !compact ? 36 : 12,
      bottom: zoom ? 40 : 10,
      left: 10,
      right: 10,
      containLabel: true,
    },
    tooltip: { ...base.tooltip, trigger: 'axis' },
    xAxis: horizontal ? numeric : category,
    yAxis: horizontal ? category : numeric,
    dataZoom: zoom
      ? [
          {
            type: 'slider',
            bottom: 7,
            height: 17,
            showDetail: false,
            brushSelect: false,
            ...(horizontal ? { yAxisIndex: 0, orient: 'horizontal' } : { xAxisIndex: 0 }),
          },
        ]
      : undefined,
  };
  if (kind === 'heatmap') {
    const all = series.flatMap((s) => s.values);
    return {
      ...coordinates,
      tooltip: base.tooltip,
      legend: undefined,
      yAxis: { ...axis, type: 'category', data: series.map((s) => s.name) },
      visualMap: {
        show: false,
        min: Math.min(...all),
        max: Math.max(...all),
        inRange: { color: ['#343966', '#2ba3a0', '#fcc558'] },
      },
      series: [{ type: 'heatmap', data: series.flatMap((s, j) => s.values.map((n, i) => [i, j, n])) }],
    };
  }
  if (kind === 'waterfall') {
    let previous = 0;
    const data = rows.map(({ value }, i) => {
      const start = previous;
      previous += value;
      return [i, start, previous, value];
    });
    return {
      ...coordinates,
      series: [
        {
          type: 'custom',
          name: series[0].name,
          renderItem: drawRange,
          clip: true,
          data,
          encode: { x: 0, y: [1, 2], tooltip: 3 },
        },
      ],
    };
  }
  const scatter = kind === 'scatter';
  const numericX = scatter && labels.every((label) => label.trim() && Number.isFinite(Number(label)));
  const line = kind === 'line' || kind === 'area' || compact;
  return {
    ...coordinates,
    xAxis: numericX ? { ...numeric, scale: true } : coordinates.xAxis,
    series: series.map((s) => ({
      type: line ? 'line' : scatter ? 'scatter' : 'bar',
      name: s.name,
      stack: kind === 'stacked' ? 'total' : undefined,
      areaStyle: kind === 'area' ? { opacity: 0.18 } : undefined,
      showSymbol: !compact && labels.length < 50,
      symbolSize: scatter ? 9 : 5,
      barMaxWidth: 48,
      data: numericX ? s.values.map((n, i) => [Number(labels[i]), n]) : s.values,
    })),
  };
}

// Straight connections are illustrative. Split at the dateline instead of drawing across the globe.
export function routeSegments(markers: Marker[]) {
  return markers.slice(1).flatMap(({ lng, lat }, i) => {
    const from = markers[i];
    const start = [from.lng, from.lat];
    const end = [lng, lat];
    if (Math.abs(lng - from.lng) <= 180) return [{ coords: [start, end] }];
    const edge = from.lng > 0 ? 180 : -180;
    const span = lng + 2 * edge - from.lng;
    const crossing = span ? from.lat + ((lat - from.lat) * (edge - from.lng)) / span : lat;
    return [{ coords: [start, [edge, crossing]] }, { coords: [[-edge, crossing], end] }];
  });
}

export function directions(markers: Marker[]) {
  if (markers.length < 2 || markers.length > 11) return;
  const points = markers.map((m) => m.lat + ',' + m.lng);
  const params = new URLSearchParams({ api: '1', origin: points[0], destination: points[points.length - 1] });
  if (points.length > 2) params.set('waypoints', points.slice(1, -1).join('|'));
  return 'https://www.google.com/maps/dir/?' + params;
}

export function mapOptions(markers: Marker[], dark: boolean, selected: number | undefined, route = false) {
  const marker = selected === undefined ? undefined : markers[selected];
  const base = surface(dark);
  const longitude = markers.map((item) => item.lng),
    latitude = markers.map((item) => item.lat);
  const west = Math.min(...longitude),
    east = Math.max(...longitude);
  const south = Math.min(...latitude),
    north = Math.max(...latitude);
  const fit =
    markers.length === 1 ? 5 : Math.max(1, Math.min(125, 210 / (east - west), 105 / (north - south)));
  return {
    ...base,
    legend: undefined,
    geo: {
      map: 'earth',
      roam: true,
      scaleLimit: { min: 1, max: 180 },
      center: marker
        ? [marker.lng, marker.lat]
        : fit > 1
          ? [(west + east) / 2, (north + south) / 2]
          : undefined,
      zoom: marker ? Math.max(fit, 8) : fit,
      itemStyle: { areaColor: dark ? '#344356' : '#d6e5ec', borderColor: base.backgroundColor },
      emphasis: { disabled: true },
    },
    series: [
      {
        type: 'scatter',
        coordinateSystem: 'geo',
        symbolSize: route ? 19 : 13,
        z: 3,
        data: markers.map((m, i) => ({
          name: m.label,
          value: [m.lng, m.lat],
          label: { show: route, formatter: String(i + 1), color: '#111827', fontSize: 10 },
          itemStyle: { color: selected === i ? palette[2] : palette[0], borderColor: '#fff' },
        })),
      },
      ...(route
        ? [
            {
              type: 'lines',
              coordinateSystem: 'geo',
              silent: true,
              data: routeSegments(markers),
              lineStyle: { color: palette[2], width: 2, opacity: 0.95 },
              symbol: ['none', 'arrow'],
              symbolSize: 7,
            },
          ]
        : []),
    ],
  };
}
