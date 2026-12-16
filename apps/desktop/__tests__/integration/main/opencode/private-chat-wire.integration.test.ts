import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { installedCli as cli } from './installed-cli';
import { readLastChatReply } from '@main/opencode/last-chat-reply';

const fixture = vi.hoisted(() => ({ profile: '', workspace: '', app: '' }));
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => fixture.app, getPath: () => fixture.profile },
}));
vi.mock('electron-store', () => ({
  default: class {
    private readonly values: Record<string, unknown>;
    constructor(options: { defaults?: Record<string, unknown> }) { this.values = structuredClone(options.defaults ?? {}); }
    get(key: string, fallback?: unknown) { return this.values[key] ?? fallback; }
    set(key: string, value: unknown) { this.values[key] = value; }
  },
}));
vi.mock('@main/services/agent-context', async importOriginal => ({
  ...await importOriginal<typeof import('@main/services/agent-context')>(),
  getAgentContext: () => ({ agentId: 'desk', agent: { id: 'desk', name: 'Desk' }, workspaceRoot: fixture.workspace }),
  resolveSelectedModelForAgent: () => ({ provider: 'openai', model: 'gpt-4o' }),
}));
vi.mock('@main/services/user-skills', () => ({
  ensureUserSkillsWatcher: () => {},
  buildUserSkillsPromptBundle: () => ({ prompt: '', selectedSkillIds: [] }),
}));

const exec = promisify(execFile);

