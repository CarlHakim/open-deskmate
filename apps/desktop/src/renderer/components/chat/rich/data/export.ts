import type { Cell, Matrix } from './model';

export function download(title: string, suffix: string, blob: Blob) {
  const link = document.createElement('a');
  const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100);
  link.download = (name || 'Data') + '.' + suffix;
  link.href = URL.createObjectURL(blob);
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
}

// Preserve numeric signs, but prevent untrusted strings becoming formulas on paste/import.
function safeCell(cell: Cell) {
  const value = String(cell ?? '');
  return typeof cell === 'string' && /^(?:\s*[=+\-@＝＋－＠]|[\t\n\r])/.test(value) ? "'" + value : value;
}

export function asDelimited(matrix: Matrix, delimiter = ',') {
  return [matrix.columns, ...matrix.rows]
    .map((row) =>
      row
        .map((cell) => {
          const value = safeCell(cell);
          return value.includes(delimiter) || /[\r\n"]/.test(value)
            ? '"' + value.replaceAll('"', '""') + '"'
            : value;
        })
        .join(delimiter)
    )
    .join('\r\n');
}

const excelNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationship = (type: string, target: string) =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
  office +
  '/' +
  type +
  '" Target="' +
  target +
  '"/></Relationships>';

function excelCell(cell: Cell) {
  if (typeof cell === 'number') return '<c t="n"><v>' + cell + '</v></c>';
  if (typeof cell === 'boolean') return '<c t="b"><v>' + Number(cell) + '</v></c>';
  const content = (cell ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return '<c t="inlineStr"><is><t xml:space="preserve">' + content + '</t></is></c>';
}

export async function makeWorkbook(matrix: Matrix) {
  const { strToU8, zipSync } = await import('fflate');
  const rows = [matrix.columns, ...matrix.rows]
    .map((row) => '<row>' + row.map(excelCell).join('') + '</row>')
    .join('');
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
      ),
      '_rels/.rels': strToU8(relationship('officeDocument', 'xl/workbook.xml')),
      'xl/workbook.xml': strToU8(
        '<workbook xmlns="' +
          excelNamespace +
          '" xmlns:r="' +
          office +
          '"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>'
      ),
      'xl/_rels/workbook.xml.rels': strToU8(relationship('worksheet', 'worksheets/sheet1.xml')),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet xmlns="' + excelNamespace + '"><sheetData>' + rows + '</sheetData></worksheet>'
      ),
    },
    { level: 1 }
  );
}

export async function exportMatrix(matrix: Matrix, type: 'csv' | 'xlsx') {
  if (type === 'csv')
    return download(
      matrix.title,
      type,
      new Blob(['\uFEFF', asDelimited(matrix)], { type: 'text/csv;charset=utf-8' })
    );
  const file = await makeWorkbook(matrix);
  download(
    matrix.title,
    type,
    new Blob([new Uint8Array(file)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
  );
}

export async function exportChart(title: string, svg: string, format: 'png' | 'svg') {
  if (format === 'svg') {
    return download(title, format, new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  }
  // The renderer permits data: images but blocks blob: image sources on file:// pages.
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth * 2;
  canvas.height = image.naturalHeight * 2;
  const context = canvas.getContext('2d');
  if (!context) throw Error('Image export unavailable');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw Error('Image export unavailable');
  download(title, format, png);
}
