import { afterEach, expect, it, vi } from 'vitest';
import type { TaskManager } from '@main/opencode/task-manager';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const env = vi.hoisted(() => ({
  stores: new Map<string, Record<string, unknown>>(),
  telegram: vi.fn(),
  start: vi.fn(),
  run: vi.fn<TaskManager['startTask']>(),
  inspectSession: vi.fn(() => ({ healthy: true })),
  logDirectory: '',
  token: '123:example',
  privatePrompt: 'Use the private warehouse spreadsheet in my desktop session',
}));

// Keep only serialized data across module resets, as on a desktop restart.
vi.mock('electron-store', () => ({
  default: class {
    private readonly data: Record<string, unknown>;
    constructor({ name, defaults }: { name: string; defaults?: Record<string, unknown> }) {
      this.data = env.stores.get(name) ?? { ...defaults };
      env.stores.set(name, this.data);
    }
    get(key: string) {
      return structuredClone(this.data[key]);
    }
    set(key: string, value: unknown) {
      this.data[key] = JSON.parse(JSON.stringify(value));
    }
  },
}));
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));
vi.mock('module', () => ({
  createRequire: () => () => ({
    Bot: class {
      token = env.token;
      api = { getMe: async () => ({ id: 123, username: 'bot' }) };
      on(_event: unknown, handler: (update: unknown) => void) {
        env.telegram.mockImplementation(handler);
      }
      catch() {}
      async start() {}
      async stop() {}
    },
  }),
}));
vi.mock('@main/store/secureStorage', () => ({
  getApiKey: async () => 'fake-api-key',
  getGatewayConnectorSecret: async () => env.token,
  getTelegramToken: async () => env.token,
}));
vi.mock('@main/store/agents', () => ({
  getDefaultAgentId: () => 'owner',
  getAgent: (id: string) => ({ id }),
  listAgents: () => [{ id: 'owner' }],
  normalizeAgentIdForStore: (id?: string) => id ?? 'owner',
}));
vi.mock('@main/store/gatewayBindings', () => ({ listGatewayBindings: () => [] }));
vi.mock('@main/store/gatewayConfig', () => ({
  getGatewayConfig: () => ({ recordConnectorDiscovery: false }),
}));
vi.mock('@main/store/telegramConfig', () => ({}));
vi.mock('@main/services/discord-connector', () => ({}));
vi.mock('@main/services/connector-bridge-runtime', () => ({}));
vi.mock('@main/services/user-presence', () => ({ getUserPresenceState: () => ({ active: false }) }));
vi.mock('@main/services/typing-indicator', () => ({ startTypingIndicator: () => () => {} }));
vi.mock('@main/runtime/agent-engine', () => ({
  startAgentEngineTask: env.start,
  getAgentEngineSessionId: () => null,
  hasActiveAgentEngineTask: () => false,
}));
// Keep native intake, routing, task dispatch, history, completion and delivery real.
vi.mock('@main/opencode/task-manager', () => ({ getTaskManager: () => ({ startTask: env.run }) }));
vi.mock('@main/opencode/session-integrity', () => ({
  inspectOpenCodeSessionIntegrity: env.inspectSession,
  prepareRunnerSession: () => {},
}));
vi.mock('@main/permission-api', () => ({ clearTaskFilePermissionPolicy: () => {} }));
vi.mock('@main/node-tools-api', () => ({ startNodeToolsApiServer: () => {} }));
vi.mock('@main/store/subagentRegistry', () => ({}));
vi.mock('@main/services/summarizer', () => ({ generateTaskSummary: async () => 'Telegram' }));
vi.mock('@main/store/appSettings', () => ({
  getDebugMode: () => false,
  getAgentSpeedMode: () => 'fast',
  getOllamaConfig: () => undefined,
}));
vi.mock('@main/store/tokenUsage', () => ({ addTurnLog: () => {}, updateTurnUsage: () => {} }));
vi.mock('@main/permissions/policy-engine', () => ({}));
vi.mock('@main/permissions/policy-store', () => ({}));
vi.mock('@main/services/agent-context', () => ({
  getAgentContext: (agentId: string) => ({ agentId, agent: { id: agentId } }),
  resolveSelectedModelForAgent: () => ({ provider: 'openai', model: 'gpt-4o' }),
  resolveSelectedModelForTask: () => ({ provider: 'openai', model: 'gpt-4o' }),
  composeAgentSystemPromptAppend: (args: { requestSystemPromptAppend: string }) =>
    args.requestSystemPromptAppend,
}));
vi.mock('@main/services/memory', () => ({
  initSessionLog: (_agentId: string, taskId: string) => join(env.logDirectory, taskId + '.jsonl'),
  buildMemoryPrompt: () => env.privatePrompt,
}));
vi.mock('@main/services/ollama-runtime', () => ({ assertOllamaReadyForAgent: async () => {} }));
vi.mock('@main/opencode/config-generator', () => ({
  normalizeOllamaToolMode: () => 'none',
  getSkillsPath: () => '',
  buildOpenCodeSystemPrompt: (args: { systemPromptAppend: string }) => args.systemPromptAppend,
}));
vi.mock('@main/opencode/custom-mcp-registry', () => ({ getCustomMcpRegistryPath: () => '' }));
vi.mock('@main/opencode/runner-storage', () => ({ isPlan: () => false }));
vi.mock('@main/services/context/model-registry', () => ({
  getModelEntry: () => ({
    fullId: 'openai/gpt-4o',
    defaultMaxOutputTokens: 4096,
    contextLimitTokens: 128000,
  }),
}));
vi.mock('@main/services/user-skills', () => ({
  ensureUserSkillsWatcher: () => {},
  buildUserSkillsPromptBundle: () => ({ prompt: '', selectedSkillIds: [] }),
}));
vi.mock('@main/services/toolsets', () => ({
  resolveToolDiscoveryRuntimeMetadata: () => ({ mode: 'direct' }),
  resolveRuntimeToolsetIds: () => [],
  preEnableDeferredToolsetsForPrompt: async () => ({}),
}));
vi.mock('@main/hooks/hook-runner', () => ({ runRuntimeHooks: async () => ({ ok: true }) }));
vi.mock('@main/runtime/post-task-learning', () => ({ schedulePostTaskLearning: () => {} }));

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  env.stores.clear();
  if (env.logDirectory) {
    for (const file of readdirSync(env.logDirectory)) unlinkSync(join(env.logDirectory, file));
    rmdirSync(env.logDirectory);
    env.logDirectory = '';
  }
});

