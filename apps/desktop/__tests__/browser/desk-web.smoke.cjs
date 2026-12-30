// Run from the repository root, after building the web bundle:
// Get-Content -Raw apps/desktop/__tests__/browser/desk-web.smoke.cjs | pnpm test:scratch
// Set ODM_BROWSER_RICH=1 for all 20 rich answer examples in Chat and Build.
// Set ODM_BROWSER_DRAFTS=1 in the regular suite to also check shortcuts and Help.
// Set ODM_BROWSER_MOBILE=1 and ODM_BROWSER_ONLY=Chrome for rotation, reconnect and live worker checks.
// Set ODM_BROWSER_ONLY=Chrome to restrict either suite to installed Chrome.
// Uses only a synthetic loopback server and disposable, unauthenticated profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');

// One conversation mixes ordinary prose, native Markdown, code fences and the
// structured widgets in docs/rich-answers.md. No network or AI provider needed.
async function richTask(page, task, project, mode) {
  const [before, after] = await page.evaluate(() => ['#5b87db', '#0d9468'].map(color => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  }));
  const fence = (language, data) => ['\x60\x60\x60' + language, data, '\x60\x60\x60'].join('\n');
  const widget = (type, title, data) => fence('deskmate', JSON.stringify({ type, title, ...data }));
  const answers = [
    'Here is the first version of the support report.\n\n' + fence('html artifact=cover', '<h1>Monday report</h1>'),
    [
      'The updated report covers three days. **Tuesday had the highest volume.**',
      widget('chart', 'Resolved tickets', { chartType: 'bar', labels: ['Mon', 'Tue', 'Wed'], values: [12, 19, 15] }),
      '| Team | Tickets |\n| --- | ---: |\n| East | 34 |\n| West | 12 |',
      widget('metrics', 'Service level', { items: [{ label: 'On time', value: '88 percent', trend: [60, 75, 88], progress: 88 }] }),
      'For calculation details, see the [service guide](https://support.example.invalid/guide).',
    ].join('\n\n'),
    [
      'Here is a revised cover and a small tool to try staffing levels.',
      fence('html artifact=cover', '<h1>Midweek report</h1><a href="/unused">Open guide</a>' +
        '<script>parent.document.body.dataset.previewRan = "yes"</script><button onclick="parent.postMessage(1)">Read</button>'),
      fence('jsx artifact=counter', 'export default function App() {const [n,setN]=React.useState(10);' +
        'return <div><output>{n*2}</output><button onClick={()=>setN(prev=>prev+1)}>Add agent</button></div>}'),
      fence('jsx artifact=restricted', '<div>{window.accomplish}</div>'),
      fence('mermaid artifact=journey', 'flowchart LR\nA[Receive] --> B[Resolve]'),
      fence('javascript artifact=total', 'const count = 12 + 19 + 15;\nconsole.log(count);'),
    ].join('\n\n'),
    [
      'The updated banner is green. Compare it with the original blue version.',
      fence('svg artifact=banner', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="green"/></svg>'),
      widget('gallery', 'Team banners', { images: [{ url: before, label: 'Old banner' }, { url: after, label: 'New banner' }] }),
      widget('file', 'Daily notes', { path: 'report.txt' }),
    ].join('\n\n'),
    [
      '## Current demand',
      'The weekday average is $46/3$. Adjust the number of agents to estimate the team capacity.',
      widget('calculator', 'Capacity', { variables: [{ name: 'a', min: 0, max: 10, value: 2 }], formula: 'a*8' }),
      '## Next steps',
      'The next review covers both support offices and includes a short survey.',
      widget('timeline', 'Review plan', { items: [{ label: 'Check totals', start: '2026-03-26', end: '2026-03-27', detail: 'Confirm the weekly total.' }] }),
      widget('map', 'Our locations', { markers: [{ label: 'London', lat: 51.5, lng: -0.1 }, { label: 'Leeds', lat: 53.8, lng: -1.55 }] }),
      widget('form', 'Review feedback', { fields: [{ type: 'text', label: 'Next topic' }] }),
    ].join('\n\n'),
  ];
  return {
    ...task, buildMode: mode === 'Build', projectId: mode === 'Build' ? project.id : undefined,
    result: { status: 'success', buildDeliverableChecks: [
      { path: 'report.txt', passed: true, detail: 'The report contains 46 tickets.' },
      { path: 'follow-up.txt', passed: false, detail: 'The follow-up file is missing.' },
    ] },
    messages: [task.messages[0], ...answers.map((content, i) => ({ ...task.messages[1], id: 'step-' + i, content }))],
  };
}

