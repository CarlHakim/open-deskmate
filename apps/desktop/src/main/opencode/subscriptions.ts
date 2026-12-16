import { shell } from 'electron';
import { isPlan, subscriptionProfile as profile, type Plan } from './runner-storage';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getOpenCodeCliPath } from './cli-path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ProviderConfig } from '@accomplish/shared';
export { isPlan } from './runner-storage';

const binaryHash = 'd0861603553b7c5d247c7ade3b012cfada9214fd3d12b48dc43c64299e33b049';
const plans = {
  'chatgpt-plan': { name: 'ChatGPT Plus / Pro', integration: 'openai', method: 'chatgpt-browser', url: 'https://auth.openai.com/oauth/authorize' },
  'google-ai-plan': { name: 'Gemini · Google AI Ultra', integration: 'google-ai-plan', method: 'google', url: 'https://accounts.google.com/o/oauth2/v2/auth' },
};
const catalog = (id: Plan) => path.join(profile(id), 'models.json');
const executable = () => getOpenCodeCliPath().command;

async function verify(file: string, expected: string) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error('OpenCode integrity check failed.');
}

// Transfer only the chosen account over an anonymous pipe. The private runner
// never opens the normal chat database or receives its message history.
async function authorizePrivateRunner(id: Plan, env: NodeJS.ProcessEnv) {
  const options = { cwd: profile(id), windowsHide: true, timeout: 30000 };
  const exporter = spawn(executable(), ['auth', 'export', plans[id].integration, '--standalone'],
    { ...options, env: environment(id, process.env), stdio: ['ignore', 'pipe', 'ignore'] });
  const importer = spawn(executable(), ['auth', 'import', '--standalone'],
    { ...options, env, stdio: ['pipe', 'ignore', 'ignore'] });
  const done = (child: import('node:child_process').ChildProcess) => new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error('Account unavailable')));
  });
  try {
    await Promise.all([done(exporter), done(importer), pipeline(exporter.stdout, importer.stdin)]);
  } catch {
    exporter.kill();
    importer.kill();
    throw new Error('Unable to authorize the isolated session. Reconnect your subscription.');
  }
}

// Keep OpenCode's account store separate from the user's CLI and from API-key chats.
function environment(id: Plan, source: NodeJS.ProcessEnv) {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (/^(OPENCODE_|OPENAI_|GOOGLE_|GEMINI_|CODEX_)|_API_KEY$/i.test(key)) delete env[key];
  }
  return Object.assign(env, {
    XDG_CONFIG_HOME: path.join(profile(id), 'config'), XDG_DATA_HOME: path.join(profile(id), 'data'),
    XDG_STATE_HOME: path.join(profile(id), 'state'), XDG_CACHE_HOME: path.join(profile(id), 'cache'),
    OPENCODE_DISABLE_PROJECT_CONFIG: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true',
    OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true', OPENCODE_DISABLE_CLAUDE_CODE: 'true',
    NO_COLOR: '1', COLUMNS: '8192',
  });
}

export function subscriptionModels(id: Plan, output: string): ProviderConfig {
  const prefix = plans[id].integration + '/';
  const ids = [...new Set(output.split(/\r?\n/).map(line => line.trim())
    .filter(line => line.startsWith(prefix)).map(line => line.slice(prefix.length))
    .filter(model => /^(?:gpt-|codex-|gemini-)[a-z0-9._-]{1,120}$/i.test(model)))];
  return { id, name: plans[id].name, requiresApiKey: false, models: ids.map(model => ({
    id: model, provider: id, fullId: id + '/' + model, displayName: model + ' (subscription)',
  })) };
}

export function connectedSubscriptions(): ProviderConfig[] {
  if (process.platform !== 'win32') return [];
  return (Object.keys(plans) as Plan[]).flatMap(id => {
    try {
      if (!fs.existsSync(catalog(id))) return [];
      const provider = subscriptionModels(id, fs.readFileSync(catalog(id), 'utf8'));
      return provider.models.length ? [provider] : [];
    } catch { return []; }
  });
}

export function authorizationLink(id: Plan, output: string) {
  for (const match of output.matchAll(/https:\/\/[^\s\x1b]+(?=\s)/g)) {
    try {
      const url = new URL(match[0]);
      if (url.origin + url.pathname === plans[id].url && !url.username && !url.password &&
          url.searchParams.has('state') && url.searchParams.has('client_id')) return url.href;
    } catch { /* Wait for the complete browser URL. */ }
  }
}

