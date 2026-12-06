// Loaded by the bundled OpenCode CLI. Keep this module self-contained.
type SessionClient = {
  session: {
    abort(input: { path: { id: string } }): Promise<unknown>;
  };
};

type SessionEvent = {
  type: string;
  properties?: {
    sessionID?: string;
    status?: { type: string; message?: string };
    part?: {
      id: string;
      type: string;
      tokens?: { total?: number; input: number; output: number; reasoning: number; cache?: { read: number; write: number } };
    };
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
  const budget = Number(process.env.OPENDESKMATE_BUILD_TOKEN_BUDGET) || 250_000;
  const counted = new Set<string>();
  let used = 0;
  let rootSession: string | undefined;
  let stopped = false;
  async function stop(sessionID: string, error: string) {
    if (stopped) return;
    stopped = true;
    const id = rootSession ?? sessionID;
    process.stdout.write(JSON.stringify({ type: 'error', sessionID: id, error }) + '\n');
    await client.session.abort({ path: { id } });
  }
  return {
    async 'chat.params'({ sessionID }: { sessionID: string }) {
      rootSession ??= sessionID;
      if (build && used >= budget) {
        const error = `Build paused after ${used.toLocaleString('en-US')} tokens excluding cache reads. The per-run limit is ${budget.toLocaleString('en-US')}. Review the changes, then send a follow-up to continue.`;
        // Don't await the abort inside the request it is cancelling.
        void stop(sessionID, error).catch(() => {});
        throw new Error(error);
      }
    },

    async event({ event }: { event: SessionEvent }) {
      if (build && event.type === 'message.part.updated') {
        const part = event.properties?.part;
        if (part?.type === 'step-finish' && part.tokens && !counted.has(part.id)) {
          counted.add(part.id);
          const t = part.tokens;
          // OpenCode separates fresh input, cache reads/writes and reasoning.
          // Only the per-run pause excludes reads. Keep usage events intact.
          const fresh = (t.input || 0) + (t.output || 0) + (t.reasoning || 0) + (t.cache?.write || 0);
          used += Math.max(fresh, (t.total || 0) - (t.cache?.read || 0));
        }
      }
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
