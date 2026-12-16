import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5';

const names = (value: string) => new Set(value.split(/\s+/));
const htmlElements = names(
  'address article aside blockquote br button caption code col colgroup data dd details div dl dt em figcaption figure footer ' +
    'h1 h2 h3 h4 h5 h6 header hr i input label legend fieldset li main mark meter nav ol optgroup option output p pre progress ' +
    'section select small span strong sub summary sup table tbody td tfoot th thead time tr ul b u s del ins kbd samp bdi q abbr a'
);
const svgElements = names(
  'svg title desc g defs circle ellipse path rect line polyline polygon text tspan linearGradient radialGradient stop clipPath marker'
);
const htmlAttributes = names(
  'title id class dir lang role open colspan rowspan disabled checked selected placeholder type value min max step'
);
const vectorAttributes = names(
  'viewBox preserveAspectRatio id class width height x y dx dy x1 y1 x2 y2 rx ry r cx cy fx fy d points transform ' +
    'fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity stroke-dasharray stroke-dashoffset ' +
    'font-size font-weight font-style font-family text-anchor dominant-baseline opacity offset stop-color stop-opacity gradientUnits ' +
    'gradientTransform marker-start marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient clip-path clip-rule'
);
const voidTags = names('br col hr input');
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escape = (text: string) => text.replace(/[&<>"]/g, (char) => entities[char]);

// Drop remote resources, including CSS imports, before rendering or exporting standalone SVG.
function cleanCss(value: string) {
  const clean = value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')\s*;/gi, '');
  const checked = clean.replace(/url\(\s*#[\w-]+\s*\)/gi, '');
  return /[\\<>]|@(?!media\b|supports\b|layer\b)|(?:url|image-set|image|src|element|expression)\s*\(/i.test(
    checked
  )
    ? ''
    : clean;
}

export const invalid = 'This preview is too complex. Try a smaller example.';

// parse5 never creates live DOM nodes or fetches linked resources. Rebuild only supported
// elements and attributes. Navigation, scripts, event handlers and forms are never copied.
export function cleanMarkup(source: string, vector = false) {
  if (source.length > (vector ? 450000 : 128000) || source.split('<').length > 7000) throw Error(invalid);
  let count = 0;
  function serialize(node: Tree.ChildNode, svg: boolean, depth: number): string {
    if (++count > 6500 || depth > 64) throw Error(invalid);
    if ('value' in node) return escape(node.value);
    if (!('tagName' in node)) return '';
    const tag = node.tagName;
    if (tag === 'style') {
      const css = cleanCss(node.childNodes.map((n) => ('value' in n ? n.value : '')).join(''));
      return '<style>' + (svg ? escape(css) : css) + '</style>';
    }
    const inSvg = svg || tag === 'svg';
    if (!(inSvg ? svgElements : htmlElements).has(tag)) return '';
    const allowed = inSvg ? vectorAttributes : htmlAttributes;
    let markup = '<' + tag;
    if (tag === 'svg') markup += ' xmlns="http://www.w3.org/2000/svg"';
    if (tag === 'input') markup += ' autocomplete="off"';
    for (const { name, value, namespace } of node.attrs) {
      if (namespace || (name !== 'style' && !allowed.has(name) && !/^aria-[a-z]+$/.test(name))) continue;
      if (name === 'type' && !/^(?:text|number|range|checkbox|radio|button)$/.test(value)) continue;
      const safe = name === 'style' || inSvg ? cleanCss(value) : value;
      markup += ' ' + name + '="' + escape(safe) + '"';
    }
    markup += '>';
    if (voidTags.has(tag)) return markup;
    return markup + node.childNodes.map((n) => serialize(n, inSvg, depth + 1)).join('') + '</' + tag + '>';
  }
  const fragment = parseFragment(source);
  if (vector) {
    const root = fragment.childNodes.find((n) => 'tagName' in n && n.tagName === 'svg');
    if (!root) throw Error('A complete SVG element is required.');
    return serialize(root, true, 0);
  }
  const fragmentHTML = fragment.childNodes.map((node) => serialize(node, false, 0)).join('');
  if (!fragmentHTML.trim()) throw Error('No supported HTML elements to display.');
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<style>body{font:14px/1.5 system-ui,sans-serif;color:#142332;overflow-wrap:anywhere}button,input,select{font:inherit}' +
    'summary{cursor:pointer}svg{max-width:100%}table{border-collapse:collapse}th,td{padding:5px;border:1px solid #ccd}</style>' +
    '</head><body>' +
    fragmentHTML +
    '</body></html>'
  );
}
