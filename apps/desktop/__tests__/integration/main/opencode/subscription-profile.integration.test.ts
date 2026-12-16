import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { expect, it, vi } from 'vitest';
import { installedCli } from './installed-cli';
import { manageSubscription, subscriptionRun } from '@main/opencode/subscriptions';

const fixture = vi.hoisted(() => ({ home: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.home }, shell: {} }));
vi.mock('@main/opencode/cli-path', () => ({ getOpenCodeCliPath: () => ({ command: installedCli, args: [] }) }));

it.runIf(process.platform === 'win32')('routes a plan through the bundled CLI and transfers only its credential into an isolated session', async () => {
  fixture.home = await fs.mkdtemp(path.join(os.tmpdir(), 'odm-private-plan-'));
  const root = path.join(fixture.home, 'subscription-runtime', 'chatgpt-plan');
  const incognito = path.join(fixture.home, 'private');
  const cli = promisify(execFile);
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: fixture.home, TMP: fixture.home,
    USERPROFILE: fixture.home, HOME: fixture.home, XDG_DATA_HOME: path.join(root, 'data'),
    XDG_CONFIG_HOME: path.join(root, 'config'), XDG_STATE_HOME: path.join(root, 'state'),
    XDG_CACHE_HOME: path.join(root, 'cache'), OPENCODE_DISABLE_MODELS_FETCH: 'true',
  };
  try {
    await fs.mkdir(root, { recursive: true });
    await fs.mkdir(incognito);
    await fs.writeFile(path.join(root, 'models.json'), 'openai/gpt-5.4');
    const config = path.join(fixture.home, 'fixture.json');
    await fs.writeFile(config, '{}');
    const seed = cli(installedCli, ['auth', 'import', '--standalone'], { env, cwd: root, windowsHide: true });
    seed.child.stdin!.end(JSON.stringify(['openai', 'anthropic'].map(integrationID => ({
      integrationID, id: 'cred_fixture_' + integrationID, label: 'Synthetic account', active: true,
      value: { type: 'key', key: 'synthetic-only-no-network' },
    }))));
    await seed;
    const args = ['run', '--model', 'chatgpt-plan/gpt-5.4'];
    const normal = await subscriptionRun(args, { ...env, OPENCODE_CONFIG: config, OPENAI_API_KEY: 'must-not-be-used' }, true, false);
    expect(normal?.command).toBe(installedCli);
    expect(normal?.env.OPENAI_API_KEY).toBeUndefined();
    expect(args[2]).toBe('openai/gpt-5.4');
    const session = await subscriptionRun(['run', '--model', 'chatgpt-plan/gpt-5.4'], {
      ...env, OPENCODE_CONFIG: config, OPENCODE_DB: path.join(incognito, 'opencode.db'),
      XDG_DATA_HOME: path.join(incognito, 'data'), XDG_STATE_HOME: path.join(incognito, 'state'),
      XDG_CONFIG_HOME: path.join(incognito, 'config'),
    }, false, true);
    expect(session?.env.OPENCODE_DB).toBe(path.join(incognito, 'opencode.db'));
    const list = await cli(installedCli, ['auth', 'list', '--standalone', '--format', 'json'], {
      env: session!.env, cwd: incognito, windowsHide: true,
    });
    expect(JSON.parse(list.stdout).map((row: { id: string }) => row.id)).toEqual(['openai']);
    await manageSubscription('chatgpt-plan', 'disconnect');
    await expect(fs.stat(path.join(root, 'models.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally { await fs.rm(fixture.home, { recursive: true, force: true, maxRetries: 4 }); }
}, 90000);
