import './worker-layout';
import { renderMermaidSVG } from 'beautiful-mermaid';

// ELK layout can be expensive on a cyclic graph. This worker is disposable and
// the parent applies a deadline, including the cost of parsing.
self.onmessage = (event: MessageEvent<{ source: string; dark: boolean }>) => {
  const { source, dark } = event.data;
  try {
    const diagram = source
      .trim()
      .replace(/^\s*%%[^\n]*$/gm, '')
      .trim();
    if (
      !/^(?:graph|flowchart|stateDiagram(?:-v2)?|classDiagram|sequenceDiagram|erDiagram|xychart(?:-beta)?)\b/i.test(
        diagram
      )
    ) {
      throw Error();
    }
    const normalized = /^(?:graph|flowchart)\b/i.test(diagram)
      ? diagram.replace(/;(?=\s*(?:\w|$))/g, '\n')
      : diagram;
    if (normalized.split('\n').length > 160 || normalized.split(/--|==|~>|->/).length > 250) throw Error();
    const svg = renderMermaidSVG(
      normalized,
      dark
        ? { bg: '#171c26', fg: '#e1ecf3', accent: '#55d6bf', surface: '#1d3039' }
        : { bg: '#fbfdff', fg: '#16334b', accent: '#007869', surface: '#e6f4f3' }
    );
    self.postMessage(svg.length <= 450000 ? svg : null);
  } catch {
    self.postMessage(null);
  }
};