async function verifyRich(page, mode, operations, inspect, unzipSync) {
  const block = title => page.locator('.ra-frame[aria-label="' + title + '"]').last();
  const button = (from, name) => from.getByRole('button', { name, exact: true });
  const click = (from, name) => button(from, name).click();
  const body = page.locator('.od-thread');
  const prompt = page.getByLabel(mode + ' prompt');
  const failures = [];
  let tested = 0;
  async function check(name, run) {
    tested++;
    try { await run(); }
    catch (error) {
      failures.push(name);
      console.error('FAIL', mode, name, error.message.slice(0, 650));
      await page.keyboard.press('Escape');
    }
  }
  async function download(from, label, extension = label.toLowerCase()) {
    const [file] = await Promise.all([page.waitForEvent('download'), click(from, label)]);
    assert.ok(file.suggestedFilename().toLowerCase().endsWith('.' + extension), file.suggestedFilename());
    assert.equal(await file.failure(), null);
    const bytes = fs.readFileSync(await file.path());
    if (extension === 'png') {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0);
    }
    if (extension === 'svg') assert.match(bytes.toString(), /<svg/);
    return bytes;
  }
  const cover = block('cover');
  const gallery = block('Team banners');
  const chart = block('Resolved tickets');
  const frame = cover.locator('iframe[title="Offline HTML preview"]');
  await prompt.waitFor();
  await body.getByText('Tuesday had the highest volume.', { exact: true }).waitFor();
  await body.locator('.ra-frame').first().waitFor();
  page.setDefaultTimeout(4500);

  await check('1 Charts', async () => {
    await chart.getByLabel('Chart type').selectOption('line');
    await chart.locator('.ra-pane svg path').first().waitFor({ state: 'attached' });
    await click(chart, 'Expand answer');
    // Plot updates its SVG on the next ResizeObserver delivery. The click can
    // finish while the SVG still has its inline height on a busy Windows host.
    await page.waitForFunction(() => {
      const svg = document.querySelector('.ra-frame[data-expanded="true"][aria-label="Resolved tickets"] .ra-pane svg');
      return svg && svg.getBoundingClientRect().height > window.innerHeight / 2;
    }, undefined, {timeout: 4500});
    const height = await chart.locator('.ra-pane svg').first().evaluate(svg => svg.getBoundingClientRect().height);
    assert.ok(height > page.viewportSize().height / 2, 'Expanded chart height ' + height);
    await page.keyboard.press('Escape');
    await download(chart, 'PNG');
    await download(chart, 'SVG');
    assert.match((await download(chart, 'CSV')).toString(), /Tue.*19/);
    await click(chart, 'Table');
    await chart.locator('td').filter({ hasText: '19' }).waitFor();
    await chart.locator('button').filter({ hasText: /^Chart$/ }).first().click();
  });
  await check('2 Isolated HTML', async () => {
    await frame.contentFrame().getByText('Midweek report').waitFor();
    assert.equal(await frame.getAttribute('sandbox'), '');
    const markup = await frame.getAttribute('srcdoc');
    assert.match(markup, /default-src 'none'/);
    assert.doesNotMatch(markup, /<script|onclick|href=|previewRan/i);
    assert.equal(await page.locator('body').getAttribute('data-preview-ran'), null);
    await click(cover, 'Code');
    await button(cover, 'Find in code').waitFor();
    await click(cover, 'Preview');
    await frame.waitFor();
  });
  await check('3 Local and restricted JSX', async () => {
    const counter = block('counter');
    await counter.getByText('20', { exact: true }).waitFor();
    await click(counter, 'Add agent');
    await counter.getByText('22', { exact: true }).waitFor();
    await click(counter, 'Reset');
    await counter.getByText('20', { exact: true }).waitFor();
    await block('restricted').getByText(/Scripts and external libraries cannot run here/).waitFor();
  });
  await check('4 Diagrams', async () => {
    const diagram = block('journey');
    await click(diagram, 'Zoom in');
    await diagram.getByText('125%').waitFor();
    await diagram.getByText('Ask about a diagram label').click();
    await button(diagram, 'Resolve').waitFor();
  });
  await check('5 Tables and XLSX', async () => {
    const table = body.locator('.ra-pane').filter({ has: page.getByLabel('Sort by Tickets') });
    await click(table, 'Sort by Tickets');
    assert.match(await table.locator('tbody tr').first().innerText(), /West/);
    await click(table, 'Table tools');
    await table.getByLabel('Search rows').fill('East');
    assert.equal(await table.locator('tbody tr').count(), 1);
    const csv = (await download(table, 'CSV')).toString();
    assert.match(csv, /East.*34/);
    assert.doesNotMatch(csv, /West/);
    const workbook = unzipSync(await download(table, 'Excel', 'xlsx'));
    const sheet = Buffer.from(workbook['xl/worksheets/sheet1.xml']).toString();
    assert.match(sheet, /Team.*Tickets.*East.*34/s);
    assert.doesNotMatch(sheet, /West/);
  });
  await check('6 Code', async () => {
    const code = block('total');
    await click(code, 'Wrap lines');
    await click(code, 'Find in code');
    await code.getByLabel('Search code').fill('count');
    await code.locator('[data-match]').first().waitFor();
  });
  await check('7 SVG', async () => {
    const svg = block('banner');
    await click(svg, 'Zoom in');
    await svg.getByText('125%').waitFor();
    await click(svg, 'Fit image');
    await svg.getByText('100%').waitFor();
    await download(svg, 'SVG');
    await download(svg, 'PNG');
  });
  await check('8 Images', async () => {
    await gallery.getByAltText('Old banner').waitFor();
    await click(gallery, 'Next file');
    const photo = gallery.getByAltText('New banner');
    await photo.waitFor();
    await photo.evaluate(img => img.decode());
    assert.equal(await photo.evaluate(img => img.naturalWidth), 120);
    await click(gallery, 'Mark area');
  });
  await check('9 Comparisons', async () => {
    await click(gallery, 'Compare');
    await click(gallery, 'Side by side');
    await gallery.getByAltText('Before').waitFor();
    await gallery.getByAltText('After').waitFor();
    await click(gallery, 'Changes');
    await gallery.getByText(/Black pixels match/).waitFor();
  });
  await check('10 Metrics', async () => {
    const metrics = block('Service level');
    await metrics.getByText('88 percent').waitFor();
    await metrics.getByLabel('Trend 60, 75, 88').waitFor();
    await metrics.getByLabel('88%').waitFor();
  });
  await check('11 Long answers', async () => {
    await click(body, 'Collapse all');
    await body.locator('.ra-section[open]').first().waitFor({ state: 'detached' });
    await click(body, 'Expand all');
    assert.equal(await body.locator('.ra-section[open]').count(), 2);
    await body.getByLabel('Jump to answer section').selectOption('1');
  });
  await check('12 Equations and calculators', async () => {
    await body.locator('.katex').first().waitFor();
    const calculator = block('Capacity');
    await calculator.getByLabel('a number').fill('5');
    await calculator.getByText('40', { exact: true }).waitFor();
  });
  await check('13 Timeline', async () => {
    const timeline = block('Review plan');
    await click(timeline, 'Gantt');
    await timeline.getByText('Check totals', { exact: true }).click();
    await timeline.getByText('Confirm the weekly total.').waitFor();
  });
  await check('14 Sources', async () => {
    await body.getByText(/Source details/).click();
    const refs = await download(body, 'Export references', 'txt');
    assert.match(refs.toString(), /support\.example\.invalid\/guide/);
  });
  await check('15 Offline map', async () => {
    const map = block('Our locations');
    await map.locator('.ra-pane svg path').first().waitFor({ state: 'attached' });
    await map.getByLabel('Focus location').selectOption({ label: 'London' });
    await click(map, 'Connect stops');
    assert.equal(await button(map, 'Connect stops').getAttribute('aria-pressed'), 'true');
  });
  await check('16 Forms', async () => {
    const form = block('Review feedback');
    await form.getByLabel('Next topic').fill('Weekend support');
    await click(form, 'Add answers to draft');
    assert.match(await prompt.inputValue(), /Weekend support/);
    await prompt.fill('');
  });
  await check('17 File previews', async () => {
    const doc = block('Daily notes');
    await doc.getByLabel('Choose local copy').setInputFiles({
      name: 'local.txt', mimeType: 'text/plain', buffer: Buffer.from('Preview on this device only.'),
    });
    await doc.getByText('Preview on this device only.').waitFor();
    assert.ok(!operations.some(([op]) => op === 'upload'));
  });
  await check('18 Versions', async () => {
    const version = cover.getByLabel('Artifact version');
    assert.equal(await version.inputValue(), '1');
    await version.selectOption('0');
    await frame.contentFrame().getByText('Monday report').waitFor();
    await version.selectOption('1');
    await frame.contentFrame().getByText('Midweek report').waitFor();
    await click(cover, 'Artifact actions');
    await click(cover, 'Edit');
    await cover.getByLabel('Edit source').fill('<h1>Friday report</h1>');
    await click(cover, 'Save version');
    await frame.contentFrame().getByText('Friday report').waitFor();
    assert.equal(await version.inputValue(), '2');
    await click(cover, 'Artifact actions');
    await click(cover, 'Compare v2');
    await click(cover, 'Split diff');
    await cover.getByText('After', { exact: true }).waitFor();
    await click(cover, 'Back');
    await version.selectOption('0');
    await click(cover, 'Artifact actions');
    await click(cover, 'Restore v1');
    await frame.contentFrame().getByText('Monday report').waitFor();
    assert.equal(await version.inputValue(), '3');
  });
  await check('19 Selected text', async () => {
    const excerpt = body.getByText('Tuesday had the highest volume.', { exact: true });
    await excerpt.scrollIntoViewIfNeeded();
    await excerpt.evaluate(async element => {
      // The toolbar deliberately dismisses on scroll. Let the browser finish
      // moving the viewport before selecting, as a reader would.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const selection = getSelection();
      selection.selectAllChildren(element);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await click(page.getByRole('toolbar', { name: 'Selected answer text' }), 'Simplify');
    assert.match(await prompt.inputValue(), /Simplify.*\n\nTuesday had the highest volume\./);
    assert.doesNotMatch(await prompt.inputValue(), /updated report/);
  });
  await check('20 Verification reports', async () => {
    const report = mode === 'Chat' ? /Verification report.*1\/2 passed/ : /Build report.*1\/2 passed/;
    await body.getByText(report).click();
    await body.locator('summary').filter({ hasText: 'follow-up.txt' }).click();
    await body.getByText('The follow-up file is missing.').waitFor();
  });
  assert.equal(operations.filter(([op]) => op.startsWith('task.') && op !== 'task.pending').length, 0,
    'Viewing and adjusting answers must not start model work');
  console.log(mode, tested - failures.length + '/' + tested, 'rich answer examples');
  assert.equal(tested, 20);
  assert.deepEqual(failures, []);
  await inspect(mode + ' rich answers');
}

async function verifyAppearance(page, inspect) {
  const brand = page.locator('.od-web-brand:visible');
  await brand.locator('img').evaluate(img => img.decode());
  const accent = brand.locator('span > span').last();
  assert.notEqual(await accent.evaluate(el => getComputedStyle(el).color), await brand.evaluate(el => getComputedStyle(el).color));
  const avatar = page.locator('.od-picker .od-avatar img:visible');
  await avatar.evaluate(img => img.decode());
  const box = await avatar.boundingBox();
  const selector = page.getByRole('combobox', { name: 'Select agent' });
  const name = await selector.getByText('Ada Watson').boundingBox();
  assert.ok(box.width >= 20 && box.x + box.width <= name.x && name.width > 25);
  await selector.click();
  const list = page.getByRole('listbox', { name: 'Agents' });
  const bounds = await list.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width);
  assert.equal(await list.getByRole('option').count(), 3);
  await list.getByRole('option', {name:'Ada Watson'}).locator('.od-avatar img').evaluate(img=>img.decode());
  await list.getByRole('option', {name:'Robin'}).locator('.od-avatar svg').waitFor();
  await list.getByRole('option', {name:'Casey'}).locator('.od-avatar img').evaluate(img=>img.decode());
  await inspect('Agent avatars');
  await page.keyboard.press('Escape');
  await list.waitFor({state:'hidden'});
  const chat = page.locator('.od-chat');
  const background = () => chat.evaluate(el => getComputedStyle(el).backgroundImage);
  assert.match(await background(), /knowledge-library/);
  await chat.evaluate(async el => {
    const image = new Image();
    image.src = getComputedStyle(el).getPropertyValue('--od-chat-image').match(/url\("([^"]+)"\)/)[1];
    await image.decode();
  });
  await inspect('Chat appearance');
  await page.locator('.od-header-prefs:visible, .od-bottom:visible button:has-text("More")').first().click();
  const dialog = page.locator('.od-dialog[open]');
  const toggle = dialog.getByRole('checkbox', { name: /Show chat background/ });
  assert.ok(await toggle.isChecked());
  await toggle.uncheck();
  assert.equal(await background(), 'none');
  await toggle.check();
  assert.match(await background(), /knowledge-library/);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
}

