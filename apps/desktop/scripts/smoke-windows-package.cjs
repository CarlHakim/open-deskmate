const { chromium } = require('@playwright/test');
const { spawn, execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { readFile, writeFile, mkdir, readdir } = require('node:fs/promises');
const { dirname, join, isAbsolute } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const promptPrefix = 'Windows upgrade verification chat ';
const dirtyFile = 'release-check.txt';

function git(workspace, ...args) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: workspace, encoding: 'utf8' }).trimEnd();
}

function requireSeedTranscript(task, prompt, answer) {
  const messages = conversationMessages(task);
  const promptIndex = messages.findIndex(message => message.type === 'user' && message.content === prompt);
  assert.ok(promptIndex >= 0, 'The previous build must save the user prompt');
  assert.ok(answer && messages.slice(promptIndex + 1).some(message => message.type === 'assistant' && message.content === answer),
    'The previous build must save the exact reply from the local model after the prompt');
  return messages;
}

async function checkProfile(page, profile, action, seedProvider) {
  const sandbox = dirname(profile);
  const manifest = join(sandbox, 'upgrade-fixture.json');
  if (action === 'clean-install') {
    await page.getByRole('heading', { name: 'Welcome to Open Deskmate', exact: true }).waitFor({ timeout: 30000 });
    const state = await page.evaluate(async () => ({
      settings: await window.accomplish.getAppSettings(),
      tasks: await window.accomplish.listTasks(),
    }));
    assert.equal(state.settings.onboardingComplete, false);
    assert.equal(state.settings.debugMode, false);
    assert.equal(state.settings.workspaceRoot, null);
    assert.equal(state.tasks.length, 0, 'A first-time user must have no previous conversations');
    console.log('The real first-run welcome opened with a clean default profile and no saved conversations.');
    return;
  }
  if (action === 'portable') {
    const state = await page.evaluate(async () => ({
      debug: await window.accomplish.getDebugMode(),
      tasks: await window.accomplish.listTasks(),
      workspace: (await window.accomplish.getAppSettings()).workspaceRoot,
    }));
    assert.equal(state.debug, false, 'The portable profile should start with the default debug preference');
    assert.ok(!state.tasks.some(task => task.prompt?.startsWith(promptPrefix)), 'The portable profile loaded the installed chat');
    assert.notEqual(state.workspace, join(sandbox, 'dirty-workspace'), 'The portable profile inherited the installed workspace');
    return;
  }
  if (action === 'seed') {
    const workspace = join(sandbox, 'dirty-workspace');
    await mkdir(workspace);
    const file = join(workspace, dirtyFile);
    await writeFile(file, 'original content\n');
    git(workspace, 'init', '--quiet');
    git(workspace, 'add', dirtyFile);
    git(workspace, '-c', 'user.name=OpenDeskmate upgrade test', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Initial workspace');
    const changed = `Unsaved to Git: ${randomUUID()}\n`;
    await writeFile(file, changed);
    const prompt = promptPrefix + randomUUID();
    await page.evaluate(async workspace => {
      await window.accomplish.setDebugMode(true);
      await window.accomplish.setWorkspaceRoot(workspace);
    }, workspace);
    const { id, task, answer } = await seedProvider.seedReleaseConversation({ page, workspace, prompt, waitForCompletedTask });
    const messages = requireSeedTranscript(task, prompt, answer);
    console.log('The previous build saved the user prompt and the reply from the local model.');
    await writeFile(manifest, JSON.stringify({
      id, prompt, messages, workspace, changed, head: git(workspace, 'rev-parse', 'HEAD'),
    }), { flag: 'wx' });
    return;
  }
  const fixture = JSON.parse(await readFile(manifest, 'utf8'));
  const state = await page.evaluate(async id => ({
    debug: await window.accomplish.getDebugMode(),
    workspace: (await window.accomplish.getAppSettings()).workspaceRoot,
    task: await window.accomplish.getTask(id),
  }), fixture.id);
  assert.equal(state.debug, true, 'The upgrade must retain the saved debug preference');
  assert.equal(state.workspace, fixture.workspace, 'The upgrade must retain the selected workspace');
  assert.equal(state.task?.id, fixture.id);
  assert.deepEqual(conversationMessages(state.task), fixture.messages,
    'The upgrade must retain the saved prompts and assistant replies in order');
  assert.equal(await readFile(join(fixture.workspace, dirtyFile), 'utf8'), fixture.changed);
  assert.equal(git(fixture.workspace, 'rev-parse', 'HEAD'), fixture.head);
  assert.equal(git(fixture.workspace, 'status', '--porcelain', '--', dirtyFile), ` M ${dirtyFile}`);
}

async function unusedLoopbackPort() {
  const net = require('node:net');
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function waitForCompletedTask(readTask, timeoutMs = 30000, pollMs = 150) {
  const deadline = Date.now() + timeoutMs;
  const timeoutMessage = 'Timed out waiting for the seeded chat to complete';
  let remaining = timeoutMs;
  while (remaining > 0) {
    const task = await withTimeout(readTask(), remaining, timeoutMessage);
    if (task?.status === 'completed') return task;
    if (['failed', 'cancelled', 'interrupted'].includes(task?.status)) {
      throw new Error(`The seeded chat ended with status ${task.status}`);
    }
    await delay(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    remaining = deadline - Date.now();
  }
  throw new Error(timeoutMessage);
}

function conversationMessages(task) {
  return task.messages.filter(message => message.type === 'user' || message.type === 'assistant')
    .map(({ type, content }) => ({ type, content }));
}

function usesInstalledProfile(scope, action, platform, environment) {
  if (action === 'clean-install' && (scope !== '--installed-default-profile' || platform !== 'win32' ||
      environment.GITHUB_ACTIONS !== 'true' || environment.RUNNER_ENVIRONMENT !== 'github-hosted' || environment.RUNNER_OS !== 'Windows')) {
    throw new Error('First installation requires a fresh hosted Windows VM and its default profile');
  }
  if (scope === undefined) return false;
  if (platform !== 'win32' || !['seed', 'seed-lab', 'preserve', 'clean-install'].includes(action)) {
    throw new Error('Only the installed Windows upgrade tests may use the default profile');
  }
  if (scope === '--disposable-vm-default-profile') return true;
  if (scope === '--installed-default-profile' && environment.GITHUB_ACTIONS === 'true'
      && environment.RUNNER_ENVIRONMENT === 'github-hosted' && environment.RUNNER_OS === 'Windows') return true;
  throw new Error('The requested default profile requires a disposable Windows VM or GitHub-hosted Windows runner');
}

function withTimeout(operation, timeoutMs, message) {
  let timer;
  const timedOut = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([operation, timedOut]).finally(() => clearTimeout(timer));
}

async function requestBrowserClose(browser) {
  const session = await browser.newBrowserCDPSession();
  try {
    await session.send('Browser.close');
  } catch (error) {
    // Chromium can close its transport before acknowledging Browser.close.
    if (!/Target page, context or browser has been closed|Target closed|Browser has been closed|Connection closed/i.test(error?.message ?? '')) {
      throw error;
    }
  }
}

async function closeAndWait(browser, exit, timeoutMs) {
  const cleanExit = exit.then(({ code, signal }) => {
    if (code !== 0 || signal) throw new Error(`App exited with code ${code}, signal ${signal}`);
  });
  await withTimeout(Promise.all([requestBrowserClose(browser), cleanExit]), timeoutMs, 'App failed to exit in time');
}

async function runWithCleanup(run, cleanup) {
  try {
    await run();
  } catch (primaryError) {
    try {
      await cleanup();
    } catch (cleanupError) {
      console.warn('Additional smoke test cleanup failure:', cleanupError);
    }
    throw primaryError;
  }
  await cleanup();
}

function smokeEnvironment(base, overrides) {
  const env = { ...base, ...overrides, CLEAN_START: '0' };
  // Only the verifier needs the GitHub download token and packaging credentials.
  for (const key of Object.keys(env)) {
    if (/^(GH_TOKEN|GITHUB_TOKEN|ACTIONS_RUNTIME_TOKEN|(?:WIN_)?CSC_(?:LINK|KEY_PASSWORD))$/i.test(key)) delete env[key];
  }
  return env;
}

// Run only on a fresh isolated profile. Verify Electron can serve the built
// browser assets directly from the packaged application without a dev server.
async function checkPackagedWeb(page) {
  const { status } = await page.evaluate(() => window.accomplish.getGatewayConfig());
  const local = new URL(status.localUrl);
  assert.equal(local.hostname, '127.0.0.1');
  assert.ok(local.port && local.port !== '18888', 'The web check requires the disposable gateway');
  const read = path => fetch(new URL(path, local), { signal: AbortSignal.timeout(15000), redirect: 'error' });
  assert.equal((await read('/web/')).status, 403, 'Web preview should default to off');
  await page.evaluate(() => window.accomplish.webAdmin({ op: 'enable' }));
  try {
    const entry = await read('/web/');
    assert.equal(entry.status, 200);
    const html = await entry.text();
    assert.match(html, /OpenDeskMate Web/);
    const assets = [...html.matchAll(/(?:src|href)="(\/web\/assets\/[\w.-]+)"/g)].map(match => match[1]);
    for (const extension of ['.js', '.css', '.webmanifest']) {
      assert.ok(assets.some(asset => asset.endsWith(extension)), 'Missing web entry ' + extension);
    }
    for (const asset of [...assets, '/web/sw.js', '/web/icon-192.png', '/web/icon-512.png']) {
      const response = await read(asset);
      assert.ok(response.ok && (await response.arrayBuffer()).byteLength > 0, 'Missing ' + asset);
    }
    assert.equal((await read('/web/events')).status, 401);
  } finally {
    await page.evaluate(() => window.accomplish.webAdmin({ op: 'disable' }));
  }
  assert.equal((await read('/web/')).status, 403);
  assert.match(await (await read('/')).text(), /WebChat/);
  console.log('Verified packaged Web preview, assets, pairing gate and classic fallback.');
}

async function smoke(executable, profile, expectedVersion, action, scope) {
  if (!isAbsolute(profile) || !['seed', 'seed-lab', 'preserve', 'portable', 'clean-install'].includes(action)) throw new Error('Expected an absolute test profile and a valid smoke mode');
  const installed = usesInstalledProfile(scope, action, process.platform, process.env);
  if (action === 'preserve' || action === 'seed-lab') {
    // Refuse to open an existing profile unless a successful seed run established its workspace.
    const fixture = JSON.parse(await readFile(join(dirname(profile), 'upgrade-fixture.json'), 'utf8'));
    assert.equal(fixture.workspace, join(dirname(profile), 'dirty-workspace'));
    assert.ok(typeof fixture.id === 'string' && fixture.prompt?.startsWith(promptPrefix));
  }
  await mkdir(profile, { recursive: true });
  if (['seed', 'portable', 'clean-install'].includes(action) && (await readdir(profile)).length) {
    throw new Error('Provide a fresh, empty test profile for this launch');
  }
  const home = join(profile, 'sandbox-home');
  const appData = join(home, 'AppData', 'Roaming');
  const localAppData = join(home, 'AppData', 'Local');
  await Promise.all([mkdir(appData, { recursive: true }), mkdir(localAppData, { recursive: true })]);
  // Let installed releases find their normal data after NSIS upgrades on the disposable runner.
  // Local and portable smoke runs always use a fresh, explicit test profile.
  const port = installed ? await unusedLoopbackPort() : 0;
  const seedProvider = action === 'seed'
    ? await require('./upgrade-chat-provider.cjs').createUpgradeSeedProvider(dirname(profile))
    : undefined;
  let app;
  let browser;
  await runWithCleanup(async () => {
    const childEnv = smokeEnvironment(process.env, {
      ...(installed ? {} : { APPDATA: appData, LOCALAPPDATA: localAppData, USERPROFILE: home, HOME: home }),
      ...seedProvider?.env,
      ...(action === 'clean-install' ? { E2E_SKIP_AUTH: '0' } : {}),
      E2E_MOCK_TASK_EVENTS: seedProvider || action === 'clean-install' ? '0' : '1',
      ...(process.env.REQUIRE_WINDOWS_SANDBOX === '1' ? { OPENDESKMATE_LAB_BROKER_SENTINEL: 'synthetic-host-only' } : {}),
    });
    await seedProvider?.prepareRuntime(executable, childEnv);
    app = spawn(executable, [
      '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`,
      ...(installed ? [] : [`--user-data-dir=${profile}`]),
      ...(action === 'clean-install' ? [] : ['--e2e-skip-auth']),
      ...(seedProvider || action === 'clean-install' ? [] : ['--e2e-mock-tasks']),
    ], { windowsHide: true, stdio: 'ignore', env: childEnv });
    const exit = new Promise((resolve, reject) => {
      app.once('exit', (code, signal) => resolve({ code, signal }));
      app.once('error', reject);
    });
    // The portable launcher extracts all bundled tools before Electron can start.
    // Allow slower staging drives time to finish without relaxing the app checks.
    const extracting = action === 'portable' && /-portable\.exe$/i.test(executable);
    const deadline = Date.now() + (extracting ? 600000 : action === 'portable' ? 300000 : 120000);
    while (Date.now() < deadline && !browser) {
      if (app.exitCode !== null) throw new Error(`The app exited with code ${app.exitCode}`);
      try {
        const debuggerPort = port || (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
        if (/^\d+$/.test(debuggerPort)) browser = await chromium.connectOverCDP(`http://127.0.0.1:${debuggerPort}`, { timeout: 3000 });
      } catch {
        await delay(500);
      }
    }
    if (!browser) throw new Error('Timed out waiting for the packaged app');
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 30000 });
    await page.waitForFunction(() => window.accomplish && document.querySelector('#root')?.childElementCount > 0);
    const version = await page.evaluate(() => window.accomplish.getVersion());
    if (version !== expectedVersion) throw new Error(`Expected version ${expectedVersion}, found ${version}`);
    await checkProfile(page, profile, action, seedProvider);
    if (action === 'portable' && !installed) await checkPackagedWeb(page);
    const { checkPackagedLab } = require('./smoke-windows-harness.cjs');
    const { saveOriginal, verifyOriginal } = require('./windows-harness-evidence.cjs');
    if (action === 'seed' || action === 'seed-lab') {
      const capable = await page.evaluate(() => typeof window.accomplish.harnessLab === 'function');
      if (capable) {
        await checkPackagedLab(page, executable, (...args) => saveOriginal(profile, installed, version, ...args));
      } else {
        assert.equal(action, 'seed', 'The versioned lab predecessor must provide the real experiment runner');
        assert.match(version, /^0\.(?:[0-5]\.\d+|6\.[0-3])$/, 'A lab-capable released version unexpectedly lost its experiment API');
        await writeFile(join(dirname(profile), 'legacy-before-harness.json'), JSON.stringify({ version }), {flag: 'wx'});
      }
    } else {
      const currentPolicy = await checkPackagedLab(page, executable);
      if (action === 'preserve') await verifyOriginal(page, profile, installed, version, currentPolicy);
    }
    await closeAndWait(browser, exit, action === 'portable' ? 120000 : 20000);
  }, async () => {
    await runWithCleanup(async () => {
      if (app?.pid && app.exitCode === null && app.signalCode === null) app.kill();
      if (browser?.isConnected()) {
        await withTimeout(browser.close(), 3000, 'Timed out disconnecting the smoke test browser');
      }
    }, async () => { await seedProvider?.close(); });
  });
}

if (require.main === module) {
  smoke(...process.argv.slice(2)).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { checkProfile, closeAndWait, conversationMessages, requireSeedTranscript, runWithCleanup, smokeEnvironment, usesInstalledProfile, waitForCompletedTask };
