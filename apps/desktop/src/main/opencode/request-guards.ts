// Loaded by the bundled CLI alongside the evidence-placement helper.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { withRecentEvidence, type EvidenceEntry } from './evidence-placement';
import { activeSourcePaths } from './approved-source-files';

type PromptOptions = { agent?: string; model?: { providerID: string; modelID: string }; variant?: string; tools?: Record<string, boolean> };
type SessionClient = {
  session: {
    message?(input: { path: { id: string; messageID: string } }): Promise<{ data?: ModelMessage }>;
    abort(input: { path: { id: string } }): Promise<unknown>;
    prompt?(input: { path: { id: string }; body: PromptOptions & { noReply: true; messageID: string; parts: { type: 'text'; text: string }[] } }): Promise<{ data?: unknown; error?: unknown }>;
  };
};

type SessionEvent = {
  type: string;
  properties?: {
    sessionID?: string;
    status?: { type: string; message?: string; attempt?: number; next?: number };
  };
};

type ModelMessage = {
  info: { role: string; id?: string; sessionID?: string };
  parts: Array<{ type: string; id?: string; callID?: string; text?: string; tool?: string; state?: { status: string; output?: string; input?: { filePath?: string } } }>;
};

type EvidenceArgs = { reference?: string; offset?: number; limit?: number };
const evidenceTool = (name = '') => /^build[-_]runtime[-_]tools_get_prior_result$/.test(name);
const storedId = /^[a-zA-Z0-9_-]{1,128}$/;
const runtimeEvidence = /^build[-_]runtime[-_]tools_(get_runtime_logs|get_terminal_snapshot|run_quality_checks|get_git_summary)$/;

// Keep every value, including diagnostic text. Only repeated object keys are removed.
function compactRuntimeResult(message: ModelMessage, part: ModelMessage['parts'][number], raw: string): string {
  const reference = originalReference(message, part);
  if (!reference || raw.length < 1024) return raw;
  try {
    const result = JSON.parse(raw);
    if (!result || typeof result !== 'object' || Array.isArray(result) || result.originalResult) return raw;
    let replaced = false;
    for (const key of ['logs', 'activeEntries', 'checks', 'files']) {
      const entries = result[key];
      if (!Array.isArray(entries) || entries.length < 2 || !entries[0] || typeof entries[0] !== 'object') continue;
      const columns = Object.keys(entries[0]);
      if (!columns.length || !entries.every(row => row && typeof row === 'object' && !Array.isArray(row) &&
          Object.keys(row).length === columns.length && columns.every(field => Object.hasOwn(row, field)))) continue;
      result[key] = { columns, rows: entries.map(row => columns.map(field => row[field])) };
      replaced = true;
    }
    if (!replaced) return raw;
    result.originalResult = { tool: part.tool, call: part.callID ?? part.id, session: message.info.sessionID, reference };
    const projected = JSON.stringify(result);
    return Buffer.byteLength(projected) < Buffer.byteLength(raw) ? projected : raw;
  } catch { return raw; }
}

function originalReference(message: ModelMessage, part: ModelMessage['parts'][number]): string | undefined {
  const { id, sessionID } = message.info;
  if (!id || !sessionID || !part.id || !storedId.test(id) || !storedId.test(part.id) || !part.state?.output) return;
  const digest = createHash('sha256').update(JSON.stringify([sessionID, id, part.id, part.callID, part.tool, part.state.status]))
    .update(part.state.output).digest('hex');
  return id + '.' + part.id + '.' + digest;
}