async function verifyChatProjects(page, inspect, prompt) {
  const history = page.locator('.od-history:visible');
  await history.getByText(prompt).waitFor();
  assert.equal(await history.getByText('Earlier dashboard build').count(), 0);
  const projects = history.getByRole('region', {name:'Chat projects'});
  const recent = history.locator('.od-recent').filter({ hasText: prompt });
  assert.ok(await recent.locator('time[datetime][title]').isVisible());
  assert.ok(await recent.locator('.od-chat-kind svg').isVisible());
  const telegram = history.locator('.od-recent').filter({ hasText: 'Telegram' });
  assert.ok(await telegram.locator('.od-chat-kind .lucide-send').isVisible());
  assert.ok(await telegram.getByText('Telegram', {exact:true}).isVisible());
  assert.ok(await telegram.evaluate(row => {
    const time = row.querySelector('time').getBoundingClientRect();
    const title = row.querySelector('.od-plain span:last-child').getBoundingClientRect();
    const menu = row.querySelector('.od-quiet').getBoundingClientRect();
    return title.right <= time.left && time.right <= menu.left && menu.right <= row.getBoundingClientRect().right + 1;
  }), 'A long conversation title must leave space for the time and menu');
  const createProject = projects.getByRole('button',{name:'Create a project'});
  assert.ok(await createProject.evaluate(button => {
    const list = button.closest('.od-project-list').getBoundingClientRect();
    const box = button.getBoundingClientRect();
    return list.top <= box.top && list.bottom >= box.bottom - 1;
  }), 'A long conversation list must leave room for the entire project button');
  await createProject.click();
  const editor = page.getByRole('dialog',{name:'New chat project'});
  await editor.getByLabel('Project name').fill('Review notes');
  await inspect('New chat project');
  await editor.getByRole('button',{name:'Create project'}).click();
  await projects.getByRole('button',{name:/Review notes 0/}).waitFor();
  const manage = history.getByLabel('Manage ' + prompt);
  await manage.click();
  const options = page.getByRole('dialog',{name:'Conversation options'});
  await inspect('Chat menu');
  const openWindow = options.getByRole('link',{name:'Open in window'});
  assert.ok((await openWindow.getAttribute('href')).includes('#chat?'));
  if (page.viewportSize().width === 1366) {
    const newTab = page.context().waitForEvent('page', {timeout: 10000});
    await openWindow.click();
    const tab = await newTab;
    try {
      await tab.getByText('46 tickets', {exact:true}).waitFor({timeout:15000});
      assert.equal(await tab.evaluate(()=>window.opener === null), true);
    } finally { await tab.close(); }
    await manage.click();
  }
  await options.getByRole('button',{name:'Move to project'}).click();
  const move = page.getByRole('dialog',{name:'Move to project'});
  await move.getByRole('button',{name:'Review notes'}).click();
  await projects.getByRole('button',{name:/Review notes 1/}).click();
  await manage.click();
  await options.getByRole('button',{name:'Move to project'}).click();
  await move.getByRole('button',{name:'Move out of project'}).click();
  await projects.getByRole('button',{name:/Review notes 0/}).click();
  await history.getByText(prompt).waitFor();
}

