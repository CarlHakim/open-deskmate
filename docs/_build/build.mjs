import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import { parseHTML } from 'linkedom';
import { collections, articles, screenshots } from './library.mjs';
import { catalog } from './catalog.mjs';
import { connectorPages } from './connectors.mjs';
import { published, releasePages } from './releases.mjs';

const docs = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(docs, '_site');
const read = (f) => readFileSync(resolve(docs, f), 'utf8').replaceAll('\r\n', '\n');
const write = (name, data) => {
  const file = resolve(output, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};
const domain = 'https://opendeskmate.com';
const md = new MarkdownIt({ html: false, linkify: false });
const e = md.utils.escapeHtml;
const releases = await published();
const tag = releases.current.tag_name;
rmSync(output, { recursive: true, force: true });
mkdirSync(output);
for (const file of [
  'CNAME',
  'site.js',
  'pages.js',
  'styles.css',
  'pages.css',
  'logo.png',
  ...Object.keys(screenshots).map((n) => n + '.png'),
]) {
  copyFileSync(resolve(docs, file), resolve(output, file));
}
const connectorList = (kind) => catalog.filter((item) => item.kind === kind);
const home = read('index.html')
  .replaceAll(/v\d+\.\d+\.\d+/g, tag)
  .replace(/\d+ app integrations/, connectorList('apps').length + ' app integrations')
  .replace(/\d+ messaging connectors/, connectorList('messaging').length + ' messaging connectors')
  .replace(
    /<ul data-connectors="(apps|messaging)">[\s\S]*?<\/ul>/g,
    (_, kind) =>
      '<ul>' +
      connectorList(kind)
        .map(
          ({ id, name }) => '<li><a href="/integrations/' + kind + '/' + id + '/">' + e(name) + '</a></li>'
        )
        .join('') +
      '</ul>'
  )
  .replace('a Windows prerelease', releases.current.prerelease ? 'a Windows prerelease' : 'a Windows release')
  .replace(/(href|src)="\.\//g, '$1="/');
const start = home.slice(0, home.indexOf('<main id="main">'));
const end = home.slice(home.indexOf('<footer id="contact">'));
const search = [];
const routes = new Set(['/']);
const escapeAttr = (s) => e(s).replaceAll('\n', ' ');
function card([path, title, summary], group) {
  const shot = path.startsWith('features/') && articles.find((a) => a[0] === path)?.[4];
  return `<a class="tile" href="/${path}/">${shot ? '<img loading="lazy" src="/' + shot + '.png" width="1680" height="960" alt="">' : ''}<div><small>${e(group)}</small><h2>${e(title)} <span aria-hidden="true">→</span></h2><p>${e(summary)}</p></div></a>`;
}
function filter(label, list) {
  return `<div class="filter"><label>${e(label)}<input type="search" placeholder="Search by name or action…" autocomplete="off"></label><output role="status"></output><div class="tiles">${list.map((a) => '<div data-key="' + escapeAttr(a.text.toLowerCase()) + '">' + a.html + '</div>').join('')}</div></div>`;
}
const groups = Object.keys(collections);
const links = (section, current) => {
  const items = articles.filter((a) => a[0].startsWith(section + '/'));
  if (section === 'integrations')
    items.push(['integrations/apps', 'App connectors'], ['integrations/messaging', 'Messaging connectors']);
  return `<div><a class="group" href="/${section}/">${collections[section][0]}</a>${items.map(([path, label]) => '<a href="/' + path + '/" ' + (current === path ? 'aria-current="page"' : '') + '>' + e(label) + '</a>').join('')}</div>`;
};
function page(path, title, description, content, group, wide = false) {
  const route = '/' + path + '/';
  if (routes.has(route)) throw Error('Duplicate page ' + route);
  routes.add(route);
  const { document } = parseHTML(start + '</body></html>');
  const preview = articles.find((item) => item[0] === path)?.[4];
  if (preview)
    document
      .querySelector('meta[property="og:image"]')
      .setAttribute('content', domain + '/' + preview + '.png');
  document.title = title + ' | OpenDeskMate';
  document.querySelector('[rel=canonical]').href = domain + route;
  for (const [selector, value] of [
    ['name=description', description],
    ['property="og:description"', description],
    ['property="og:title"', document.title],
    ['property="og:url"', domain + route],
  ]) {
    document.querySelector('meta[' + selector + ']').setAttribute('content', value);
  }
  const section = path.split('/')[0];
  document.querySelector('#nav a[href="/' + section + '/"]')?.setAttribute('aria-current', 'page');
  const raw = document.toString();
  const head = raw.slice(0, raw.indexOf('</body>'));
  const guide = section === 'guides' && path === 'guides';
  const sidebar = wide
    ? ''
    : `<aside class="guide-index"><a class="find" href="/guides/#search">Search documentation <span>/</span></a>
 <button aria-expanded="false" aria-controls="sections">Browse sections +</button>
 <nav id="sections" aria-label="Documentation">${[section, ...groups.filter((s) => s !== section)].map((s) => links(s, path)).join('')}</nav></aside>`;
  const searchBox = guide
    ? `<section class="search" id="search"><label>Search guides, integrations and features<input type="search" id="query" placeholder="Try Telegram, token allowance or Git…" autocomplete="off"></label><output role="status"></output><div id="results"></div></section>`
    : '';
  const main = `<main id="main" class="inner"><div class="wrap ${wide ? 'wide' : 'columns'}">${sidebar}
 <div class="content">
 <div class="kicker">${e(group)}</div><h1>${wide ? title.replace(/(\S+(?: \S+)?$)/, '<em>$1</em>') : e(title)}</h1>
 <p class="lead">${e(description)}</p>${searchBox}
 <div class="prose">${content}</div>
 </div></div></main>`;
  if (!guide) {
    const body = parseHTML('<html><body>' + content + '</body></html>').document.body;
    body.querySelectorAll('script,style').forEach((t) => t.remove());
    search.push({ title, route, group, description, text: body.textContent.replace(/\s+/g, ' ').trim() });
  }
  write(path + '/index.html', head + main + end);
}

function picture(name) {
  const [title, desc, points] = screenshots[name];
  return `<figure class="annotated"><div><a href="/${name}.png" data-title="${e(title)}" aria-label="Enlarge ${e(title)}"><img src="/${name}.png" width="1680" height="960" alt="${e(desc)}"></a>
 ${points.map(([x, y, label, text], i) => '<button style="left:' + x + '%;top:' + y + '%" aria-label="' + e(label) + '" aria-pressed="' + (i === 0) + '" data-note="' + e(text) + '">' + (i + 1) + '</button>').join('')}</div>
 <figcaption aria-live="polite"><strong>${e(points[0][2])}</strong> ${e(points[0][3])}</figcaption>
 <div class="figure-tools"><button data-pins>Hide annotations</button><button data-expand>Enlarge ↗</button></div></figure>`;
}
const redirect = {
  'interactive-answers-and-choices': 'features/interactive-answers',
  subagents: 'features/agents',
  'project-management': 'features/project-management',
  'usage-estimate': 'guides/budgets',
  assignees: 'features/project-management',
  'local-models-and-ollama': 'guides/ollama',
  workboard: 'features/project-management',
  'answer-actions': 'features/interactive-answers',
  'activity-timeline-and-recovery': 'guides/troubleshooting',
  'model-api-settings': 'integrations/models',
  agents: 'features/agents',
  'build-smoke-testing': 'features/build-mode',
  'build-mode': 'features/build-mode',
  'build-mode-safety': 'guides/privacy',
  automations: 'features/automations',
  'saving-answers-and-exports': 'guides/scrapbook',
};
function articleMarkdown(key) {
  const file = key.startsWith('help:')
    ? '../apps/desktop/resources/help-defaults/' + key.slice(5)
    : '_articles/' + key;
  const source = read(file + '.md')
    .replace(/^# [^\n]+\n/, '')
    .replace(
      '<!-- account-notes -->',
      '## Subscription accounts\n\n' +
        read('opencode-runtime.md').split('## Connecting an account')[1].split('## Runtime verification')[0]
    )
    .replace(/\]\(([^)]+)\.md\)/g, (m, target) =>
      redirect[basename(target)] ? '](/' + redirect[basename(target)] + '/)' : m
    );
  return md
    .render(source)
    .replace(/<table>[\s\S]*?<\/table>/g, (t) => '<div class="scrollable" tabindex="0">' + t + '</div>');
}
for (const [path, title, desc, source, shot] of articles) {
  const section = path.split('/')[0];
  let html = shot ? picture(shot) : '';
  if (path === 'features/interactive-answers') html += read('_build/demo.html');
  const article = articleMarkdown(source);
  html += path === 'features/interactive-answers'
    ? article.replace('<table>', '<table class="answer-features">')
    : article;
  if (path === 'features/agents') html += picture('settings');
  if (path === 'features/project-management') html += picture('project-management-page');
  page(path, title, desc, html, collections[section][0]);
}
for (const section of ['features', 'guides']) {
  const [group, title, desc] = collections[section];
  const items = articles.filter((a) => a[0].startsWith(section + '/'));
  page(
    section,
    title,
    desc,
    '<div class="tiles">' + items.map((a) => card(a, group)).join('') + '</div>',
    group,
    section === 'features'
  );
}
connectorPages({ page, escape: e, card, filter });
releasePages({ page, escape: e, md }, releases);
write('search.json', JSON.stringify(search));
write('index.html', home);
write('robots.txt', 'User-agent: *\nAllow: /\nSitemap: ' + domain + '/sitemap.xml\n');
write(
  'sitemap.xml',
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    [...routes].map((route) => '<url><loc>' + domain + route + '</loc></url>').join('') +
    '</urlset>'
);
console.log('Generated', routes.size, 'pages for', tag);
