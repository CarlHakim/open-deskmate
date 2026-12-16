import { unzipSync } from 'fflate';

const decoder = new TextDecoder();
type Block = { text: string; heading: boolean };
type Page = { name: string; paragraphs?: Block[]; rows?: string[][] };
export type DocumentPreview = { pages: Page[]; note?: string };
const limit = 'This file is too large for an inline preview.';

function xml(bytes: Uint8Array) {
  const text = decoder.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text) || (text.match(/</g)?.length ?? 0) > 180000) throw Error(limit);
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('This document could not be decoded.');
  return doc;
}

const tags = (element: Document | Element, tag: string) =>
  Array.from(element.getElementsByTagNameNS('*', tag));
const value = (element: Element, field: string) => tags(element, field)[0]?.textContent ?? '';
const label = (element: Element) =>
  tags(element, 't')
    .map((node) => node.textContent)
    .join('')
    .slice(0, 4096);

function paragraphs(data: Uint8Array): Block[] {
  return tags(xml(data), 'p')
    .slice(0, 1000)
    .map((p) => ({
      text: label(p),
      heading: /heading|title/i.test(tags(p, 'pStyle')[0]?.getAttribute('w:val') ?? ''),
    }))
    .filter((p) => p.text);
}

function worksheet(data: Uint8Array, shared: string[]) {
  return tags(xml(data), 'row')
    .slice(0, 500)
    .map((row) => {
      const cells: string[] = [];
      for (const cell of tags(row, 'c').slice(0, 60)) {
        const col = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const index = col
          ? Array.from(col).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
          : cells.length;
        if (index >= 60) continue;
        const text = value(cell, 'v');
        const type = cell.getAttribute('t');
        cells[index] = (
          type === 's' ? (shared[Number(text)] ?? '') : type === 'inlineStr' ? label(cell) : text
        ).slice(0, 4096);
      }
      return Array.from(cells, (cell) => cell ?? '');
    });
}

// Read only selected Office XML parts. Ignore macros, HTML, external relationships,
// embedded images and executable content. ZIP listing never extracts files.
export function officePreview(data: Uint8Array, ext: string): DocumentPreview {
  const names: string[][] = [];
  let budget = 6 * 1024 * 1024;
  const include =
    ext === 'docx'
      ? /^word\/document\.xml$/
      : ext === 'xlsx'
        ? /^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/
        : ext === 'pptx'
          ? /^ppt\/slides\/slide\d+\.xml$/
          : null;
  let count = 0;
  const entries = unzipSync(data, {
    filter(entry) {
      if (names.length >= 4096 || entry.name.length > 1024) throw Error(limit);
      names.push([entry.name, String(entry.originalSize)]);
      if (!include?.test(entry.name)) return false;
      budget -= Math.max(entry.size, entry.originalSize);
      if (++count > 120 || budget < 0 || !Number.isSafeInteger(budget)) throw Error(limit);
      return true;
    },
  });
  if (ext === 'zip') return { pages: [{ name: 'Archive', rows: [['File', 'Bytes'], ...names] }] };
  const shared = entries['xl/sharedStrings.xml']
    ? tags(xml(entries['xl/sharedStrings.xml']), 'si').map(label)
    : [];
  const parts = Object.keys(entries)
    .filter((name) => name !== 'xl/sharedStrings.xml')
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  if (!parts.length) throw Error('No readable pages in this document.');
  const pages = parts.map((name, i) => {
    const bytes = entries[name];
    if (ext === 'xlsx') return { name: 'Sheet ' + (i + 1), rows: worksheet(bytes, shared) };
    return { name: ext === 'pptx' ? 'Slide ' + (i + 1) : 'Document', paragraphs: paragraphs(bytes) };
  });
  const note =
    ext === 'xlsx'
      ? 'Cached values only. Up to 500 rows and 60 columns per sheet.'
      : 'Text preview in file order. Pictures, layout and embedded content are omitted.';
  return { pages, note };
}

export function delimited(text: string, separator: string) {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  function push() {
    const row = rows[rows.length - 1];
    if (row.length < 60) row.push(cell.slice(0, 4096));
    cell = '';
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (quoted) cell += c;
    else if (c === separator) push();
    else if (c === '\n' || c === '\r') {
      push();
      if (rows.length === 500) return rows;
      rows.push([]);
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else cell += c;
  }
  if (cell || rows.at(-1)?.length) push();
  else rows.pop();
  return rows;
}
