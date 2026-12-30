// Loaded by the OpenCode 2.5.1 plugin host. Its runtime SDK is embedded in the binary.
// @ts-expect-error The package is resolved by the standalone OpenCode host.
import { Plugin } from '@opencode/plugin';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import guards from './request-guards';
import budget from './build-budget-transport';
import checkpoint from './checkpoint-plugin';
import { assertWebProjectAccess, checkWebTool, webToolEnabled } from './web-tools';

type Wire = Record<string, any>;
const name = (tool: string) => tool === 'shell' ? 'bash' : tool;
function args(input: Wire) {
  return input?.path && !input.filePath ? { ...input, filePath: input.path } : input;
}
function partId(id: string) {
  return 'prt_' + createHash('sha256').update(id).digest('hex').slice(0, 24);
}

export default Plugin.define({
  id: 'opendeskmate.harness',
  setup: async (ctx: Wire) => {
    const build = process.env.OPENDESKMATE_BUILD_REQUEST === '1';
    const directory = ctx.location.directory;
    const web = process.env.OPENDESKMATE_WEB_POLICY ? JSON.parse(process.env.OPENDESKMATE_WEB_POLICY) : undefined;
    const limits = new Map<string, any>();
    const originals = new Map<string, any>();
    const client = { session: {
      abort: async ({ path }: Wire) => ctx.session.interrupt({ sessionID: path.id }),
      message: async ({ path }: Wire) => ({ data: originals.get(path.messageID) }),
      prompt: async ({ path, body }: Wire) => {
        await ctx.session.prompt({ sessionID: path.id, id: body.messageID, text: body.parts[0].text,
          delivery: 'steer', resume: false });
        return { data: true };
      },
    }};
    const checks = await guards({ client, directory });
    const files = build ? await checkpoint({ directory }) : undefined;
    const transport = build ? await budget() : undefined;
    // v2 starts MCP servers asynchronously. Wait once for the configured
    // local tools before OpenCode takes the first model's tool snapshot.
    const config = JSON.parse(readFileSync(process.env.OPENCODE_CONFIG!, 'utf8'));
    const effectiveTools = config.agent?.[config.default_agent || 'accomplish']?.tools;
    const permitted = (id: string) => !web || webToolEnabled(web, id, effectiveTools);
    const local = new Set(Object.keys(config.mcp ?? {}).filter(key => {
      const server = config.mcp[key];
      return server.enabled !== false && (server.type === 'local' || (web?.root && key === 'project'));
    }));
    let ready: Promise<void> | undefined;
    async function waitForTools() {
      const deadline = Date.now() + 15000;
      while (local.size && Date.now() < deadline) {
        const { data } = await ctx.mcp.list({});
        // Connected precedes the tool registry update. Wait for both events.
        const tools = await ctx.tool.list();
        for (const { name, status } of data) {
          if (status.status === 'connected') {
            if (tools.some((tool: Wire) => tool.id.startsWith(name + '_'))) local.delete(name);
          } else if (status.status !== 'pending') local.delete(name);
        }
        if (local.size) await new Promise(resolve => setTimeout(resolve, 75));
      }
    }
    // Await registration at prompt admission, before tool discovery and
    // model resolution start concurrently.
    await ctx.session.hook('prompt', () => ready ??= waitForTools());
    await ctx.session.hook('experimental.model.resolve', () => ready ??= waitForTools());
    let stopped = false;
    if (transport) {
      await ctx.provider.transform((editor: Wire) => {
        editor.update('openai', (provider: Wire) => {
          provider.settings = { ...provider.settings, transport: 'http' };
        });
      });
      await ctx.model.transform((editor: Wire) => {
        for (const model of editor.list()) limits.set(model.providerID + '/' + model.id, model.limit);
      });
      await ctx.session.hook('http.request', async (event: Wire) => {
        // Never allow native dispatch on an exception or an unrecognized endpoint.
        const denied = Response.json({ error: { message: 'Build request was held.' } }, { status: 403 });
        event.response = denied;
        if (stopped) return;
        try {
          const { providerID, id } = event.model;
          event.response = await transport.guardedFetch(event.request, { providerID, limit: limits.get(providerID + '/' + id) });
        } catch (cause) {
          stopped = true;
          const detail = cause instanceof Error && cause.message.startsWith('Build paused') ? cause.message : 'Build transport failed.';
          event.response = Response.json({ error: { message: detail }, buildNoRequestsDispatched:
            (globalThis as Record<symbol, unknown>)[Symbol.for('opendeskmate.build-budget-request-sent')] !== true }, { status: 403 });
        }
      });
      await ctx.session.hook('experimental.ws.handshake', (event: Wire) => {
        event.url = 'wss://127.0.0.1:0';
        event.headers = {};
      });
      await ctx.session.hook('retry', (event: Wire) => {
        if (stopped || event.attempt > 2 || event.decision.delay > 60000) event.decision = { retry: false };
      });
    }
    await ctx.tool.transform((editor: Wire) => {
      for (const { id } of editor.list()) {
        if (!permitted(id) || /^(?:automation_|opencode_|execute$|subagent$|question$)/.test(id)) editor.remove(id);
      }
    });
    await ctx.tool.hook('execute.before', async (event: Wire) => {
      if (web) {
        if (!permitted(event.tool)) throw Error('This tool is unavailable to this device.');
        // The standalone Harness Lab fixture has no device. Real Web runs
        // always mark their policy live, including retries and continuations.
        if (web.root && web.live) await assertWebProjectAccess();
        checkWebTool(web, event.tool, event.input, directory);
      }
      const input = { sessionID: event.sessionID, callID: event.id, tool: name(event.tool) };
      const options = { args: args(event.input) };
      await checks['tool.execute.before'](input, options);
      await files?.['tool.execute.before']?.(input, options);
      if (event.tool === 'read' && options.args.limit) event.input.limit = options.args.limit;
    });
    await ctx.tool.hook('execute.after', async (event: Wire) => {
      const input = { sessionID: event.sessionID, callID: event.id, tool: name(event.tool) };
      const result = event.result;
      const text = result?.content?.map((p: Wire) => p.text ?? '').join('\n') ?? event.error?.message ?? '';
      const metadata = { ...result?.metadata, exit: result?.output?.exitCode ?? result?.output?.exit ?? result?.metadata?.exit };
      const value = { output: text, metadata, isError: event.status === 'error' };
      await files?.['tool.execute.after']?.(input, value);
      await checks['tool.execute.after'](input, value);
      if (result && text !== value.output) result.content = [{ type: 'text', text: value.output }];
      await checks.event({ event: { type: 'message.part.updated', properties: { part: {
        ...input, type: 'tool', id: partId(event.id), state: { status: event.status, input: args(event.input), metadata,
          output: value.output, error: event.error?.message },
      } } } });
    });
    await ctx.session.hook('context', async (event: Wire) => {
      const sessionID = event.sessionID;
      try {
        await checks['chat.params']({ sessionID });
        // The v2 host can append its synthetic execute tool after discovery.
        // Strip it from the per-request catalogue too, including on resumes.
        if (web) {
          for (const id of Object.keys(event.tools)) {
            if (!permitted(id)) delete event.tools[id];
          }
        }
        if (!build) return;
        for (const [toolID, tool] of Object.entries(event.tools)) {
          await checks['tool.definition']({ toolID: name(toolID) }, tool as { description: string });
        }
        const messages: any[] = [];
        const calls = new Map<string, Wire>();
        const outputs: Array<() => void> = [];
        for (const message of event.messages) {
          const index = messages.length;
          const parts: Wire[] = [];
          if (message.role !== 'tool') messages.push({ info: { sessionID, id: message.id, role: message.role }, parts });
          for (const part of message.content) {
            if (part.type === 'tool-call') calls.set(part.id, { index, input: args(part.input) });
            if (part.type !== 'tool-result') continue;
            const call = calls.get(part.id);
            if (!call) continue;
            const owner = messages[call.index];
            const position = owner.parts.length;
            const failed = part.result.type === 'error';
            const content = part.result.type === 'content' && Array.isArray(part.result.value) ? part.result.value : undefined;
            const output = failed ? part.result.value?.error?.message : content
              ? content.filter((item: Wire) => item.type === 'text').map((item: Wire) => item.text).join('\n')
              : part.result.value;
            const exit = part.name === 'shell' && content?.at(-1)?.text?.match(/^Exit code: (-?\d+)$/);
            owner.parts.push({ type: 'tool', id: partId(part.id), callID: part.id, tool: name(part.name),
              state: { input: call.input, metadata: exit ? { exit: Number(exit[1]) } : {}, status: failed ? 'error' : 'completed', ...(failed ? { error: output } :
                { output: typeof output === 'string' ? output : JSON.stringify(output) }) } });
            if (!failed && typeof output === 'string') outputs.push(() => {
              const next = messages[call.index].parts[position]?.state?.output;
              if (next !== undefined && next !== output) {
                if (content) part.result.value = [{ type: 'text', text: next }, ...content.filter((item: Wire) => item.type !== 'text')];
                else part.result.value = next;
              }
            });
          }
        }
        originals.clear();
        for (const message of messages) if (message.info.id) originals.set(message.info.id, structuredClone(message));
        await checks['experimental.chat.messages.transform']({}, { messages });
        for (const apply of outputs) apply();
        const system: string[] = [];
        await checks['experimental.chat.system.transform']({ sessionID }, { system });
        event.system.push(...system.map(text => ({ type: 'text', text })));
      } catch (error) {
        stopped = true;
        throw error;
      }
    });
    // The CLI refuses --agent odm-guarded if plugin initialization fails.
    await ctx.agent.transform((editor: Wire) => {
      const source = config.agent?.[config.default_agent || 'accomplish'];
      editor.update('odm-guarded', (agent: Wire) => {
        if (source?.prompt) agent.system = source.prompt;
        for (const [action, rule] of Object.entries(source?.permission ?? {})) {
          for (const [resource, effect] of Object.entries(typeof rule === 'string' ? { '*': rule } : rule as Wire)) {
            agent.permissions.push({ action: action === 'bash' ? 'shell' : action, resource, effect });
          }
        }
        for (const [tool, enabled] of Object.entries(source?.tools ?? {})) {
          agent.permissions.push({ action: tool === 'bash' ? 'shell' : tool, resource: '*', effect: enabled ? 'allow' : 'deny' });
        }
        for (const action of ['execute', 'subagent', 'question']) agent.permissions.push({ action, resource: '*', effect: 'deny' });
      });
    });
  },
});