async function retrieveOriginal(client: SessionClient, session: string, args: EvidenceArgs, scope?: Scope) {
  const [messageID, partID, digest, extra] = String(args.reference || '').split('.');
  if (!storedId.test(messageID) || !partID || !storedId.test(partID) || !/^[a-f0-9]{64}$/.test(digest) || extra !== undefined) {
    return { status: 'unavailable', reason: 'Invalid original result reference.' };
  }
  const message = (await client.session.message?.({ path: { id: session, messageID } }).catch(() => undefined))?.data;
  const part = message?.parts.find(p => p.type === 'tool' && p.id === partID &&
    (p.tool === 'read' || p.tool === 'webfetch' || runtimeEvidence.test(p.tool ?? '')));
  if (!message || message.info.id !== messageID || message.info.sessionID !== session || message.info.role !== 'assistant' ||
      !part?.state?.output || originalReference(message, part) !== args.reference) {
    return { status: 'unavailable', reason: 'This session has no matching original tool result.' };
  }
  const output = part.state.output;
  const warning = scope && guardReadSource(scope, part);
  if (warning) return { status: 'unavailable', reason: warning };
  const offset = Number.isSafeInteger(args.offset) ? Math.min(output.length, Math.max(0, args.offset!)) : 0;
  const limit = Number.isSafeInteger(args.limit) ? Math.max(1, Math.min(8000, args.limit!)) : 2000;
  const end = Math.min(output.length, offset + limit);
  return { status: part.state.status, reference: args.reference, session, call: part.callID ?? part.id, tool: part.tool,
    ...(part.tool === 'read' && { sourcePath: part.state.input?.filePath || /^<path>([^\r\n]+)<\/path>/.exec(output)?.[1] }),
    offset, totalLength: output.length, nextOffset: end < output.length ? end : null, text: output.slice(offset, end) };
}

type Scope = { objective: string; criteria?: string; workspace: string; sourceFiles: string[]; outputs: string[] };

function readScopeRecord(file: string): Scope {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 64 * 1024) throw new Error('Invalid scope record.');
  const scope = JSON.parse(fs.readFileSync(file, 'utf8')) as Scope;
  if (!scope || typeof scope.objective !== 'string' || !scope.objective.trim() || typeof scope.workspace !== 'string'
      || (scope.criteria !== undefined && typeof scope.criteria !== 'string')
      || ![scope.sourceFiles, scope.outputs].every(list => Array.isArray(list) && list.length <= 32
        && list.every(item => typeof item === 'string' && item.length > 0 && item.length <= 512))) throw new Error('Invalid scope record.');
  return scope;
}

function readScopeAmendments(scopeFile: string): string[] {
  const file = path.join(path.dirname(scopeFile), 'task-scope-amendments.json');
  if (!fs.existsSync(file)) return [];
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 32 * 1024) throw new Error('Invalid scope amendments.');
  const amendments: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(amendments) || amendments.length > 4 || !amendments.every(item => typeof item === 'string' && item.length <= 1000)) {
    throw new Error('Invalid scope amendments.');
  }
  return amendments;
}

function restoreScope(messages: ModelMessage[], scope: Scope, amendments: string[]) {
  // Only restore information no longer present in the visible user history.
  // Keep the reminder at user authority and never modify the saved conversation.
  const users = messages.filter(message => message.info.role === 'user');
  const latest = users.at(-1);
  const partIndex = latest?.parts.findIndex(part => part.type === 'text' && typeof part.text === 'string') ?? -1;
  if (!latest || partIndex < 0) return;
  const visible = (s: string) => users.some(message => message.parts.some(part => part.type === 'text' && part.text?.includes(s)));
  const sections: string[] = [];
  if (!visible(scope.objective)) sections.push('Approved objective: ' + scope.objective);
  if (scope.criteria && !visible(scope.criteria)) sections.push('Acceptance criteria: ' + scope.criteria);
  const inputs = scope.sourceFiles.filter(file => !visible(file));
  const outputs = scope.outputs.filter(file => !visible(file));
  if (inputs.length) sections.push('Selected input files: ' + JSON.stringify(inputs));
  if (outputs.length) sections.push('Required output files: ' + JSON.stringify(outputs));
  const dropped = amendments.filter(correction => !visible(correction));
  if (dropped.length) sections.push('User corrections in order: ' + JSON.stringify(amendments));
  if (!sections.length) return;
  const parts = [...latest.parts];
  parts[partIndex] = { ...parts[partIndex], text: parts[partIndex].text +
    '\n\n[Current Build scope restored from the approved task. Later user corrections take precedence.]\n' + sections.join('\n') };
  messages[messages.lastIndexOf(latest)] = { ...latest, parts };
}

