// Loaded by the bundled OpenCode CLI. Keep this module self-contained.
import fs from 'node:fs';
import path from 'node:path';

type PromptOptions = { agent?: string; model?: { providerID: string; modelID: string }; variant?: string; tools?: Record<string, boolean> };
type SessionClient = {
  session: {
    abort(input: { path: { id: string } }): Promise<unknown>;
    prompt?(input: { path: { id: string }; body: PromptOptions & { noReply: true; messageID: string; parts: { type: 'text'; text: string }[] } }): Promise<{ data?: unknown; error?: unknown }>;
  };
};

type SessionEvent = {
  type: string;
  properties?: {
    sessionID?: string;
    status?: { type: string; message?: string };
  };
};

type ModelMessage = {
  info: { role: string };
  parts: Array<{ type: string; tool?: string; state?: { status: string; output?: string } }>;
};

// OpenCode's numbered file format is useful in the UI, but sending every
// prefix again on each model call is expensive. Only unwrap consecutive,
// complete ranges. Preserve indentation, footer, and any external reminders.
function compactRead(output: string): string {
  const header = /^<path>[^\r\n]+<\/path>\n<type>file<\/type>\n<content>\n/.exec(output);
  if (!header) return output;
  const end = output.indexOf('\n\n(', header[0].length);
  if (end < 0 || !/^\n\n\((?:Showing lines |End of file - total )[^\n]+\)\n<\/content>/.test(output.slice(end))) {
    return output;
  }
  const body = output.slice(header[0].length, end);
  if (/\r|<\/?(?:content|system-reminder)\b/i.test(body)) return output;
  const lines = body.split('\n');
  if (lines.length < 16) return output;
  const start = Number(lines[0].split(':', 1)[0]);
  if (!Number.isSafeInteger(start) || start < 1) return output;
  for (let i = 0; i < lines.length; i++) {
    const prefix = `${start + i}: `;
    if (!lines[i].startsWith(prefix)) return output;
    lines[i] = lines[i].slice(prefix.length);
  }
  const range = `[Lines ${start}-${start + lines.length - 1}, no prefixes]\n`;
  return header[0] + range + lines.join('\n') + output.slice(end);
}

function compactResult(tool: string, output: string, previousTurn: boolean): string {
  if (/AGENTS\.md<\/path>/i.test(output.slice(0, 512))) return output;
  if (previousTurn && output.length > 2048) {
    const end = tool === 'read' ? output.lastIndexOf('</content>') : -1;
    if (end < 0 || end >= 2048) {
      const suffix = end >= 0 ? output.slice(end) : '';
      return output.slice(0, 512) + '\n[Earlier result shortened. Read the relevant range or fetch the source again if needed.]\n' + suffix;
    }
  }
  return tool === 'read' ? compactRead(output) : output;
}