it('sends isolated regular and Incognito history and recall tools through the bundled CLI', async () => {
  const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
  const { preparePayloadForSend } = await import('@main/services/context/prepare-payload');
  const { privateSessionDirectory, privateSessionEnvironment, privateSessionLog, closePrivateSessions } =
    await import('@main/runtime/private-session');
  const { initSessionLog } = await import('@main/services/memory');
  const { appendSessionLogMessage } = await import('@main/services/context/session-log');
  fixture.app = fileURLToPath(new URL('../../../../', import.meta.url));
  fixture.profile = await fs.mkdtemp(path.join(tmpdir(), 'opendeskmate-private-wire-'));
  fixture.workspace = path.join(fixture.profile, 'workspace');
  const requests: { messages: unknown[]; tools: { function: { name: string } }[] }[] = [];
  const server = createServer(async (req, res) => {
    let payload = '';
    for await (const chunk of req) payload += chunk;
    requests.push(JSON.parse(payload));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (event: object) => res.write('data: ' + JSON.stringify({
      id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: 'chat', ...event,
    }) + '\n\n');
    chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Acknowledged.' }, finish_reason: null }] });
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 80, completion_tokens: 3, total_tokens: 83 } });
    res.end('data: [DONE]\n\n');
  });
  const originalConfig = process.env.OPENCODE_CONFIG;
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local test provider did not bind.');
    await fs.mkdir(fixture.workspace);
    const memoryMarker = 'saved-memory-CITRON-140';
    const regularMarker = 'regular-history-EMBER-456';
    const privateMarker = 'incognito-only-LAGOON-927';
    await fs.writeFile(path.join(fixture.workspace, 'MEMORY.md'), memoryMarker);
    const regularFile = initSessionLog('desk', 'regular-task');
    const privateFile = privateSessionLog('private-task');
    const home = path.join(fixture.profile, 'cli-home');
    const xdg = {
      XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache'),
      XDG_DATA_HOME: path.join(home, 'data'), XDG_STATE_HOME: path.join(home, 'state'),
      OPENCODE_DB: path.join(home, 'opencode.db'),
    };
    const privateEnv = privateSessionEnvironment('private-task');
    for (const configRoot of [xdg.XDG_CONFIG_HOME, privateEnv.XDG_CONFIG_HOME!]) {
      const dir = path.join(configRoot, 'opencode');
      await fs.mkdir(path.join(dir, 'node_modules'), { recursive: true });
      await fs.writeFile(path.join(dir, 'package-lock.json'), JSON.stringify({
        lockfileVersion: 3, packages: { '': { dependencies: { '@opencode-ai/plugin': '2.5.1' } } },
      }));
    }

    async function turn(mode: 'normal' | 'incognito', prompt: string, session?: string) {
      const isPrivate = mode === 'incognito';
      const taskId = isPrivate ? 'private-task' : 'regular-task';
      const sessionFilePath = isPrivate ? privateFile : regularFile;
      const prepared = await preparePayloadForSend({ taskId, agentId: 'desk', userMessage: prompt, privacyMode: mode,
        sessionFilePath, requireApiKey: false, toolsetOverrideIds: ['desktop_full'] });
      const configFile = await generateOpenCodeConfig({ agentId: 'desk', taskId, includeBrowserSkill: false,
        privateDirectory: isPrivate ? privateSessionDirectory(taskId) : undefined, toolsetOverrideIds: ['desktop_full'],
        systemPromptAppend: session ? prepared.resumeSystemPromptAppend : prepared.systemPromptAppend });
      const config = JSON.parse(await fs.readFile(configFile, 'utf8'));
      // Keep the production agent, permission rules, private config directory, and
      // memory MCP registration. Route model traffic locally and leave unrelated
      // browser, desktop-control and connector servers inactive in this fixture.
      for (const [name, mcp] of Object.entries(config.mcp) as [string, {enabled: boolean; command: string[]}][]) {
        if (name !== 'memory-tools') mcp.enabled = false;
        else {
          const memory = path.join(fixture.app, 'skills', 'memory-tools');
          mcp.command = [process.execPath, path.join(memory, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(memory, 'src', 'index.ts')];
        }
      }
      config.provider = { fixture: { npm: '@ai-sdk/openai-compatible', options: {
        baseURL: 'http://127.0.0.1:' + address.port + '/v1', apiKey: 'fixture-key',
      }, models: { chat: { name: 'Private fixture', limit: { input: 100_000, context: 101_000, output: 1000 } } } } };
      config.model = config.small_model = 'fixture/chat';
      config.enabled_providers = ['fixture'];
      await fs.writeFile(configFile, JSON.stringify(config));
      const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMP: tmpdir(),
        HOME: home, USERPROFILE: home, OPENCODE_TEST_HOME: home, ...xdg, ...(isPrivate ? privateEnv : {}),
        OPENCODE_CONFIG: configFile, OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
        OPENCODE_EXPERIMENTAL_NATIVE_LLM: 'false',
      };
      appendSessionLogMessage({ sessionFilePath, role: 'user', content: prompt });
      const turnStarted = Date.now();
      const result = exec(cli, ['run', '--standalone', '--print-logs', '--model', 'fixture/chat', '--agent', 'odm-guarded', '--format', 'json',
        '--title', 'Fixture', ...(session ? ['--session', session] : []), prompt], { cwd: fixture.workspace, env, windowsHide: true, timeout: 55_000 });
      result.child.stdin?.end();
      const { stdout, stderr } = await result;
      const messages = stdout.trim().split(/\r?\n/).flatMap(line => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
      // The Windows CLI can exit before flushing its NDJSON to a pipe. Each
      // mode has a separate fixture database with just one native session.
      let sessionId = messages.find(message => message.sessionID)?.sessionID;
      if (!sessionId) {
        const database = new DatabaseSync(env.OPENCODE_DB!, { readOnly: true });
        try {
          sessionId = database.prepare('SELECT id FROM session_v2 LIMIT 1').get()?.id;
        } finally {
          database.close();
        }
      }
      expect(sessionId, stdout + stderr.slice(-2000)).toMatch(/^ses_/);
      expect(readLastChatReply(env.OPENCODE_DB!, String(sessionId), turnStarted)?.[1].parts)
        .toEqual(expect.arrayContaining([expect.objectContaining({ type: 'text', text: 'Acknowledged.' })]));
      // The follow-up wire assertions verify the native assistant reply.
      const output = messages.find(message => message.type === 'text' && message.part?.text);
      if (output) appendSessionLogMessage({ sessionFilePath, role: 'assistant', content: output.part.text });
      return String(sessionId);
    }

    const regularId = await turn('normal', regularMarker);
    const privateId = await turn('incognito', privateMarker);
    expect(privateId).not.toEqual(regularId);
    expect(await turn('incognito', 'Continue this temporary conversation.', privateId)).toBe(privateId);
    expect(await turn('normal', 'Continue my original conversation.', regularId)).toBe(regularId);
    expect(requests).toHaveLength(4);
    for (const [index, call] of requests.entries()) {
      const text = JSON.stringify(call.messages);
      const names = call.tools.map(tool => tool.function.name);
      if (index >= 2) expect(text).toContain('Acknowledged.');
      if (index === 0 || index === 3) {
        expect(text).toContain(regularMarker);
        expect(text).toContain(memoryMarker);
        expect(text).not.toContain(privateMarker);
        expect(names).toEqual(expect.arrayContaining([expect.stringMatching(/memory_search$/), expect.stringMatching(/memory_get$/)]));
      } else {
        expect(text).toContain(privateMarker);
        expect(text).not.toContain(regularMarker);
        expect(text).not.toContain(memoryMarker);
        expect(names.filter(name => /memory_(?:search|get|write)$/.test(name))).toEqual([]);
      }
    }
    expect(await fs.readFile(regularFile, 'utf8')).not.toContain(privateMarker);
    expect(await fs.readFile(privateFile, 'utf8')).not.toContain(regularMarker);
    closePrivateSessions();
    await expect(fs.stat(privateFile)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    if (originalConfig === undefined) delete process.env.OPENCODE_CONFIG;
    else process.env.OPENCODE_CONFIG = originalConfig;
    closePrivateSessions();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await fs.rm(fixture.profile, { recursive: true, force: true, maxRetries: 3 });
  }
}, 230_000);