function sourceWarning(scope: Scope, actual: string): string | undefined {
  if (!actual || !scope.sourceFiles.length) return;
  const name = path.resolve(scope.workspace, actual);
  const candidates = scope.sourceFiles.filter(file => path.basename(file).toLowerCase() === path.basename(name).toLowerCase());
  if (!candidates.length || candidates.some(file => !path.relative(path.resolve(scope.workspace, file), name))) return;
  return '[Build source check] This result is from ' + JSON.stringify(actual) + '. The approved task selected '
    + JSON.stringify(candidates) + '. Read the selected path. The other source is held until the user designates it as a source or a reference.';
}

function guardReadSource(scope: Scope, part: ModelMessage['parts'][number]): string | undefined {
  if (evidenceTool(part.tool) && part.state?.output) {
    try {
      const chunk = JSON.parse(part.state.output);
      if (chunk?.tool === 'read' && scope.sourceFiles.length) return typeof chunk.sourcePath === 'string'
        ? sourceWarning(scope, chunk.sourcePath) : '[Build source check] This cached read has no source path. Read the selected file again.';
    } catch { /* Older tool results can be plain text. */ }
    return;
  }
  if (part.tool !== 'read') return;
  const actual = part.state?.input?.filePath || /^<path>([^\r\n]+)<\/path>/.exec(part.state?.output ?? '')?.[1];
  return actual ? sourceWarning(scope, actual) : undefined;
}

