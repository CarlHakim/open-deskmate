import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { selectReleases } from './releases.mjs';
import { verifyReleasePages } from './verify-release.mjs';

const origin = 'https://github.com/CarlHakim/open-deskmate/releases';
const assets = ['installer', 'portable'].map((kind) => {
  const name = 'OpenDeskmate-1.0.0-win-x64-' + kind + '.exe';
  return { name, size: 10, browser_download_url: origin + '/download/v1.0.0/' + name };
});
const release = { tag_name: 'v1.0.0', published_at: '2026-01-01', prerelease: true, assets };
const releases = selectReleases([release]);
function preview() {
  const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
  const link = '<a href="' + origin + '/tag/v1.0.0">Release</a>';
  return new Map([
    ['/', doc('<div class="release"><span>v1.0.0</span></div>Both downloads are for v1.0.0, a Windows prerelease.')],
    ['/download/', doc('<main><p class="lead">v1.0.0 · Windows</p>' + link +
      assets.map((a) => '<a href="' + a.browser_download_url + '">Download</a>').join('') + '</main>')],
    ['/changelog/', doc('<details class="version" id="v1.0.0"><summary>v1.0.0</summary>' + link + '</details>')],
  ]);
}

test('accepts a complete prerelease but rejects a mismatch with the desktop version', () => {
  verifyReleasePages(preview(), releases, 'v1.0.0');
  assert.throws(() => verifyReleasePages(preview(), releases, 'v1.0.1'), /app version/);
});
test('ignores drafts and refuses to certify an incomplete new release', () => {
  const newer = { tag_name: 'v1.0.1', published_at: '2026-02-01', assets: [] };
  assert.deepEqual(selectReleases([release, { ...newer, draft: true }]), releases);
  const partial = selectReleases([newer, release]);
  assert.equal(partial.current, release);
  assert.throws(() => verifyReleasePages(preview(), partial, 'v1.0.0'), /missing Windows assets/);
  assert.throws(() => selectReleases([{ ...release, assets: assets.slice(0, 1) }]), /No complete/);
});
test('rejects duplicate downloads even when there are two executable links', () => {
  const pages = preview();
  pages.get('/download/').querySelector('a[href$=".exe"]').href = assets[1].browser_download_url;
  assert.throws(() => verifyReleasePages(pages, releases), /Windows download links/);
});
for (const [route, selector] of [['/', '.release span'], ['/download/', '.lead'], ['/changelog/', 'summary']]) {
  test('rejects a stale version on ' + route, () => {
    const pages = preview();
    pages.get(route).querySelector(selector).textContent = 'v0.7.0';
    assert.throws(() => verifyReleasePages(pages, releases), /Stale|Missing version/);
  });
}
