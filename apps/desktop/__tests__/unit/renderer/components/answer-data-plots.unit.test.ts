// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { asDelimited, makeWorkbook } from '@/components/chat/rich/data/export';
import { asChart, asTable, kinds, readVisual } from '@/components/chat/rich/data/model';
import { availableKinds, chartOptions, directions, mapOptions, routeSegments } from '@/components/chat/rich/data/options';
import { init, registerWorld } from '@/components/chat/rich/data/plotEngine';

const matrix = { title: 'Profit', columns: ['Period', 'Amount'], rows: [['One', 1], ['Two', 2], ['Three', 4], ['Four', 3], ['Five', 5]] };
const chart = asChart(matrix)!;

describe('answer data validation', () => {
  it('accepts chart series, table rows, metrics, timelines and geographic data', () => {
    expect(readVisual({ type: 'chart', title: 'Count', labels: ['a'], values: [9] })).toMatchObject({ chart: { series: [{ values: [9] }] } });
    expect(readVisual({ type: 'chart', ...chart })).toEqual({ type: 'chart', chart });
    expect(readVisual({ type: 'table', ...matrix })).toEqual({ type: 'table', matrix });
    expect(readVisual({ type: 'metrics', items: [{ label: 'Count', value: 3, trend: [1, 3] }] })).toBeTruthy();
    expect(readVisual({ type: 'gantt', items: [{ label: 'Dev', start: '2024-02-29', progress: 10 }] })).toBeTruthy();
    expect(readVisual({ type: 'map', markers: [{ label: 'A', lat: 0, lng: -180 }] })).toBeTruthy();
    expect(asTable(chart).rows).toEqual(matrix.rows);
  });
  it.each([
    { type: 'chart', labels: ['a'], values: [1, 2] },
    { type: 'chart', labels: ['a'], values: [Infinity] },
    { type: 'chart', chartType: 'javascript', labels: ['a'], values: [1] },
    { type: 'table', columns: ['Amount'], rows: [[{}]] },
    { type: 'table', columns: ['A', 'B'], rows: [[1]] },
    { type: 'map', markers: [{ label: 'Point', lat: 91, lng: 0 }] },
    { type: 'timeline', items: [{ label: 'Test', start: '2025-02-29' }] },
    { type: 'timeline', items: [{ label: 'Test', start: '2025-03-01', end: '2025-01-01' }] },
    { type: 'metrics', items: [{ label: 'A', value: [], delta: 2 }] },
  ])('rejects invalid $type payloads', data => expect(readVisual(data)).toBeNull());

  it('does not chart incomplete columns or use pie charts for negative data', () => {
    expect(asChart({ ...matrix, rows: [['One', '1'], ['Two', '']] })).toBeNull();
    expect(availableKinds({ ...chart, series: [{ name: 'Amount', values: [1, -3] }] })).not.toContain('pie');
  });
});

describe('local chart engine', () => {
  it.each(kinds)('renders %s with bundled SVG renderer', kind => {
    const plot = init(null, undefined, { renderer: 'svg', ssr: true, width: 400, height: 260 });
    try {
      plot.setOption(chartOptions(chart, kind, true));
      expect(plot.renderToSVGString()).toMatch(/<(path|circle|rect) /);
    } finally { plot.dispose(); }
  });

  it('renders countries without a network or location service', async () => {
    await registerWorld();
    const plot = init(null, undefined, { renderer: 'svg', ssr: true, width: 380, height: 280 });
    try {
      plot.setOption(mapOptions([{ label: 'Test', lat: 50, lng: 5 }, { label: 'Next', lat: 30, lng: 2 }], false, undefined, true));
      expect(plot.renderToSVGString().match(/<path /g)?.length).toBeGreaterThan(100);
    } finally { plot.dispose(); }
  });

  it('preserves waypoint order, includes coordinates only and splits the antimeridian', () => {
    const markers = [{label:'Home', lat:0, lng:170}, {label:'Via', lat:1, lng:-170}, {label:'End', lat:3, lng:-168}];
    expect(directions(markers.slice(0, 1))).toBeUndefined();
    const link = new URL(directions(markers)!);
    expect(link.hostname).toBe('www.google.com');
    expect(Object.fromEntries(link.searchParams)).toEqual({ api:'1', origin:'0,170', waypoints:'1,-170', destination:'3,-168' });
    expect(routeSegments(markers)).toEqual([{coords:[[170,0],[180,0.5]]}, {coords:[[-180,0.5],[-170,1]]}, {coords:[[-170,1],[-168,3]]}]);
  });
});

it('escapes spreadsheet cells and keeps untrusted formulas as inline text', async () => {
  const values = { ...matrix, rows: [['A & <B>', -2], ['="danger"', 5]] };
  expect(asDelimited(values)).toContain('"\'=""danger""",5');
  const files = unzipSync(await makeWorkbook(values));
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
  expect(sheet).toContain('A &amp; &lt;B&gt;');
  expect(sheet).toContain('<v>-2</v>');
  expect(sheet).not.toContain('<f>');
});