function amendedSources(scope: Scope | undefined, scopeFile: string | undefined): Scope | undefined {
  if (!scope || !scopeFile) return scope;
  return { ...scope, sourceFiles: activeSourcePaths(scope.sourceFiles, scopeFile) };
}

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
  const scopeFile = build ? process.env.OPENDESKMATE_BUILD_SCOPE_FILE : undefined;
  let scope: Scope | undefined;
  let scopeError = false;
  if (scopeFile) {
    try { scope = readScopeRecord(scopeFile); } catch { scopeError = true; }
  }
  let included: string[] = corrections ? JSON.parse(process.env.OPENDESKMATE_BUILD_STEERING_INCLUDED || '[]') : [];
  let delivering: Promise<void> | undefined;
  let rootSession: string | undefined;
  const pendingEvidence = new Map<string, EvidenceArgs>();
  let promptOptions: PromptOptions = {};
  let stopped = false;
  const retryCounts = new Map<string, number>();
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
      if (scopeError) {
        const error = 'Build paused because the approved task scope could not be restored.';
        await stop(sessionID, error);
        throw new Error(error);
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
      if (!sessionID || (rootSession && sessionID !== rootSession)) return;
      if (status?.type === 'idle') retryCounts.delete(sessionID);
      if (status?.type !== 'retry') return;
      const message = status.message || '';
      if (/token plan usage limit reached|insufficient_quota|exceeded your current quota|insufficient (?:credits|balance)|payment required/i.test(message)) {
        await stop(sessionID, 'The model provider reported an exhausted usage quota. Continue after the quota resets or select another model.');
      } else if (build && /\b(?:401|403)\b|invalid[_ ]api[_ ]key|authentication[_ ]error|model[_ ]not[_ ]found|invalid[_ ]model|unknown model/i.test(message)) {
        await stop(sessionID, 'Build paused. Check the selected model and provider credentials before continuing.');
      } else if (build) {
        const attempt = status.attempt ?? (retryCounts.get(sessionID) ?? 0) + 1;
        retryCounts.set(sessionID, attempt);
        if (attempt > 2 || (status.next ?? 0) - Date.now() > 60_000) {
          await stop(sessionID, 'Build paused after a temporary provider failure. Continue when the provider is available.');
        }
      }
    },

    async 'tool.execute.before'({ tool, callID, sessionID }: { tool: string; callID?: string; sessionID?: string }, { args }: { args: EvidenceArgs }) {
      if (build && tool === 'read' && args.limit == null) args.limit = 100;
      if (build && callID && sessionID && evidenceTool(tool)) pendingEvidence.set(JSON.stringify([sessionID, callID]), { ...args });
    },

    async 'tool.execute.after'({ sessionID, callID, tool }: { sessionID: string; callID?: string; tool?: string },
      result?: { output?: string; content?: { type: string; text?: string }[] }) {
      if (result && callID && sessionID && evidenceTool(tool)) {
        const key = JSON.stringify([sessionID, callID]);
        const args = pendingEvidence.get(key);
        pendingEvidence.delete(key);
        if (args) {
          const text = JSON.stringify(await retrieveOriginal(client, sessionID, args, amendedSources(scope, scopeFile)));
          // Native tools expose output. MCP exposes its content array before the
          // CLI converts it to a persisted assistant tool result.
          if (Array.isArray(result.content)) result.content = [{ type: 'text', text }];
          else result.output = text;
        }
      }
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
      const effectiveScope = amendedSources(scope, scopeFile);
      if (effectiveScope && scopeFile) {
        try { restoreScope(messages, effectiveScope, readScopeAmendments(scopeFile)); }
        catch { scopeError = true; throw new Error('Build paused because its scope amendments could not be restored.'); }
      }
      // Use the same formatting on every step for prompt caching. Only omit
      // source text from older turns. Stored history keeps the original format.
      let previousTurn = false;
      const recent: EvidenceEntry[] = [];
      let recipient: { index: number; part: number; session: string } | undefined;
      const useIndex = process.env.OPENDESKMATE_EVIDENCE_LAYOUT === 'recent';
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message.info.role === 'user') previousTurn = true;
        if (message.info.role !== 'assistant') continue;
        for (const [i, part] of message.parts.entries()) {
          if (part.type !== 'tool' || !part.tool) continue;
          const runtime = runtimeEvidence.test(part.tool);
          if (!runtime && part.tool !== 'read' && part.tool !== 'webfetch' && !evidenceTool(part.tool)) continue;
          const state = part.state;
          if (state?.status !== 'completed' || !state.output) continue;
          const warning = effectiveScope && guardReadSource(effectiveScope, part);
          if (!warning && !evidenceTool(part.tool) && useIndex && message.info.sessionID) {
            if (!recipient) recipient = { index, part: i, session: message.info.sessionID };
            else if (index < recipient.index && recent.length < 4 && message.info.sessionID === recipient.session) {
              const reference = originalReference(message, part);
              if (reference) recent.unshift({ call: part.callID ?? part.id!, tool: part.tool, reference, excerpt: state.output.slice(0,180) });
            }
          }
          let output = evidenceTool(part.tool) ? state.output
            : runtime ? compactRuntimeResult(message, part, state.output) : compactResult(part.tool, state.output, previousTurn);
          if (previousTurn && output.includes('[Earlier result shortened.')) {
            const reference = originalReference(message, part);
            if (reference) output = output.replace('Read the relevant range or fetch the source again if needed.',
              'Retrieve the original with build-runtime-tools_get_prior_result, reference ' + reference + '.');
          }
          if (warning) output = warning;
          if (output === state.output) continue;
          if (messages[index] === message) messages[index] = { ...message, parts: [...message.parts] };
          messages[index].parts[i] = { ...part, state: { ...state, output } };
        }
      }
      if (recipient && recent.length) {
        const message = messages[recipient.index];
        const part = message.parts[recipient.part];
        const state = part.state!;
        const parts = [...message.parts];
        parts[recipient.part] = { ...part, state: { ...state, output: withRecentEvidence(state.output!, recent) } };
        messages[recipient.index] = { ...message, parts };
      }
    },
  };
}