async function verifyDrafts(page, operations, inspect) {
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const modal = page.locator('.od-dialog[open]');
  const input = page.getByLabel('Chat prompt');
  await input.fill('For my team.');
  await button(page, 'All actions').click();
  await modal.getByRole('button', { name: /^Research options/ }).click();
  await modal.getByLabel('Topic').fill('Rail fares');
  await modal.getByLabel('Requirements').fill('Two adults');
  await inspect('Starter');
  await button(modal, 'Add to prompt').click();
  assert.match(await input.inputValue(), /For my team.\n\nResearch Rail fares for Two adults/);
  await input.fill('/prompt weekly');
  await input.press('Enter');
  await modal.getByLabel('Subject').fill('Rail service');
  await button(modal, 'Add to prompt').click();
  assert.equal(await input.inputValue(), 'Prepare Rail service.');
  await button(page, 'Prompts and recipes').click();
  await button(modal, 'Recipes').click();
  await modal.getByLabel('Recipe category').selectOption({ label: 'Research' });
  await modal.getByRole('button', { name: /^Research and answer/ }).click();
  await modal.getByLabel('question').fill('Where are the stations?');
  await button(modal, 'Add to prompt').click();
  assert.match(await input.inputValue(), /Prepare Rail service\.[\s\S]*Where are the stations\?/);
  await input.fill('/');
  await input.press('ArrowDown');
  await inspect('Slash commands');
  await input.press('Escape');
  assert.equal(await input.inputValue(), '/');
  await input.fill('');
  const settings = page.locator('.od-header-prefs:visible, .od-bottom:visible button:has-text("More")');
  await settings.first().click();
  await modal.getByText('Help library', { exact: true }).click();
  await modal.getByLabel('Search help topics').fill('prompt controls');
  await modal.getByRole('button', { name: /^Prompt Controls/ }).click();
  await modal.locator('article').getByRole('heading', { name: 'Prompt Controls' }).waitFor();
  await modal.locator('article').getByText('Shared Controls').waitFor();
  await inspect('Help article');
  await button(modal, 'Back to help topics').click();
  assert.equal(await modal.getByLabel('Search help topics').inputValue(), 'prompt controls');
  await button(modal, 'Close dialog').click();
  assert.equal(operations.filter(([op]) => op === 'task.start' || op === 'task.continue' || op === 'savePrompt').length, 0);
}


async function verifyMobile(page, context, width, height, operations, inspect, prompt, origin) {
  const startedCount = () => operations.filter(([op]) => ['task.start','task.continue'].includes(op)).length;
  const promptInput = page.getByLabel('Chat prompt', {exact:true});
  const draft = 'Keep this draft when rotating ' + width;
  await promptInput.fill(draft);
  await page.setViewportSize({width:height, height:width});
  await inspect('Landscape during drafting');
  assert.equal(await promptInput.inputValue(),draft);
  await page.setViewportSize({width,height});
  await page.getByLabel('Add attachments and prompts').click();
  page.once('filechooser', choice => choice.setFiles([]));
  await page.getByRole('button',{name:'Photo',exact:true}).click();
  await page.getByText('No camera access?',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Upload files'}).waitFor();
  await page.getByLabel('Add attachments and prompts').click();
  await page.keyboard.press('Control+k');
  await page.locator('.od-dialog').getByLabel('Filter conversations').selectOption({label:'Completed'});
  await page.locator('.od-dialog').getByText(prompt).waitFor();
  await page.getByLabel('Close dialog').click();
  await context.setOffline(true);
  await page.getByText(/Connection lost/).waitFor();
  await promptInput.fill(draft+' offline');
  assert.equal(await promptInput.inputValue(),draft+' offline');
  assert.equal(await page.getByRole('button',{name:'Send',exact:true}).isEnabled(),false);
  await context.setOffline(false);
  await page.getByText(/Connection lost/).waitFor({state:'hidden'});
  await page.evaluate(() => dispatchEvent(new Event('odm-open-inbox')));
  await page.locator('.od-dialog[aria-label="Inbox"]').waitFor();
  await page.getByLabel('Close dialog').click();
  assert.equal(await promptInput.inputValue(),draft+' offline');
  assert.equal(startedCount(),0);
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  await context.setOffline(true);
  const offlinePage = await context.newPage();
  await offlinePage.goto(origin + '/web/', { waitUntil: 'domcontentloaded' });
  await offlinePage.getByText('Cannot reach your PC').waitFor();
  assert.ok(!(await offlinePage.locator('body').innerText()).includes(draft));
  await offlinePage.close();
  await context.setOffline(false);
}

// Use the shipped studio, including controls rendered into toolbar slots. A
// visible bounding box alone can still be occluded by an adjacent panel.
async function checkPreviewLayout(page, operation) {
  const { width, height } = page.viewportSize();
  const wide = width === 1901 && height === 913;
  const controls = [
    '.od-pv-devices [aria-label="Desktop preview"]', '.od-pv-devices [aria-label="Tablet preview"]',
    '.od-pv-devices [aria-label="Phone preview"]', '.od-pv-toolbar [aria-label="Preview zoom"]',
    '.od-pv-toolbar [aria-label="Reload"]', '.od-pv-toolbar [aria-label="Screenshot"]',
    '.od-pv-toolbar .od-pv-options', '.od-pv-actions [aria-label="Annotate"]',
    '.od-pv-actions [aria-label="Attach screenshot to chat"]',
    '.od-pv-toolbar [aria-label="Close view"]', '[aria-label="Text for project"]',
    '[aria-label="Scroll up"]', '[aria-label="Scroll down"]', '[title="More keys"]',
  ];
  const problems = await page.evaluate(async ({ wide, controls }) => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const errors = [];
    const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
    const box = el => el.getBoundingClientRect();
    const label = el => el.getAttribute('aria-label') || el.title || el.innerText;
    for (const selector of controls) {
      if (visible(selector).length !== 1) errors.push('Expected one visible ' + selector);
    }
    // Measure before any Playwright click can scroll a clipped control into view.
    const targets = '.od-pv-toolbar button, .od-pv-toolbar select, .od-pv-input > button, ' +
      '.od-pv-input > input, .od-pv-input summary';
    for (const item of visible(targets)) {
      const { left, top, right, bottom } = box(item);
      if (![[left + 4, top + 4], [right - 4, bottom - 4]].every(([x, y]) => item.contains(document.elementFromPoint(x, y))))
        errors.push('Clipped ' + label(item));
    }
    const stage = box(document.querySelector('.od-pv-stage'));
    const frame = box(document.querySelector('.od-pv-stage img'));
    if (frame.width <= 0 || frame.height <= 0 || frame.left < stage.left - 1 || frame.right > stage.right + 1 ||
        frame.top < stage.top - 1 || frame.bottom > stage.bottom + 1) errors.push('Fit frame outside preview');
    const split = document.querySelector('.od-landscape-split');
    if (split && (box(split.querySelector('.od-pv-toolbar')).width < split.clientWidth - 4 || stage.height < 100))
      errors.push('Landscape preview should use a single toolbar across both panes');
    if (!wide) return errors;
    if (stage.height < 700 || frame.height < 700)
      errors.push('Short preview: stage ' + stage.height + ', frame ' + frame.height);
    const captions = document.querySelectorAll('.od-pv-caption');
    if (captions.length !== 1 || !captions[0].closest('.od-build-status') ||
        !captions[0].getClientRects().length || !/1280\s*\u00d7\s*800/.test(captions[0].textContent))
      errors.push('Expected one live resolution caption in the project status bar');
    const checkRow = (selector, children) => {
      const row = box(document.querySelector(selector));
      const items = visible(children);
      for (const [i, item] of items.entries()) {
        const r = box(item);
        if (r.left < row.left - 1 || r.right > row.right + 1 || r.top < row.top - 1 || r.bottom > row.bottom + 1 ||
            Math.abs(r.top + r.height / 2 - row.top - row.height / 2) > 4)
          errors.push(label(item) + ' not aligned in ' + selector);
        if (!item.disabled && !item.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))
          errors.push(label(item) + ' unreachable in ' + selector);
        for (const other of items.slice(0, i)) {
          const b = box(other);
          if (Math.min(b.right, r.right) - Math.max(b.left, r.left) > 1)
            errors.push(label(item) + ' overlaps ' + label(other));
        }
      }
    };
    checkRow('.od-studio-top', '.od-studio-top button, .od-pv-toolbar button, .od-pv-toolbar select, .od-pv-actions button');
    checkRow('.od-dock-row', '.od-dock-row .od-tab, [aria-label="Text for project"], .od-pv-input > button, [title="More keys"]');
    if (stage.top < box(document.querySelector('.od-studio-top')).bottom - 1 ||
        stage.bottom > box(document.querySelector('.od-dock-row')).top + 1)
      errors.push('Preview overlaps the top or bottom controls');
    return errors;
  }, { wide, controls });
  assert.deepEqual(problems, [], width + 'x' + height + ': ' + problems.join(', '));

  // Verify reachability without activating a screenshot or reload.
  const reachable = async locator => {
    await locator.click({ trial: true });
    // Trial clicks check the centre. Probe near the edges too, in case the
    // keyboard menu or an overflow container clips part of the target.
    const unclipped = await locator.evaluate(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return [[left + 6, top + 6], [right - 6, bottom - 6]]
        .every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    });
    assert.ok(unclipped, width + 'x' + height + ' clipped ' + locator);
  };
  if (!wide) for (const selector of controls) await reachable(page.locator(selector + ':visible'));
  const action = name => page.locator('.od-pv-actions').getByRole('button', { name, exact: true });
  for (const name of ['Pause', 'Full page', 'Keep before']) await reachable(action(name));
  const more = page.locator('[title="More keys"]:visible');
  const stage = page.locator('.od-pv-stage');
  const original = await stage.boundingBox();
  await more.click();
  const key = name => page.getByRole('button', { name, exact: true });
  for (const name of ['Shift+Tab', 'Enter', 'End']) await reachable(key(name));
  assert.deepEqual(await stage.boundingBox(), original, 'Opening More keys moved the preview');
  const [request] = await Promise.all([operation('tools.previewInput'), key('End').click()]);
  const { input } = request.postDataJSON();
  assert.equal(input.kind, 'key');
  assert.equal(input.value, 'End');
  if (await key('End').isVisible()) await more.click();
  await key('End').waitFor({ state: 'hidden' });
  if (wide) {
    const field = page.getByLabel('Text for project', { exact: true });
    await field.fill('Unsaved text');
    await action('Pause').click();
    await field.waitFor({ state: 'hidden' });
    await action('Resume').click();
    await key('Expand preview').click();
    await reachable(page.locator('.od-live-preview .od-pv-input input'));
    await page.locator('.od-live-preview .od-pv-caption').waitFor();
    // Send Escape before the browser delivers the asynchronous details toggle.
    // It must dismiss only the menu, leaving the expanded preview intact.
    const dismissed = await more.evaluate(summary => {
      summary.click();
      const menu = summary.closest('details');
      if (!menu.open) return false;
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      summary.dispatchEvent(escape);
      return escape.defaultPrevented && !menu.open;
    });
    assert.ok(dismissed, 'Immediate Escape should close only More keys');
    await key('Restore preview').waitFor();
    await more.click();
    await key('End').waitFor();
    await page.keyboard.press('Escape');
    await key('End').waitFor({ state: 'hidden' });
    await key('Restore preview').click();
    await reachable(page.locator('.od-dock-row .od-pv-input input'));
    await page.locator('.od-build-status .od-pv-caption').waitFor();
    assert.equal(await field.inputValue(), 'Unsaved text');
    await field.fill('');
    await action('Keep before').click();
    await action('Compare slider').click();
    await page.getByLabel('Before and after divider').waitFor();
    await action('Clear comparison').click();
    await field.waitFor();
  }
}

