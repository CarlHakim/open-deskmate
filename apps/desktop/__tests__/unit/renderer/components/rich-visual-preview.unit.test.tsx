// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VisualPreview } from '@/components/chat/rich/VisualPreview';
import ReactPreview from '@/components/chat/rich/preview/ReactPreview';
import { cleanMarkup } from '@/components/chat/rich/preview/markup';
import { adaptDiagram } from '@/components/chat/rich/preview/diagram';

afterEach(cleanup);

it('shows static HTML with scripts, resources, navigation and submissions disabled', () => {
  render(<VisualPreview language="html" source={'<style>@import "https://example.test/"; p{color:red}</style>' +
    '<p>Hello</p><a href="/abc">Link</a><script>void 0</script><img src="local.png"><iframe srcdoc="external"></iframe>' +
    '<meta http-equiv="refresh" content="0;url=elsewhere"><input type="file" onchange="read()">' +
    '<style>p{background:url(https://example.test)}</style><button onclick="go()">Test</button>'} />);
  const frame = screen.getByTitle('Offline HTML preview');
  expect(frame).toHaveAttribute('sandbox', '');
  const doc = frame.getAttribute('srcdoc')!;
  expect(doc).toContain("default-src 'none'");
  expect(doc).toContain('<p>Hello</p>');
  expect(doc).toContain('p{color:red}');
  expect(doc).not.toMatch(/<script|onclick|external|<iframe|refresh|<img|https:|type="file"|href=|onchange/);
});

it('keeps vector geometries and local markers while stripping executable or foreign content', () => {
  const clean = cleanMarkup('<svg viewBox="0 0 20 20" onload="open()"><style>@import url("https://example.test"); text{fill:red}</style>' +
    '<foreignObject><p>Untrusted</p></foreignObject><script>open()</script><image href="https://example.test"/>' +
    '<path d="M1 1L4 4" marker-end="url(#arrow)"/><text x="1">A &amp; B</text></svg>', true);
  expect(clean).not.toMatch(/https:|open\(\)|foreignObject|onload|<script|Untrusted/);
  expect(clean).toContain('marker-end="url(#arrow)"');
  expect(clean).toContain('viewBox="0 0 20 20"');
  expect(clean).toContain('A &amp; B');
  expect(clean).toContain('text{fill:red}');
});

it('renders local JSX expressions and state updates from controls', () => {
  render(<ReactPreview source={'export default function App() {const [n,setN]=React.useState(10); const total=n*2; return <div>' +
    '<input type="range" min={0} max={100} value={n} onChange={(e)=>setN(Number(e.target.value))}/>' +
    '<output>{total.toFixed(2)}</output><button onClick={()=>setN(prev=>prev+1)}>Add one</button></div>}'} />);
  expect(screen.getByText('20.00')).toBeVisible();
  fireEvent.change(screen.getByRole('slider'), { target: { value: '12' } });
  expect(screen.getByText('24.00')).toBeVisible();
  fireEvent.click(screen.getByText('Add one'));
  expect(screen.getByText('26.00')).toBeVisible();
  fireEvent.click(screen.getByText('Reset'));
  expect(screen.getByText('20.00')).toBeVisible();
});

it.each([
  '<iframe src="https://example.test"/>',
  '<script>start()</script>',
  '<button onClick={()=>fetch("https://example.test")}>Fetch</button>',
  '<div>{window.accomplish}</div>',
  '<input type="file" />',
  '<div dangerouslySetInnerHTML={{__html:"<script />"}} />',
  'function App(){while(true){}return <p>Ignored</p>;}',
])('rejects unsupported JSX without executing it', source => {
  render(<ReactPreview source={source} />);
  expect(screen.getByText(/Scripts and external libraries cannot run/)).toBeVisible();
});

it('bounds large and deeply nested markup before display', () => {
  expect(() => cleanMarkup('x'.repeat(128001))).toThrow(/too complex/);
  expect(() => cleanMarkup('<div>'.repeat(100))).toThrow(/too complex/);
});

it('preserves labels and values when turning a Mermaid pie chart into interactive data', () => {
  expect(adaptDiagram('pie showData title Work\n"Design": 10\n"Build": 27.5')).toMatchObject({
    kind: 'data', data: { chartType: 'pie', labels: ['Design', 'Build'], values: [10, 27.5] },
  });
});

it('derives Gantt dates from named dependencies and rejects unknown references', () => {
  const source = 'gantt\n dateFormat YYYY-MM-DD\nDesign :done, a1, 2026-03-01, 2d\nDeliver :a2, after a1, 1w';
  expect(adaptDiagram(source)).toMatchObject({ kind: 'data', data: { type: 'gantt', items: [
    { label: 'Design', start: '2026-03-01', end: '2026-03-03', progress: 100 },
    { label: 'Deliver', start: '2026-03-03', end: '2026-03-10' },
  ] } });
  expect(() => adaptDiagram(source.replace('after a1', 'after other'))).toThrow();
});

it('preserves sibling and nested relationships in mind maps', () => {
  const diagram = adaptDiagram('mindmap\n  root((Plan))\n    Design\n      Sketch\n    Build');
  expect(diagram).toMatchObject({ kind: 'layout', source: 'flowchart LR\nnode1["Plan"]\nnode1 --> node2["Design"]\nnode2 --> node3["Sketch"]\nnode1 --> node4["Build"]' });
});

it('shows multi-event timelines, including non-date periods', () => {
  render(<VisualPreview language="mermaid" source={'timeline\n title Build\n Q1 : Plan : Design\n : Sketch\n Q2 : Ship'} />);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByText('Sketch')).toBeVisible();
});

it('bounds concurrent layout workers and terminates overdue and unmounted diagrams', () => {
  vi.useFakeTimers();
  const start = vi.fn();
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class { postMessage = start; terminate = terminate; });
  try {
    const view = render(<>{[1, 2, 3].map(key => <VisualPreview key={key} language="mermaid" source="graph LR; A --> B"/>)}</>);
    act(() => vi.advanceTimersByTime(200));
    expect(start).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(8000));
    expect(terminate).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(3);
    view.unmount();
    expect(terminate).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});