function login(id: Plan, signal: AbortSignal) {
  const plan = plans[id];
  return new Promise<void>((resolve, reject) => {
    const child = spawn(executable(), ['auth', 'login', plan.integration, '--method', plan.method, '--standalone'],
      { cwd: profile(id), env: environment(id, process.env), windowsHide: true, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let opened = false;
    const listen = (stream: Readable) => {
      let output = '';
      stream.on('data', chunk => {
        if (opened || signal.aborted) return;
        output = (output + chunk.toString()).slice(-32768);
        const link = authorizationLink(id, output);
        if (!link) return;
        opened = true;
        void shell.openExternal(link).catch(() => { child.kill(); reject(new Error('Cannot open browser.')); });
      });
    };
    listen(child.stdout);
    listen(child.stderr);
    child.once('error', reject);
    child.once('close', code => code === 0 && opened ? resolve() : reject(new Error('Login failed.')));
  });
}

let pending: { id: Plan; controller: AbortController } | undefined;
export async function manageSubscription(id: string, action: string) {
  if (!isPlan(id) || process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Unsupported subscription or platform.');
  if (action === 'cancel') { if (pending?.id === id) pending.controller.abort(); return; }
  if (!['connect', 'disconnect', 'refresh'].includes(action) || pending) throw new Error('Invalid request or sign-in already running.');
  const controller = new AbortController();
  pending = { id, controller };
  const timer = setTimeout(() => controller.abort(), 300_000);
  const signal = controller.signal;
  const cli = async (...args: string[]) => (await promisify(execFile)(executable(), [...args, '--standalone'], {
    env: environment(id, process.env), cwd: profile(id), windowsHide: true, signal, timeout: 30000,
  })).stdout;
  const credentials = async () => {
    const rows: { id: string; connections: { type: string; id: string }[] }[] = JSON.parse(await cli('auth', 'list', '--format', 'json'));
    return rows.find(row => row.id === plans[id].integration)?.connections.filter(c => c.type === 'credential') ?? [];
  };
  let stage = 'prepare the verified OpenCode runtime';
  try {
    await verify(executable(), binaryHash);
    await fs.promises.mkdir(profile(id), { recursive: true });
    if (action === 'disconnect') {
      stage = 'disconnect the account';
      for (const c of await credentials()) await cli('auth', 'logout', plans[id].integration, c.id);
      if ((await credentials()).length) throw new Error();
      await fs.promises.rm(catalog(id), { force: true });
      return;
    }
    stage = 'verify sign-in. Check your plan and finish signing in through the browser';
    if (action === 'connect' && !(await credentials()).length) await login(id, signal);
    if (!(await credentials()).length) throw new Error();
    stage = 'load subscription models. Try connecting again';
    const models = await cli('models');
    const provider = subscriptionModels(id, models);
    if (!provider.models.length) throw new Error();
    await fs.promises.writeFile(catalog(id), provider.models.map(m => plans[id].integration + '/' + m.id).join('\n'));
  } catch {
    // Never pass CLI output, login URLs or account metadata over IPC.
    throw new Error(signal.aborted ? 'Sign-in cancelled or timed out.' : 'Unable to ' + stage + '.');
  } finally {
    clearTimeout(timer);
    pending = undefined;
  }
}

export async function subscriptionRun(args: string[], env: NodeJS.ProcessEnv, _build: boolean, incognito: boolean) {
  const index = args.indexOf('--model') + 1;
  const model = args[index] ?? '';
  const id = model.split('/')[0];
  if (!index || !isPlan(id)) return;
  if (incognito && (!env.OPENCODE_DB || !env.XDG_DATA_HOME || !env.XDG_CONFIG_HOME || !env.XDG_STATE_HOME)) throw new Error('Missing isolated session.');
  const provider = connectedSubscriptions().find(p => p.id === id);
  const selected = provider?.models.find(m => m.fullId === model);
  if (!selected) throw new Error('Reconnect your subscription or choose another model in Model & API settings.');
  await verify(executable(), binaryHash);
  const clean: NodeJS.ProcessEnv = environment(id, env);
  if (incognito) {
    Object.assign(clean, { XDG_CONFIG_HOME: env.XDG_CONFIG_HOME, XDG_DATA_HOME: env.XDG_DATA_HOME,
      XDG_STATE_HOME: env.XDG_STATE_HOME, XDG_CACHE_HOME: path.join(path.dirname(env.OPENCODE_DB!), 'cache'), OPENCODE_DB: env.OPENCODE_DB });
    await authorizePrivateRunner(id, clean);
  }
  if (!env.OPENCODE_CONFIG) throw new Error('Missing OpenDeskMate agent configuration.');
  clean.OPENCODE_CONFIG = env.OPENCODE_CONFIG;
  clean.OPENCODE_CONFIG_CONTENT = JSON.stringify({ enabled_providers: [plans[id].integration] });
  args[index] = plans[id].integration + '/' + selected.id;
  return { command: executable(), args: [] as string[], env: clean };
}