async function verifyPreview(page, preview, inspect) {
  const panel = page.locator('.od-live-preview:visible');
  const toolbar = page.locator('.od-pv-toolbar:visible');
  const options = toolbar.getByRole('button', { name: 'Preview options', exact: true });
  const image = panel.locator('.od-pv-stage img');
  const layouts = { desktop: [1280, 800], tablet: [820, 1024], phone: [390, 844] };
  // Use real, decodable frames with distinct aspect ratios, without a project server.
  preview.frames = await page.evaluate(sizes => Object.fromEntries(Object.entries(sizes).map(([size, [w, h]]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return [size, canvas.toDataURL('image/jpeg')];
  })), layouts);
  const waitForFrame = size => page.waitForFunction(([w, h]) => {
    const img = document.querySelector('.od-pv-stage img');
    return img?.complete && img.naturalWidth === w && img.naturalHeight === h;
  }, layouts[size]);
  const operation = op => page.waitForRequest(req =>
    req.url().endsWith('/web/request') && req.method() === 'POST' && req.postDataJSON().op === op);
  const geometry = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const bar = box('.od-pv-toolbar');
    return [bar.top, bar.height, box('.od-pv-devices').top, box('.od-pv-actions').height,
      box('.od-pv-stage').top].map(Math.round);
  });
  await panel.getByRole('button', { name: 'Open live preview', exact: true }).click();
  await waitForFrame('desktop');
  assert.equal((await options.innerText()).trim(), 'Options');
  await options.click();
  await panel.getByLabel('Screen size', { exact: true }).waitFor();
  await options.click();
  await panel.locator('.od-pv-settings').waitFor({ state: 'hidden' });
  await checkPreviewLayout(page, operation);
  const initial = await geometry();
  for (const device of ['Tablet', 'Phone', 'Desktop']) {
    const size = device.toLowerCase();
    const button = toolbar.getByRole('button', { name: device + ' preview', exact: true });
    // Hold the response until we have inspected the in-flight UI. A fixed
    // timeout can miss a temporary layout shift on a busy CI runner.
    let release;
    preview.resume = new Promise(resolve => { release = resolve; });
    try {
      const [request] = await Promise.all([operation('tools.previewResize'), button.click()]);
      assert.equal(request.postDataJSON().input.size, size);
      assert.deepEqual(await geometry(), initial, 'Preview controls moved while resizing to ' + device);
      assert.ok(await image.isVisible(), 'Current frame disappeared during resize');
    } finally {
      release();
      preview.resume = undefined;
    }
    await waitForFrame(size);
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await geometry(), initial, 'Preview controls moved after resizing to ' + device);
  }
  if (page.viewportSize().width === 1366) {
    await image.hover();
    const [request] = await Promise.all([operation('tools.previewInput'), page.mouse.wheel(0, 200)]);
    const { input } = request.postDataJSON();
    assert.equal(input.id, 'sample');
    assert.equal(input.kind, 'scroll');
    assert.ok(input.delta > 0 && input.x >= 0 && input.x <= 1 && input.y >= 0 && input.y <= 1);
  }
  await inspect('Live preview resize');
}