async function openTelegram() {
  const store = await import('@main/store/gatewayConnectorExtensions');
  const { startTelegramConnector, stopTelegramConnector } = await import('@main/services/telegram-connector');
  const config = store.getGatewayConnectorExtensionConfig('telegram');
  const runtimeKey = store.getGatewayConnectorRuntimeKey('telegram', config.instanceId);
  const status = await startTelegramConnector({
    runtimeKey,
    token: env.token,
    config: {
      enabled: true,
      agentId: 'owner',
      allowDms: true,
      dmPolicy: 'pairing',
      dmAllowlist: ['89'],
      channelAllowlist: [],
      groupAllowlist: [],
      requireMention: true,
      commandPrefix: '/desk',
    },
  });
  expect(status.running).toBe(true);
  return () => stopTelegramConnector({ runtimeKey });
}

it('matches a plain DM and an older explicit Telegram reply to the right scheduled reports after restart', async () => {
  vi.resetModules();
  const bot = { id: 123, is_bot: true, username: 'bot' };
  const chat = { type: 'private', id: 89 };
  const monday = 'Warehouse report for Monday shows 47 pending orders';
  const tuesday = 'Warehouse report for Tuesday shows 32 pending orders';
  const sent: { message_id: number; date: number; from: typeof bot; chat: typeof chat; text: string }[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/sendChatAction')) return Response.json({ ok: true, result: true });
    expect(url).toBe('https://api.telegram.org/bot123:example/sendMessage');
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe('89');
    const result = {
      message_id: 500 + sent.length,
      date: Math.floor(Date.now() / 1000),
      from: bot,
      chat,
      text: body.text,
    };
    sent.push(result);
    return Response.json({ ok: true, result });
  });
  vi.stubGlobal('fetch', fetch);
  const store = await import('@main/store/gatewayConnectorExtensions');
  store.setGatewayConnectorExtensionConfig({
    id: 'telegram',
    enabled: true,
    agentId: 'owner',
    allowedUserIds: ['89'],
    accessPolicyMode: 'allowlist',
  });
  const config = store.getGatewayConnectorExtensionConfig('telegram');
  const { scheduleMessage, runDueMessages, messagingFingerprint, listMessagingSchedules } = await import(
    '@main/services/messaging-schedules'
  );
  const due = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(due - 10_000);
  const fingerprint = await messagingFingerprint(config);
  const recipient = { kind: 'dm' as const, id: '89', name: 'Owner' };
  scheduleMessage(config, 'owner', recipient, new Date(due - 5000).toISOString(), monday, fingerprint);
  scheduleMessage(config, 'owner', recipient, new Date(due).toISOString(), tuesday, fingerprint);
  const history = await import('@main/store/taskHistory');
  for (const job of listMessagingSchedules()) {
    history.saveTask({
      id: 'messaging-schedule-' + job.id,
      prompt: env.privatePrompt,
      agentId: 'owner',
      status: 'completed',
      createdAt: new Date().toISOString(),
      messages: [],
    });
  }
  history.flushPendingTasks();
  clock.mockReturnValue(due - 5000);
  await runDueMessages();
  clock.mockRestore();
  await runDueMessages();
  expect(listMessagingSchedules().map((job) => job.status)).toEqual(['sent', 'sent']);
  expect(sent.map((message) => message.text)).toEqual([monday, tuesday]);

  vi.resetModules();
  const { withMessagingReply } = await import('@main/services/messaging-reply-context');
  const restarted = await import('@main/store/taskHistory');
  const stop = await openTelegram();
  env.start.mockImplementation(({ taskId, prompt }: { taskId: string; prompt: string }) => {
    const timestamp = new Date().toISOString();
    restarted.saveTask({
      id: taskId,
      prompt,
      agentId: 'owner',
      status: 'completed',
      createdAt: timestamp,
      messages: [{ id: 'answer', type: 'assistant', content: 'Follow up complete', timestamp }],
    });
    return { completion: Promise.resolve({ status: 'success' }) };
  });
  const date = Math.ceil(Date.now() / 1000);
  const code = 'a1234567890123456789';
  let nextMessageId = 502;
  const reply = vi.fn(async (text: string) => ({ from: bot, chat, message_id: nextMessageId++, date, text }));
  async function receive(text: string, parent?: (typeof sent)[number]) {
    const i = env.start.mock.calls.length;
    env.telegram({
      from: { id: 89 },
      chat,
      me: bot,
      reply,
      message: {
        message_id: nextMessageId++,
        date: date + 1 + i * 2,
        chat,
        text,
        ...(parent && { reply_to_message: parent }),
      },
    });
    await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(i + 1));
    const [input, options] = env.start.mock.calls[i];
    expect(input.prompt).toBe(text);
    expect(input.sessionId).toBeUndefined();
    expect(options.source).toBe('gateway');
    const modelInput = [
      input.systemPromptAppend,
      withMessagingReply(input.prompt, options.messagingReply),
    ].join('\n');
    for (const privateValue of [env.token, env.privatePrompt, code]) {
      expect(modelInput).not.toContain(privateValue);
    }
    return { context: options.messagingReply, modelInput };
  }
  try {
    // A reply to a permission request must neither expose its code nor consume a pending report.
    const decision = await receive('What is this?', {
      ...sent[0],
      message_id: 499,
      text: '/approve ' + code,
    });
    expect(decision.context).toBeUndefined();
    const plain = await receive('Which orders are urgent?');
    expect(plain.context).toMatchObject({ match: 'recent', text: tuesday });
    expect(plain.modelInput).toContain(tuesday);
    expect(plain.modelInput).not.toContain(monday);
    const quoted = await receive('What day was this report for?', sent[0]);
    // The stored timestamp requires an exact match beyond Telegram's quoted-text fallback.
    expect(quoted.context).toMatchObject({ match: 'quoted', text: monday, sentAt: expect.any(Number) });
    expect(quoted.modelInput).toContain(monday);
    expect(quoted.modelInput).not.toContain(tuesday);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/sendMessage'))).toHaveLength(2);
  } finally {
    restarted.flushPendingTasks();
    await stop();
  }
});