export default async function requestGuards({ client }: { client: SessionClient }) {
  const build = process.env.OPENDESKMATE_BUILD_REQUEST === '1';
  const corrections = build ? process.env.OPENDESKMATE_BUILD_STEERING_DIR : undefined;
  let included: string[] = corrections ? JSON.parse(process.env.OPENDESKMATE_BUILD_STEERING_INCLUDED || '[]') : [];
  let delivering: Promise<void> | undefined;
  let rootSession: string | undefined;
  let promptOptions: PromptOptions = {};
  let stopped = false;
  async function stop(sessionID: string, error: string, buildNoRequestsDispatched?: boolean) {
    if (stopped) return;
    stopped = true;
    const id = rootSession ?? sessionID;
    process.stdout.write(JSON.stringify({ type: 'error', sessionID: id, error, buildNoRequestsDispatched }) + '\n');
    await client.session.abort({ path: { id } });
  }
  return {
    async 'chat.params'({ sessionID, message }: { sessionID: string; message?: PromptOptions }) {
      rootSession ??= sessionID;
      if (message && sessionID === rootSession) {
        promptOptions = { model: message.model, agent: message.agent, variant: message.variant, tools: message.tools };
      }
      if (corrections && included.length) {
        for (const id of included) if (/^msg_[0-9a-f]+$/.test(id)) fs.rmSync(path.join(corrections, id + '.json'), { force: true });
        included = [];
      }
      if (build && !(globalThis as Record<symbol, unknown>)[Symbol.for('opendeskmate.build-budget-transport')]) {
        const error = 'Build paused before sending a model request. The token limit could not be verified.';
        const sent = (globalThis as Record<symbol, unknown>)[Symbol.for('opendeskmate.build-budget-request-sent')];
        void stop(sessionID, error, sent !== true).catch(() => {});
        throw new Error(error);
      }
    },

    async event({ event }: { event: SessionEvent }) {
      if (event.type !== 'session.status') return;
      const { sessionID, status } = event.properties || {};
      if (!sessionID || status?.type !== 'retry') return;
      // Temporary rate limits also return HTTP 429. Only stop for explicit plan/billing errors.
      if (!/token plan usage limit reached|insufficient_quota|exceeded your current quota|insufficient (?:credits|balance)/i.test(status.message || '')) return;
      const error = 'The model provider reported an exhausted usage quota. Continue after the quota resets or select another model.';
      await stop(sessionID, error);
    },

    async 'tool.execute.before'({ tool }: { tool: string }, { args }: { args: { limit?: number } }) {
      if (build && tool === 'read' && args.limit == null) args.limit = 100;
    },

    async 'tool.execute.after'({ sessionID }: { sessionID: string }) {
      if (!corrections || !rootSession || sessionID !== rootSession || !fs.existsSync(corrections)) return;
      if (!delivering) delivering = (async () => {
        for (const name of fs.readdirSync(corrections).filter(name => /^msg_[0-9a-f]+\.json$/.test(name)).sort()) {
          const file = path.join(corrections, name);
          const { id, text } = JSON.parse(fs.readFileSync(file, 'utf8'));
          // noReply appends an actual user turn to this session. The running loop
          // completes all outstanding tools before its next guarded provider call.
          const result = await client.session.prompt?.({ path: { id: sessionID },
            body: { ...promptOptions, noReply: true, messageID: id, parts: [{ type: 'text', text }] } });
          if (!result?.data || result.error) break;
          fs.rmSync(file, { force: true });
        }
      })().catch(() => { /* The desktop retains pending corrections for continuation. */ })
        .finally(() => { delivering = undefined; });
      await delivering;
    },

    async 'tool.definition'({ toolID }: { toolID: string }, tool: { description: string }) {
      if (!build) return;
      if (toolID === 'read') {
        tool.description = tool.description.replace('up to 2000 lines', 'up to 100 lines (Build overrides the schema default)')
          .replace(/Contents are returned with each line prefixed[^\n]+?For directories,/,
            'Files use a line range with unprefixed text or individual "line: " prefixes. For directories,');
      } else if (toolID === 'edit') {
        tool.description = tool.description.replace(/- When editing text from Read tool output[^\n]+/,
          '- Match indentation exactly. Exclude the range header or numbered prefixes from edits.');
      }
    },

    async 'experimental.chat.messages.transform'(_: unknown, { messages }: { messages: ModelMessage[] }) {
      if (!build) return;
      // Use the same formatting on every step for prompt caching. Only omit
      // source text from older turns. Stored history keeps the original format.
      let previousTurn = false;
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message.info.role === 'user') previousTurn = true;
        if (message.info.role !== 'assistant') continue;
        for (const [i, part] of message.parts.entries()) {
          if (part.type !== 'tool' || (part.tool !== 'read' && part.tool !== 'webfetch')) continue;
          const state = part.state;
          if (state?.status !== 'completed' || !state.output) continue;
          const output = compactResult(part.tool, state.output, previousTurn);
          if (output === state.output) continue;
          if (messages[index] === message) messages[index] = { ...message, parts: [...message.parts] };
          messages[index].parts[i] = { ...part, state: { ...state, output } };
        }
      }
    },
  };
}