async function run() {
  const checkout = process.env.ODM_TEST_CWD;
  assert.ok(checkout && process.env.ODM_TEST_DIR, 'Run via pnpm test:scratch');
  const app = path.join(checkout, 'apps', 'desktop');
  const rich = process.env.ODM_BROWSER_RICH === '1';
  const mobile = !rich && process.env.ODM_BROWSER_MOBILE === '1';
  const drafts = !rich && process.env.ODM_BROWSER_DRAFTS === '1';
  const unzipSync = rich ? createRequire(path.join(app, 'package.json'))('fflate').unzipSync : undefined;
  // Optionally point at an already installed driver that matches an older
  // browser revision. The test never downloads or installs a browser.
  const { chromium, webkit, firefox } = createRequire(path.join(app, 'package.json'))(process.env.ODM_TEST_PLAYWRIGHT || '@playwright/test');
  const root = path.join(process.env.ODM_TEST_DIR, 'web');
  fs.cpSync(path.join(app, 'dist', 'web'), root, { recursive: true });
  const granted = ['history', 'chat', 'build', 'edit', 'files', 'inspect', 'preview', 'upload', 'increase', 'approve'];
  if (!rich && !mobile) granted.push('input');
  const session = { deviceId: 'fixture', name: 'Test tablet', profile: 'Build', grants: granted };
  const agentId = 'ada';
  const project = { id: 'alpha', name: 'Support overview', agentId };
  const catalog = {
    agents: [{
      id: agentId, name: 'Ada Watson', model: 'example-model-long-provider-name',
      avatar: 'character:v1:circuit-sorcerer', chatBackgroundId: 'knowledge-library',
    }, { id: 'rob', name:'Robin', avatar:'Robot' }, { id: 'casey', name:'Casey', avatarImageId:'portrait' }],
    models: [], projects: [project], boards: [], schedules: [], prompts: [], connectors: [], diskFree: 30e9,
    uptime: 500, usage: { totalTokens: 23420, cost: 0.41 },
  };
  const chart = { type: 'chart', title: 'Resolved tickets', chartType: 'bar', labels: ['Mon', 'Tue', 'Wed'], values: [12, 19, 15] };
  if (drafts) catalog.prompts.push({ id: 'personal', title: 'Weekly recap', text: 'Prepare {{Subject}}.' });
  const prompt = 'Compare support tickets';
  const text = 'Tuesday was the busiest day. The team resolved **46 tickets** in three days.\n\n~~~deskmate\n' + JSON.stringify(chart) + '\n~~~';
  const date = '2026-03-26T14:00:00Z';
  const original = { id: 'tickets', prompt, agentId, status: 'completed', createdAt: date, model: 'example-model-long-provider-name',
    messages: [{ id: 'q', type: 'user', content: prompt, timestamp: date }, { id: 'a', type: 'assistant', content: text, timestamp: date }] };
  const saved = { id: 'saved-build', agentId, buildMode: true, projectId: project.id, title: 'Earlier dashboard build',
    createdAt: date, status: 'completed', prompt: '', messages: [] };
  const savedAnswer = 'The earlier dashboard is ready.';
  let task = original;
  const operations = [];
  const preview = {};
  const folders = { folders: [], assignments: {} };
  let started;
  async function response(op, input) {
    operations.push([op, input]);
    switch (op) {
      case 'catalog': return catalog;
      case 'scope.list': return [];
      case 'history': return [
        { id: task.id, title: task.prompt, agentId, createdAt: date, status: task.status,
          buildMode: task.buildMode, projectId: task.projectId, prompt: '', messages: [] },
        { id: 'telegram_123', title: 'Send the weekly customer satisfaction and retention report to the project team',
          agentId, createdAt: '2025-01-02T00:00:00Z', status: 'completed', prompt: '', messages: [] },
        ...Array.from({ length: 10 }, (_, i) => ({
          id: 'discord_' + i, title: 'Team update ' + i, agentId, status: 'completed',
          createdAt: '2025-01-01T00:00:00Z', prompt: '', messages: [],
        })),
        saved,
      ];
      case 'agent.avatar': return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
      case 'folders': return folders;
      case 'folder.create': {
        const folder={name:input.name,icon:input.icon,id:'notes',version:'1'};
        folders.folders.push(folder);
        return folder;
      }
      case 'folder.assign':
        folders.assignments[input.taskId]=input.folderId;
        return true;
      case 'read':
        if (input.taskId === saved.id)
          return { task: { ...saved, messages: [{ id: 'old', type: 'assistant', content: savedAnswer, timestamp: date }] }, offset: 0 };
        return { task: started && input.taskId === started.id ? started : task, offset: 0 };
      case 'draft': return { text: '', version: 0 };
      case 'task.pending': return { revision: '1', running: false, requests: [], subagents: [], budget: null };
      case 'newProject': return { ...project, prompt: 'Build the chart using the staged data.', staged: 'project-fixture', stagedFiles: ['source/chart.json'] };
      case 'task.start': {
        started = { ...task, id: 'new-build', status: 'interrupted', buildMode: true, prompt: input.prompt, projectId: project.id,
          result: { status: 'interrupted', buildReview: { id: 'review', status: 'pending', criterion: 'All labels readable' } }, messages: [
          { ...task.messages[0], content: input.prompt },
          { ...task.messages[1], content: 'Chart project ready for review.' },
        ] };
        return { taskId: started.id };
      }
      case 'task.review':
        assert.equal(input.accept, true);
        assert.equal(input.reviewId, 'review');
        started.status = 'completed';
        started.result.buildReview.status = 'accepted';
        return { taskId: started.id };
      case 'tools.tree': return [{ name: 'index.html' }];
      case 'tools.read': return { text: '<h1 class="heading">Support overview</h1>', version: 'v1' };
      case 'tools.presets': return [];
      case 'tools.runtime': return { status: rich || mobile ? 'stopped' : 'running' };
      case 'tools.previewOpen':
        preview.size = input.size;
        return { id: 'sample', stream: true };
      case 'tools.previewResize':
        await preview.resume;
        preview.size = input.size;
        return true;
      case 'tools.frame': return { data: preview.frames[preview.size] };
      case 'tools.previewInput':
      case 'tools.previewClose': return true;
      case 'tools.projectGit': return {repository:true,branch:'test-branch',files:[{path:'index.html',status:'Modified'}]};
      case 'tools.projectSummary': return {packageName:'Fixture'};
      case 'tools.projectChecks': return {checked:1,parsed:0,skipped:0,issues:[],truncated:false};
      case 'activity': return true;
      case 'context': return { usedPct: 0.02, safeRemainingForReply: 16000, model: 'example' };
      case 'saveDraft': return { text: input.text, version: 1 + input.version };
      default: throw Error('Unsupported fixture operation ' + op);
    }
  }
  const server = http.createServer(async (req, res) => {
    const route = new URL(req.url, 'http://localhost').pathname;
    const json = (data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
    if (route === '/web/session') return json(session);
    if (route === '/web/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"revision":1}\n\n');
      return;
    }
    if (route === '/web/request') {
      try {
        let data = '';
        for await (const chunk of req) data += chunk;
        const { op, input } = JSON.parse(data);
        const reply = await response(op, input);
        if (op === 'tools.frame' && req.headers.accept === 'application/x-ndjson') {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
          const line = JSON.stringify({ ...reply, revision: 1 }) + '\n';
          res.write(line.slice(0, 29));
          res.write(line.slice(29));
          const timer = setInterval(() => res.write('{"unchanged":true,"revision":1}\n'), 500);
          res.once('close', () => clearInterval(timer));
          return;
        }
        return json(reply);
      } catch (error) { res.statusCode = 400; return json({ error: error.message }); }
    }
    if (route === '/web/manifest.webmanifest') return json({ name: 'OpenDeskMate test', start_url: '/web/' });
    const asset = route === '/web/' ? 'index.html' : route.slice(5);
    if (route.startsWith('/web/') && /^(?:sw\.js|index\.html|assets\/[\w.-]+)$/.test(asset)) {
      const file = path.join(root, asset);
      if (fs.existsSync(file)) {
        const mime = {
          '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html', '.woff2': 'font/woff2',
          '.jpg': 'image/jpeg', '.png': 'image/png', '.ttf': 'font/ttf', '.webp': 'image/webp',
        };
        res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
        return;
      }
    }
    res.writeHead(204); res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const channels = [
    ['Edge', chromium, { channel: 'msedge' }, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
    ['Chrome', chromium, { channel: 'chrome' }, 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
    ['WebKit', webkit, { executablePath: process.env.ODM_TEST_WEBKIT }, process.env.ODM_TEST_WEBKIT || webkit.executablePath()],
    ['Firefox', firefox, {}, firefox.executablePath()],
  ];
  let count = 0;
  let failed = false;
  try {
    for (const [label, engine, options, executable] of channels) {
      if (process.env.ODM_BROWSER_ONLY && process.env.ODM_BROWSER_ONLY !== label) continue;
      if (!fs.existsSync(executable)) { console.log('SKIP', label, 'not installed'); continue; }
      let browser;
      try {
        browser = await engine.launch({ headless: true, ...options });
        const version = browser.version();
        const viewports = [[1366, 850], [810, 1080], [375, 730]];
        const sizes = rich ? viewports.flatMap(size => ['Chat', 'Build'].map(mode => [...size, mode])) : viewports;
        for (const [width, height, mode] of sizes) {
          const context = await browser.newContext({
            viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 && engine !== firefox,
            colorScheme: width === 810 ? 'light' : 'dark', reducedMotion: 'reduce', serviceWorkers: mobile ? 'allow' : 'block',
          });
          const page = await context.newPage();
          page.setDefaultTimeout(12000);
          const errors = [];
          page.on('pageerror', e => errors.push(e.message));
          page.on('console', message => {
            if (/same key|unique .key. prop|duplicat.*key/i.test(message.text())) errors.push(message.text());
          });
          await page.route('**/*', route => {
            if (route.request().url().startsWith(origin + '/')) return route.continue();
            return route.abort();
          });
          const inspect = async name => {
            const issues = await page.evaluate(() => {
              const failures = [];
              const selectors = ['html', '.od-app', '.od-stage', '.od-workarea', '.od-chat', '.od-stream', '.od-header', '.od-chathead', '.od-compose', '.od-composer', '.od-thread', '.od-response', '.od-bottom', '.od-dialog', '.od-toolviews', '.od-studio', '.od-editor', '.od-scan-rows', '.od-mobile-tool'];
              for (const element of document.querySelectorAll(selectors.join(','))) {
                if (!element.clientWidth) continue;
                if (element.scrollWidth > element.clientWidth + 2) failures.push(String(element.className || element.tagName) + ' overflows by ' + (element.scrollWidth - element.clientWidth));
              }
              for (const element of document.querySelectorAll('.od-composer, .od-header, .od-markdown .ra-frame, .od-bottom')) {
                if (!element.clientWidth) continue;
                const box = element.getBoundingClientRect();
                if (box.left < -2 || box.right > innerWidth + 2 || box.width > innerWidth + 2)
                  failures.push(element.className + ' cropped at viewport edge');
              }
              const empty = document.querySelector('.od-composer textarea:placeholder-shown');
              if (empty && empty.getBoundingClientRect().height > 44) failures.push('The empty composer wrapped onto a second line');
              return failures;
            });
            assert.deepEqual(issues, [], label + ' ' + width + ' ' + name + ': ' + issues.join(' '));
            if (process.env.ODM_BROWSER_REVIEW === label) {
              const jpeg = await page.screenshot({ type: 'jpeg', quality: 64 });
              console.log('IMAGE ' + jpeg.toString('base64'));
            }
          };
          try {
            operations.length = 0;
            folders.folders.length = 0;
            folders.assignments = {};
            started = undefined;
            if (rich) task = await richTask(page, original, project, mode);
            await page.goto(origin + '/web/', { waitUntil: 'domcontentloaded' });
            await page.locator('.od-picker').getByText('Ada Watson').waitFor({ state: 'attached' });
            if (!rich) await verifyAppearance(page, inspect);
            if (drafts) await verifyDrafts(page, operations, inspect);
            if (mode === 'Build') {
              await page.locator('.od-switch button').last().click();
              await page.locator('.od-op-history:visible').click();
              await page.getByRole('dialog').getByText(prompt).click();
            } else {
              if (width <= 1040) await page.getByLabel('Open conversations').click();
              if (!rich && !mobile) await verifyChatProjects(page, inspect, prompt);
              await page.locator('.od-recent:visible').getByText(prompt).click();
            }
            if (rich) {
              await verifyRich(page, mode, operations, inspect, unzipSync);
              assert.deepEqual(errors, []);
              console.log('PASS', label, version, width + 'x' + height, mode, '20 rich answer examples, layout and no model calls');
              count++;
              continue;
            }
            await page.getByText('46 tickets', { exact: true }).waitFor();
            const table = page.getByRole('button', { name: 'Table', exact: true });
            await table.waitFor();
            await page.locator('.ra-chart-actions button:enabled').filter({ hasText: /^PNG$/ }).waitFor();
            await page.locator('.ra-pane svg path').first().waitFor({ state: 'attached' });
            await inspect('Chat');
            if (mobile) {
              await verifyMobile(page, context, width, height, operations, inspect, prompt, origin);
              assert.deepEqual(errors, []);
              console.log('PASS', label, version, width + 'x' + height, 'Rotation, camera cancel, keyboard filter with chart, offline draft, Inbox, service worker offline navigation');
              count++;
              continue;
            }
            if (width === 1366) {
              for (const format of ['PNG', 'SVG', 'CSV']) {
                const [file] = await Promise.all([
                  page.waitForEvent('download'), page.getByRole('button', { name: format, exact: true }).click(),
                ]);
                const data = fs.readFileSync(await file.path());
                if (format === 'PNG') assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
                else assert.ok(data.toString('utf8').includes(format === 'SVG' ? '<svg' : 'Tue'));
              }
            }
            await table.click();
            await page.locator('.od-markdown table').first().waitFor();
            await page.getByLabel('More answer actions').click();
            await page.locator('.od-more').getByText('Build this project').click();
            await page.getByLabel('New folder name').fill(project.name);
            await page.getByRole('button', { name: 'Create and review' }).click();
            const input = page.getByLabel('Build prompt');
            await input.waitFor();
            await page.waitForFunction(() => document.querySelector('[aria-label="Build prompt"]')?.value.includes('staged data'));
            assert.equal(operations.filter(([op]) => op === 'task.start').length, 0);
            if (drafts) {
              await input.fill('/tests');
              await page.getByRole('option', { name: /Run tests/ }).click();
              await page.getByRole('button', { name: 'Add to prompt' }).click();
              assert.match(await input.inputValue(), /^Run the relevant existing tests/);
              assert.equal(operations.filter(([op]) => op === 'task.start').length, 0);
              console.log('PASS', label, width, 'Starter, recipe, saved prompt, slash shortcuts, Help search and navigation');
            }
            await input.fill('Build this chart and use a daily view.');
            await page.getByLabel('Run', { exact: true }).click();
            await page.getByText('Chart project ready for review.').waitFor();
            assert.equal(await page.locator('.od-toast').count(), 0, 'Previous handoff notice is still visible');
            assert.equal(operations.filter(([op]) => op === 'task.start').length, 1);
            const payload = operations.find(([op]) => op === 'task.start')[1];
            assert.equal(payload.projectId, project.id);
            assert.equal(payload.prompt, 'Build this chart and use a daily view.');
            assert.equal(payload.staged, 'project-fixture', 'Editing the Build prompt detached its source');
            assert.equal(payload.buildMode, true);
            assert.equal(await page.getByText('Request changes', { exact: true }).count(), 1);
            await page.getByRole('button', { name: 'Accept work' }).click();
            await page.getByText('Request changes', { exact: true }).waitFor({ state: 'hidden' });
            assert.equal(operations.filter(([op]) => op === 'task.review').length, 1);
            assert.equal(operations.filter(([op]) => op === 'task.start').length, 1);
            await inspect('Build');
            assert.equal(await page.locator('.od-chat').evaluate(el => getComputedStyle(el).backgroundImage), 'none');
            assert.ok(await page.locator('.od-picker .od-avatar img').isVisible());
            await page.getByRole('button', { name: 'Tools', exact: true }).click();
            await page.getByRole('dialog').getByRole('button', { name: 'Files', exact: true }).click();
            await page.locator('.od-tools').getByText('index.html', { exact: false }).first().waitFor();
            await inspect('Files');
            await page.locator('.od-explorer .od-file-label').filter({ hasText: 'index.html' }).first().click();
            const code = page.locator('.od-editor .cm-content');
            await code.waitFor({ timeout: 15000 });
            assert.match(await code.innerText(), /Support overview/);
            await page.getByLabel('Close index.html', {exact:true}).waitFor();
            await inspect('Editor');
            if (width === 1366) {
              const value = code.locator('span').filter({ hasText: /^"heading"$/ }).first();
              await value.waitFor();
              const tokenColour = () => value.evaluate(el => getComputedStyle(el).color);
              const dark = await tokenColour();
              await page.emulateMedia({ colorScheme: 'light' });
              await page.waitForFunction(old => {
                const token = [...document.querySelectorAll('.cm-content span')].find(el => el.textContent === '"heading"');
                return token && getComputedStyle(token).color !== old;
              }, dark, {timeout: 5000});
              await page.emulateMedia({ colorScheme: 'dark' });
              await page.waitForFunction(old => {
                const token = [...document.querySelectorAll('.cm-content span')].find(el => el.textContent === '"heading"');
                return token && getComputedStyle(token).color === old;
              }, dark, {timeout: 5000});
            }
            if (width <= 760) {
              await page.setViewportSize({width:730,height:375});
              const split = page.getByLabel('Development tools').getByRole('button',{name:'Split',exact:true});
              await split.click();
              await page.locator('.od-landscape-split .od-live-preview').waitFor();
              assert.ok(await code.isVisible());
              await inspect('Landscape split');
              await verifyPreview(page, preview, inspect);
              await split.click();
              await page.setViewportSize({width,height});
              await code.waitFor();
              await inspect('Back to portrait');
              await page.getByLabel('Development tools').getByRole('button',{name:'Preview',exact:true}).click();
              await verifyPreview(page, preview, inspect);
            } else {
              await page.getByRole('button',{name:'Split',exact:true}).click();
              await page.locator('.od-live-preview').waitFor();
              assert.ok(await code.isVisible());
              await inspect('Split');
              await verifyPreview(page, preview, inspect);
              await page.getByRole('button',{name:'Split',exact:true}).click();
              await page.locator('.od-live-preview').waitFor({ state:'detached' });
              if (width === 1366) {
                await page.setViewportSize({width:1901,height:913});
                const views = page.locator('.od-studio-top');
                await views.getByRole('button',{name:'Preview',exact:true}).click();
                await verifyPreview(page, preview, inspect);
                await views.getByRole('button',{name:'Editor',exact:true}).click();
                await page.locator('.od-live-preview').waitFor({ state:'detached' });
                await page.setViewportSize({width,height});
              }
            }
            const tools=page.locator('.od-tools');
            const bar=page.getByLabel('Development tools');
            if (width <= 760) {
              await page.getByRole('button',{name:'All Build tools'}).click();
              await page.getByRole('dialog').getByRole('button',{name:'Git',exact:true}).click();
            } else {
              await bar.getByRole('button',{name:'Git',exact:true}).click();
            }
            await tools.getByText('test-branch',{exact:false}).waitFor();
            await inspect('Restricted Git');
            await bar.getByRole('button',{name:'Checks',exact:true}).click();
            await tools.getByRole('button',{name:'Check project files'}).click();
            await tools.getByText('No issues found',{exact:false}).waitFor();
            await inspect('Restricted checks');
            await bar.getByRole('button',{name:'Console',exact:true}).click();
            await tools.getByRole('button',{name:'ls',exact:true}).click();
            await page.locator('.od-pane-terminal').getByText('index.html',{exact:false}).first().waitFor();
            await inspect('Project console');
            await bar.getByRole('button',{name:/Harness Lab.*Locked/}).click();
            await page.getByRole('dialog').getByText(/Needs .*Harness Lab/).first().waitFor();
            await inspect('Locked tool help');
            await page.keyboard.press('Escape');
            assert(!operations.some(([op])=>['tools.git','tools.runChecks','tools.terminalCreate','tools.lab'].includes(op)));
            await page.getByLabel('Close tools').click();
            await page.getByRole('button', { name: 'Build task token allowance' }).click();
            await page.getByLabel('Orange below %').fill('24');
            await page.getByRole('button', { name: 'Save warnings' }).click();
            await page.getByRole('dialog').waitFor({ state: 'hidden' });
            const reads = () => operations.filter(([op, input]) => op === 'read' && input.taskId === saved.id).length;
            const history = page.locator('.od-op-history:visible');
            await history.click();
            const picker = page.getByRole('dialog');
            await picker.getByLabel('Search Build chats').fill('earlier');
            const item = picker.getByRole('button', { name: /Earlier dashboard build/ });
            await item.waitFor();
            await inspect('Build history');
            assert.equal(reads(), 0, 'Browsing Build history must not read old transcripts');
            await item.click();
            await page.getByText(savedAnswer).waitFor();
            assert.ok(reads() > 0);
            await inspect('Resumed Build chat');
            const previousReads = reads();
            await page.reload({ waitUntil: 'domcontentloaded' });
            await history.waitFor();
            assert.equal(reads(), previousReads, 'Reload must not download the previous Build chat');
            assert.deepEqual(errors, []);
            console.log('PASS', label, version, width + 'x' + height, 'Chart, table, handoff, Build review, explorer, editor, preview resize, tools, allowance, Build history, layout');
            count++;
          } catch (error) {
            failed = true;
            console.error('FAIL', label, width, error.message, errors.join(' / '), (await page.locator('body').innerText()).slice(-800));
            if (rich) continue;
            break;
          } finally { await context.close(); }
        }
      } catch (error) { failed = true; console.error('FAIL', label, error.message); }
      finally { if (browser) await browser.close(); }
    }
  } finally { server.closeAllConnections(); server.close(); }
  if (!count || failed) process.exitCode = 1;
}
run().catch(error => { console.error(error); process.exitCode = 1; });
