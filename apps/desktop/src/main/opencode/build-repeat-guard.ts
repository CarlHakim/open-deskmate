import { createHash } from 'node:crypto';
import { describeRepeatedResult, isObservationTool, observedToolOutcome } from './tool-outcome';
import { recordBuildActionHeld, wasBuildActionHeld } from './build-action-recovery';

type ToolPart = { type: string; tool?: string; callID?: string; id?: string;
  state?: { status: string; input?: Record<string, unknown>; output?: string; error?: string; metadata?: { exit?: number; exitCode?: number } } };
type Sample = { outcome: string; count: number; held: boolean; diagnostic?: string };
type History = { samples: Map<string, Sample>; pending: Map<string, string>; last?: string; consecutive: number; userTurn?: string };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Per-run native receipts drive this guard. Only the matching call is refused. */
export function buildRepeatGuard(directory: string) {
  const sessions = new Map<string, History>();
  function before(session: string, call: string, tool: string, input: unknown) {
    if (/(?:^|_)subagent_wait(?:_many)?$/.test(tool)) return;
    let history = sessions.get(session);
    if (!history) {
      if (sessions.size >= 128) sessions.delete(sessions.keys().next().value!);
      history = { samples: new Map(), pending: new Map(), consecutive: 0 };
      sessions.set(session, history);
    }
    // Keep exact argument values and sort object keys. Retain only the digest.
    const signature = digest(JSON.stringify([tool, input], (_, value) => record(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
    const sample = history.samples.get(signature);
    if (sample?.held) {
      recordBuildActionHeld(directory, session, call);
      const reason = sample.diagnostic ? 'Previous failure (quoted tool evidence): ' + JSON.stringify(sample.diagnostic)
        : 'The previous calls succeeded and returned the same result. Reuse that result.';
      throw new Error('Build skipped this repeated call. ' + reason + ' Change the input or use a different method to finish the task.');
    }
    if (history.pending.size >= 256) history.pending.delete(history.pending.keys().next().value!);
    history.pending.set(call, signature);
  }
  function observe(session: string | undefined, part: ToolPart) {
    if (!session) return;
    const history = sessions.get(session), call = part.callID || part.id, state = part.state;
    if (!history || !call || !part.tool || part.type !== 'tool' || (state?.status !== 'completed' && state?.status !== 'error')) return;
    const signature = history.pending.get(call);
    if (!signature) return; // Native events and persisted transcripts can report the same completion.
    history.pending.delete(call);
    if (state.status === 'error' && wasBuildActionHeld(directory, session, call)) return;
    const { failure, exitCode } = observedToolOutcome({ ...state, status: state.status }, part.tool);
    const diagnostic = failure ? describeRepeatedResult(part.tool, state.error || state.output || '', true, exitCode) : undefined;
    const outcome = digest(JSON.stringify([failure, exitCode, state.output, state.error]));
    const prior = history.samples.get(signature);
    const same = prior?.outcome === outcome;
    if (!same && !failure && (prior || !isObservationTool(part.tool, state.input, !!process.env.OPENDESKMATE_WEB_PROJECT_URL))) {
      // A changed result or successful new mutation can make earlier evidence stale.
      for (const sample of history.samples.values()) { sample.count = 0; sample.held = false; }
    }
    const count = same ? prior.count + 1 : 1;
    history.consecutive = same && history.last === signature ? history.consecutive + 1 : 1;
    history.last = signature;
    history.samples.delete(signature);
    if (history.samples.size >= 256) history.samples.delete(history.samples.keys().next().value!);
    history.samples.set(signature, { outcome, diagnostic, count, held: history.consecutive >= 3 || count >= 5 });
  }
  function userTurn(session?: string, id?: string) {
    const history = session && sessions.get(session);
    if (!history || !id) return;
    if (history.userTurn && history.userTurn !== id) {
      history.samples.clear();
      history.pending.clear();
      history.last = undefined;
      history.consecutive = 0;
    }
    history.userTurn = id;
  }
  return { before, observe, userTurn };
}
