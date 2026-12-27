import assert from 'node:assert/strict';
import { windowsDownloads } from './releases.mjs';

export function verifyReleasePages(pages, { current, versions }, expectedTag) {
  const tag = current.tag_name;
  if (expectedTag) {
    assert.equal(tag, expectedTag, 'The newest complete Windows release does not match the app version');
    assert.equal(versions[0].tag_name, expectedTag, 'The newest release is missing Windows assets');
  }
  const home = pages.get('/');
  assert.equal(home.querySelector('.release span')?.textContent.trim(), tag, 'Stale homepage badge');
  assert.ok(home.body.textContent.includes('Both downloads are for ' + tag + ','), 'Stale homepage download text');
  const download = pages.get('/download/');
  assert.equal(download.querySelector('main .lead')?.textContent.split(' · ')[0], tag, 'Stale download heading');
  const links = Array.from(download.querySelectorAll('a[href$=".exe"]'), (a) => a.getAttribute('href'));
  assert.deepEqual(links, windowsDownloads(current), 'Incorrect Windows download links');
  const origin = 'https://github.com/CarlHakim/open-deskmate/releases/tag/';
  assert.ok(download.querySelector('a[href="' + origin + tag + '"]'), 'Incorrect GitHub release link');
  const history = Array.from(pages.get('/changelog/').querySelectorAll('details.version'));
  assert.deepEqual(history.map((row) => row.id), versions.map((v) => v.tag_name), 'Stale changelog or release order');
  for (const row of history) {
    assert.ok(row.querySelector('summary')?.textContent.includes(row.id), 'Missing version label ' + row.id);
    assert.ok(row.querySelector('a[href="' + origin + row.id + '"]'), 'Missing changelog link ' + row.id);
  }
}
