import { readFileSync } from 'node:fs';

const repo = 'CarlHakim/open-deskmate';
const origin = 'https://github.com/' + repo;
export async function published() {
  let list = [];
  if (process.env.RELEASES_FILE) list = JSON.parse(readFileSync(process.env.RELEASES_FILE, 'utf8'));
  else {
    for (let page = 1; ; page++) {
      const headers = { 'User-Agent': 'OpenDeskMate-Pages' };
      if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
      const response = await fetch(
        'https://api.github.com/repos/' + repo + '/releases?per_page=100&page=' + page,
        { headers }
      );
      if (!response.ok) throw Error('Could not read release information: ' + response.status);
      const items = await response.json();
      list.push(...items);
      if (items.length < 100) break;
    }
  }
  return selectReleases(list);
}
export function selectReleases(list) {
  const versions = list
    .filter((r) => !r.draft && r.published_at && /^v\d+\.\d+\.\d+([-.][\w.-]+)?$/.test(r.tag_name))
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  const current = versions.find((r) => ['installer', 'portable'].every((t) => asset(r, t)));
  if (!current) throw Error('No complete Windows release');
  return { versions, current };
}
function asset(r, key) {
  return (r.assets ?? []).find(
    (a) =>
      a.name === 'OpenDeskmate-' + r.tag_name.slice(1) + '-win-x64-' + key + '.exe' &&
      a.size > 0 &&
      a.browser_download_url === origin + '/releases/download/' + r.tag_name + '/' + a.name
  );
}
export function windowsDownloads(release) {
  return ['installer', 'portable'].map((key) => asset(release, key).browser_download_url);
}
const date = (r) =>
  new Date(r.published_at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
export function releasePages({ page, escape: e, md }, { versions, current: r }) {
  const tag = r.tag_name;
  const label = r.prerelease ? 'Windows prerelease' : 'Windows release';
  page(
    'download',
    'Download OpenDeskMate',
    tag + ' · ' + date(r) + ' · ' + label + ' · x64',
    `<div class="downloads">${['installer', 'portable']
      .map((key) => {
        const a = asset(r, key);
        return (
          '<div class="file"><div class="kicker">Windows x64 · ' +
          (a.size / 1e6).toFixed(1) +
          ' MB</div><h2>' +
          (key === 'installer' ? 'Installer' : 'Portable') +
          '</h2><p>' +
          (key === 'installer'
            ? 'Install OpenDeskMate on this PC. Choose this for everyday use.'
            : 'Run the executable without installation. Allow a few minutes for the tools to extract.') +
          '</p><a class="button accent" href="' +
          e(a.browser_download_url) +
          '">Download ' +
          key +
          ' ↓</a><small>' +
          e(a.name) +
          '</small>' +
          (a.digest?.startsWith('sha256:')
            ? '<details><summary>SHA-256 checksum</summary><code>' +
              e(a.digest.slice(7)) +
              '</code></details>'
            : '') +
          '</div>'
        );
      })
      .join('')}</div>
 <h2>How to check your Windows download</h2><p>Close any running copy before updating. ${/unsigned/i.test(r.body || '') ? 'These Windows builds are unsigned. Windows may show a SmartScreen prompt.' : ''} To verify the file, open PowerShell in your download folder. Run <code>Get-FileHash ".\\${e(asset(r, 'installer').name)}"</code> for the installer or substitute the portable filename. Compare the result with the SHA-256 checksum for that file. If the values differ, discard the download and get a fresh copy from the release page.</p>
 <p><a href="/guides/getting-started/">Set up your first agent →</a> · <a href="/changelog/">View release history</a> · <a href="${origin}/releases/tag/${tag}">View release files on GitHub ↗</a></p>`,
    'Windows',
    true
  );
  page(
    'changelog',
    'Changelog',
    'Select a version to read its original release notes. Older versions may describe settings or limits that have since changed.',
    versions
      .map((v, i) => {
        const title = (v.name || v.tag_name).replace(/^OpenDeskmate\s+v[\w.-]+\s*[—–-]?\s*/i, '');
        const notes = (v.body || '')
          .replace(/^# .+\r?\n/, '')
          .replace(
            /\]\(https:\/\/github.com\/CarlHakim\/open-deskmate\/blob\/[^/]+\/docs\/rich-answers.md\)/g,
            '](/features/interactive-answers/)'
          )
          .replace(
            /\]\(https:\/\/github.com\/CarlHakim\/open-deskmate\/blob\/[^/]+\/docs\/opencode-runtime.md\)/g,
            '](/integrations/models/)'
          );
        return `<details class="version" id="${v.tag_name}" ${i === 0 ? 'open' : ''}><summary><span><small>${date(v)} · ${v.prerelease ? 'Prerelease' : 'Release'}</small>${v.tag_name} ${e(title)}</span></summary>${md.render(notes)}<p><a href="${origin}/releases/tag/${v.tag_name}">View this release on GitHub ↗</a></p></details>`;
      })
      .join(''),
    'Release history',
    true
  );
}
