import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import assert from 'node:assert/strict';
import { published } from './releases.mjs';
import { verifyReleasePages } from './verify-release.mjs';
const root = process.env.ODM_SITE_STAGE
  ? resolve(process.env.ODM_SITE_STAGE, 'site')
  : fileURLToPath(new URL('../_site/', import.meta.url));
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const domain = 'https://opendeskmate.com';
const pages = new Map(),
  titles = new Set(),
  descriptions = new Set();
const sitemap = read('sitemap.xml');
for (const file of readdirSync(root, { recursive: true }).filter((f) => f.endsWith('index.html'))) {
  const route = '/' + file.split(sep).join('/').slice(0, -10);
  const { document: d } = parseHTML(read(file));
  const ids = Array.from(d.querySelectorAll('[id]'), (el) => el.id);
  assert.equal(ids.length, new Set(ids).size, 'Duplicate id on ' + route);
  assert.equal(d.querySelector('link[rel=canonical]').href, domain + route);
  assert.equal(d.querySelector('meta[property="og:url"]').content, domain + route);
  assert(sitemap.includes('<loc>' + domain + route + '</loc>'));
  const desc = d.querySelector('meta[name=description]').content;
  assert(d.title && !titles.has(d.title), d.title);
  assert(desc && !descriptions.has(desc), route + ' ' + desc);
  titles.add(d.title);
  descriptions.add(desc);
  pages.set(route, d);
}
const errors = new Set();
for (const [route, d] of pages) {
  for (const el of d.querySelectorAll('[href],[src]')) {
    const href = el.getAttribute('href') ?? el.getAttribute('src');
    const url = new URL(href, domain + route);
    if (!['https:', 'mailto:'].includes(url.protocol)) errors.add(route + ' unsafe ' + href);
    if (url.origin !== domain) {
      if (
        url.hostname === 'github.com' &&
        url.pathname.endsWith('.md') &&
        !url.pathname.endsWith('/CONTRIBUTING.md')
      )
        errors.add(route + ' links to Markdown ' + href);
      continue;
    }
    const target = pages.get(url.pathname);
    if (!target && (url.pathname.endsWith('/') || !existsSync(resolve(root, '.' + url.pathname))))
      errors.add(route + ' missing ' + href);
    if (url.hash && !target?.getElementById(decodeURIComponent(url.hash.slice(1))))
      errors.add(route + ' missing anchor ' + href);
  }
}
assert.equal(errors.size, 0, [...errors].join('\n'));
for (const [kind, count] of [
  ['messaging', 17],
  ['apps', 23],
]) {
  const cards = pages.get('/integrations/' + kind + '/').querySelectorAll('[data-key] a.tile');
  assert(cards.length >= count);
  for (const card of cards) {
    const guide = pages.get(card.href);
    assert(guide.querySelector('table.stackable tbody tr'), card.href);
    assert(!guide.body.textContent.includes('webhook below'), card.href);
    assert(!guide.body.textContent.includes('All apps connectors'), card.href);
  }
}
const releases = await published();
verifyReleasePages(pages, releases, process.env.EXPECTED_WINDOWS_TAG);
if (releases.versions[0] !== releases.current) {
  console.warn('Missing Windows files for', releases.versions[0].tag_name, 'so downloads use', releases.current.tag_name);
}
console.log('Verified homepage, installer, portable and changelog for', releases.current.tag_name);
const models = pages.get('/integrations/models/');
const headings = Array.from(models.querySelectorAll('.stackable th'), (th) => th.textContent);
assert.equal(headings.length, 3);
for (const row of models.querySelectorAll('.stackable tbody tr')) {
  assert.deepEqual(
    Array.from(row.querySelectorAll('.mobile-label'), (label) => label.textContent),
    headings.slice(1)
  );
}
assert.equal(
  pages.get('/features/interactive-answers/').querySelectorAll('table.answer-features tbody tr').length,
  20
);
const index = JSON.parse(read('search.json'));
assert.equal(index.length, pages.size - 2);
const searchRoutes = new Set();
for (const entry of index) {
  assert.equal(typeof entry.route, 'string', 'Search entry is missing a route');
  assert(!searchRoutes.has(entry.route), 'Duplicate search route ' + entry.route);
  searchRoutes.add(entry.route);
  assert(pages.has(entry.route), 'Search route is not a generated page ' + entry.route);
}
assert.equal(searchRoutes.size, index.length, 'Search index contains duplicate routes');
console.log('Verified metadata, links, downloads, connectors and search across', pages.size, 'pages');