it.each(['missing', 'unhealthy'])(
  'continues plain Telegram DMs across restart when the native session is %s',
  async (failure) => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw Error('Unexpected network request');
      }),
    );
    env.logDirectory = mkdtempSync(join(tmpdir(), 'odm-telegram-'));
    const store = await import('@main/store/gatewayConnectorExtensions');
    store.setGatewayConnectorExtensionConfig({
      id: 'telegram',
      enabled: true,
      agentId: 'owner',
      allowedUserIds: ['89'],
      accessPolicyMode: 'allowlist',
    });
    env.run.mockImplementation(async (id, config) => ({
      id,
      prompt: config.prompt,
      agentId: config.agentId,
      sessionId: config.sessionId,
      status: 'running',
      createdAt: new Date().toISOString(),
      messages: [],
    }));
    async function boot() {
      const { dispatchTask } = await import('@main/runtime/task-orchestrator');
      env.start.mockImplementation(dispatchTask);
      const history = await import('@main/store/taskHistory');
      const sessions = await import('@main/store/gatewaySessions');
      const { hasMessagingRecipient } = await import('@main/services/messaging-permissions');
      const stop = await openTelegram();
      return { history, sessions, hasMessagingRecipient, stop };
    }
    const chat = { type: 'private', id: 89 };
    const reply = vi.fn(async (text: string) => ({ chat, text }));
    const sessionId = 'ses_telegram_native';
    const prompts = ['Remember my parcel is blue.', 'What colour is it?', 'What did you just say?'];
    const answers = ['I will remember the blue parcel', 'The parcel is blue', 'I said the parcel is blue'];
    let app = await boot();
    function receive(i: number, text = prompts[i]) {
      env.telegram({
        from: { id: 89 },
        chat,
        me: { id: 123, is_bot: true, username: 'bot' },
        reply,
        message: { message_id: 620 + i, date: Math.floor(Date.now() / 1000), chat, text },
      });
    }
    async function turn(i: number) {
      receive(i);
      await vi.waitFor(() => expect(env.start).toHaveBeenCalledTimes(i + 1));
      const dispatch = await env.start.mock.results[i].value;
      expect(env.run).toHaveBeenCalledTimes(i + 1);
      const [taskId, config, callbacks] = env.run.mock.calls[i];
      expect(app.hasMessagingRecipient(taskId)).toBe(true);
      expect(config.prompt).toBe(prompts[i]);
      expect(config.systemPromptAppend).not.toContain(env.privatePrompt);
      const nativeSession = i === 2 ? 'ses_recovered' : sessionId;
      callbacks.onMessage({
        type: 'text',
        sessionID: nativeSession,
        part: {
          type: 'text',
          sessionID: nativeSession,
          messageID: String(i),
          id: 'part-' + i,
          text: answers[i],
        },
      });
      callbacks.onComplete({ status: 'success', sessionId: nativeSession });
      await dispatch.completion;
      expect(app.history.getTask(taskId)?.messages.at(-1)?.content).toBe(answers[i]);
      await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(i + 1));
      expect(reply.mock.calls[i][0]).toBe(answers[i]);
      expect(app.hasMessagingRecipient(taskId)).toBe(false);
      return config;
    }
    try {
      const first = await turn(0);
      expect(first.sessionId).toBeUndefined();
      const taskId = first.taskId!;
      expect(app.sessions.getGatewaySessionByTaskId(taskId)).toMatchObject({ sessionId, peerId: '89' });
      app.history.flushPendingTasks();
      await app.stop();
      vi.resetModules();
      app = await boot();
      receive(0); // Telegram may redeliver the previous update when the bot restarts.
      const next = await turn(1);
      expect(next).toMatchObject({ taskId, sessionId });
      expect(env.start.mock.calls[1][1].continueMessagingTask).toBe(true);
      expect(next.resumeSystemPromptAppend).not.toContain(answers[0]);

      // Keep the local transcript, but make the native conversation unavailable.
      if (failure === 'missing') {
        const session = app.sessions.getGatewaySessionByTaskId(taskId)!;
        app.sessions.upsertGatewaySession({ ...session, sessionId: undefined });
        app.history.saveTask({
          ...app.history.getTask(taskId, 'owner')!,
          sessionId: undefined,
          result: undefined,
        });
      } else {
        env.inspectSession.mockReturnValueOnce({ healthy: false });
      }
      const recovered = await turn(2);
      expect(recovered.taskId).toBe(taskId);
      expect(recovered.sessionId).toBeUndefined();
      expect(env.start.mock.calls[2][1].continueMessagingTask).toBe(true);
      for (const text of [prompts[0], answers[0], prompts[1], answers[1]]) {
        expect(recovered.systemPromptAppend?.split(text)).toHaveLength(2);
      }
      expect(app.sessions.getGatewaySessionByTaskId(taskId)?.sessionId).toBe('ses_recovered');
      const tasks = app.history.getTasks('owner');
      expect(tasks).toHaveLength(1);
      expect(tasks[0].messages.map((message) => message.content)).toEqual(
        prompts.flatMap((prompt, i) => [prompt, answers[i]]),
      );

      // A follow-up without an answer must not resend a prior turn's result.
      receive(3, 'Where is it now?');
      await vi.waitFor(() => expect(env.start).toHaveBeenCalledTimes(4));
      const dispatch = await env.start.mock.results[3].value;
      const [id, config, callbacks] = env.run.mock.calls[3];
      expect(id).toBe(taskId);
      expect(config.sessionId).toBe('ses_recovered');
      callbacks.onComplete({ status: 'error', sessionId: config.sessionId, error: 'Test failure' });
      await dispatch.completion;
      await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(4));
      expect(reply.mock.calls[3][0]).toMatch(/error/i);
      expect(reply.mock.calls[3][0]).not.toContain(answers[2]);

      // Continuing a remote conversation privately on the PC must detach the remote
      // account, even if the native session and most recent prompt are identical.
      const { resumeTaskSession } = await import('@main/runtime/task-orchestrator');
      const local = await resumeTaskSession('ses_recovered', 'Where is it now?', taskId, 'owner');
      expect(app.sessions.getGatewaySessionByTaskId(taskId)).toBeUndefined();
      const localCallbacks = env.run.mock.calls[4][2];
      localCallbacks.onMessage({
        type: 'text',
        sessionID: 'ses_recovered',
        part: {
          type: 'text',
          sessionID: 'ses_recovered',
          messageID: 'private',
          id: 'private',
          text: env.privatePrompt,
        },
      });
      localCallbacks.onComplete({ status: 'success', sessionId: 'ses_recovered' });
      await local.completion;
      receive(4, 'Hello again');
      await vi.waitFor(() => expect(env.start).toHaveBeenCalledTimes(5));
      const remote = await env.start.mock.results[4].value;
      const [newId, newConfig, newCallbacks] = env.run.mock.calls[5];
      expect(newId).not.toBe(taskId);
      expect(newConfig.sessionId).toBeUndefined();
      expect(newConfig.systemPromptAppend).not.toContain(env.privatePrompt);
      newCallbacks.onComplete({ status: 'interrupted' });
      await remote.completion;
      await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(5));
    } finally {
      app.history.flushPendingTasks();
      await app.stop();
    }
  },
);
