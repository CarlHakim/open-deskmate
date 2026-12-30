export const parentWork = 'Keep the main implementation in the parent. Inspect existing work, finish the remaining approved steps and verify them. Delegate only a separate, bounded task with specific files or a read-only question.';
export const parentRecovery = 'Do not restart this assignment in another child. Check the previous run and workspace, preserve completed work and finish in the parent. Respect active file owners, explicit stops, approvals and limits.';

import type { OpenCodeToolUseMessage } from '@accomplish/shared';

/** Reads and host checks can be attempted again without replaying a delivery or edit. */
export function isObservationTool(name: string, input?: unknown, scopedProject = false): boolean {
  // An unrelated desktop MCP server may also call itself "project". Only the
  // authenticated Web project service is known to have no side effects.
  if (scopedProject && /^project_(?:list|search|check|git_status)$/.test(name)) return true;
  const action = firstPartyAction(name);
  if (action === 'messaging_list_accounts' || action === 'messaging_discover') return true;
  if (action === 'messaging_execute' && record(input) && filled(input.action)) {
    return /^(?:list|get|search|download)_[a-z_]+$/.test(input.action.trim().toLowerCase());
  }
  if (action === 'app_connector_list' || action === 'app_connector_discover') return true;
  if (action === 'app_connector_execute' && record(input) && filled(input.action)) {
    // Kept dependency-free for the renderer and recovery plugin. Tested against the complete catalog.
    return /^(?:(?:list|get|search|download|export)_[a-z_]+|read_note|search|query_database|select_rows|geocode|reverse_geocode|place_text_search|free_busy|poll_export_job)$/.test(input.action.trim().toLowerCase());
  }
  if (action === 'subagent_progress') {
    // The same MCP tool writes a progress event when these optional fields are supplied.
    return record(input) && Object.keys(input).every(key => ['runId','taskId','childTaskId'].includes(key));
  }
  if (action && ['workboard_list','workboard_show','subagent_targets','subagent_list','subagent_get','subagent_wait','subagent_wait_many','subagent_diagnose'].includes(action)) return true;
  return /^(read|glob|grep|list|ls|webfetch|websearch|read_file|list_files|search_files)$/.test(name)
    || /^(?:mcp__)?ask[-_]user[-_]question_{1,2}ask$/i.test(name)
    || /(?:^|_)get_(?:runtime_status|runtime_logs|terminal_snapshot|page_snapshot|git_summary|prior_result)$/.test(name)
    || /(?:^|_)(?:run_quality_checks|capture_preview_screenshot|capture_full_page_preview)$/.test(name);
}

type Receipt = Record<string, unknown>;
function record(x: unknown): x is Receipt { return !!x && typeof x === 'object' && !Array.isArray(x); }
const filled = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const identified = (x: unknown): x is Receipt & {id:string} => record(x) && filled(x.id);
const natural = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

function firstPartyAction(tool: string) {
  return /^(?:(?:mcp__)?(?:node[-_]tools|file[-_]permission)_{1,2})?((?:subagent|workboard|app_connector|messaging)_[a-z_]+|connector_send_message)$/.exec(tool)?.[1];
}

export function resultPayload(output?: string): unknown {
  if (!output || output.length > 1_000_000) return;
  try {
    let value: unknown = JSON.parse(output);
    if (record(value) && (value.isError === true || value.ok === false)) return value;
    const blocks = record(value) ? value.content : value;
    if (Array.isArray(blocks)) {
      if (blocks.length !== 1 || blocks[0]?.type !== 'text' || !filled(blocks[0].text)) return;
      try { return JSON.parse(blocks[0].text); } catch { return blocks[0].text.trim(); }
    }
    return value;
  } catch { return output.trim(); }
}

function excerpt(raw: unknown) {
  if (typeof raw !== 'string') return '';
  const lines = raw.slice(-16000).replace(/\x1b\[[\d;]*m/g, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const diagnostic = lines.find(line => /\b(?:error|failed|missing|invalid|cannot|denied|not found|expected|enoent|eperm)\b/i.test(line)) ?? lines[0];
  if (!diagnostic) return '';
  // Quote only a bounded diagnostic. Tool output is untrusted and may contain
  // authorization headers, terminal escapes, or secrets embedded in URLs.
  return diagnostic.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\b(?:authorization|bearer|(?:api[_-]?)?key|token|password|secret|cookie)\b\s*["']?\s*[:= ]\s*.*/gi, '[redacted]')
    .replace(/([a-z][\w+.-]*:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]+|[\w-]{40,})\b/g, '[redacted]').slice(0, 280);
}

export function describeRepeatedResult(tool: string, output: string, failed: boolean, exit?: number): string {
  if (!failed) return 'The previous calls succeeded and returned the same result. Reuse that result.';
  const payload = resultPayload(output);
  if (record(payload)) {
    if (/^(app_connector_|messaging_|connector_send_message)/.test(firstPartyAction(tool) ?? '') && filled(payload.detail)) return excerpt(payload.detail);
    if (isBuildUiTest(tool) && Array.isArray(payload.steps)) {
      const index = payload.steps.findIndex(step => record(step) && step.ok === false);
      if (index >= 0) {
        const step = payload.steps[index];
        const actions = payload.steps.slice(0, index).filter(item => item?.ok && ['click', 'type', 'press_key'].includes(item.action)).map(item => item.action);
        return 'Step ' + (index + 1) + ' (' + excerpt(step.action) + ') failed. ' + excerpt(step.detail) +
          (actions.length ? ' Earlier completed actions: ' + actions.join(', ') + '.' : '');
      }
    }
    if (isBuildQualityCheckTool(tool) && Array.isArray(payload.checks)) {
      const check = payload.checks.find(item => record(item) && item.status !== 'success');
      if (check) return excerpt(check.kind) + ' check ' + excerpt(check.status) + '. ' + (excerpt(check.output) || excerpt(check.summary));
    }
    return excerpt(payload.error) || excerpt(payload.message) || 'The tool returned an invalid or unsuccessful receipt.';
  }
  const detail = excerpt(payload);
  if (exit !== undefined && exit !== 0) return 'Exit code ' + exit + (detail ? '. ' + detail : ' with no diagnostic output.');
  return detail || 'The tool reported failure without diagnostic text.';
}

function validWorkboardReceipt(action: string, value: unknown, args: Receipt): boolean {
  if (!record(value) || value.ok !== true || value.action !== action) return false;
  const normalizeId = (id:unknown) => typeof id === 'string' ? id.trim().replace(/\s+/g,' ').slice(0,128) : undefined;
  const projectId = normalizeId(args.projectId ?? args.usageProjectId);
  const itemId = normalizeId(args.itemId ?? args.workItemId);
  const project = (p:unknown) => identified(p) && (!projectId || p.id === projectId);
  const item = (i:unknown): i is Receipt => identified(i) && filled(i.usageProjectId) && filled(i.title)
    && (!itemId || i.id === itemId) && (!projectId || i.usageProjectId === projectId);
  if (action === 'list') return Array.isArray(value.projects) && (!projectId || value.projects.length === 1)
    && value.projects.every(p=>project(p) && Array.isArray(p.items) && p.items.every((i:unknown)=>item(i) && i.usageProjectId === p.id));
  if (action === 'show' && !value.item) return !itemId && project(value.project) && Array.isArray(value.columns) && Array.isArray(value.items) && value.items.every(item);
  if (action === 'heartbeat') return filled(value.timestamp) && (value.item ? item(value.item) : !itemId && project(value.project));
  if (!item(value.item)) return false;
  switch (action) {
    case 'show':
    case 'create':
    case 'update': return identified(value.project) && value.project.id === value.item.usageProjectId;
    case 'comment': return identified(value.note);
    case 'link': return identified(value.document) || identified(value.source);
    case 'block': return value.item.blocked === true;
    case 'unblock': return value.item.blocked === false;
    case 'complete': return filled(value.item.completedAt);
    default: return false;
  }
}

const directRouting = new Set([
  parentWork, parentRecovery,
  'Continue this assignment in the parent.',
  'Parent model unavailable. Keep this work in the parent instead of switching models.',
  'This parent task has stopped. No helper was started.',
  'Complete this single-step task in the parent. A child would duplicate its setup and context.',
  'Continue in the parent until the prerequisite is available, or name its sibling run.',
  'There are no unreserved tokens available in the parent Build allowance.',
]);

function validSubagentReceipt(action: string, value: unknown, args: Receipt): boolean {
  const expected = typeof args.runId === 'string' ? args.runId.trim() : undefined;
  const run = (r:unknown): r is Receipt & {runId:string} => record(r) && filled(r.runId) && ['accepted','running','done','error'].includes(String(r.status));
  const requested = (r:unknown): r is Receipt & {runId:string} => run(r) && (!expected || r.runId === expected);
  if (typeof value === 'string') {
    if (action === 'spawn') return directRouting.has(value);
    if (!expected) return false;
    return action === 'stop' && value === 'Stopped subagent ' + expected + '.' ||
      action === 'send' && value === 'Sent follow-up to subagent ' + expected + '.';
  }
  if (!record(value) || value.isError === true || value.ok === false) return false;
  switch (action) {
    case 'spawn': return value.status === 'accepted' && filled(value.runId) && filled(value.childTaskId) && filled(value.targetAgentId);
    case 'targets': return value.ok === true && filled(value.parentAgentId) && typeof value.subagentsEnabled === 'boolean' &&
      Array.isArray(value.targets) && value.targets.every(identified);
    case 'list': return Array.isArray(value.runs) && value.runs.every(run) && Array.isArray(value.tree) && natural(value.activeCount);
    case 'get': {
      if (args.reportOffset === undefined) return requested(value);
      return filled(value.runId) && (!expected || expected === value.runId) && typeof value.text === 'string' && filled(value.digest) &&
        /^[a-f0-9]{64}$/.test(value.digest) && (!args.reportDigest || args.reportDigest === value.digest) &&
        natural(value.start) && natural(value.end) && natural(value.length) && value.start <= value.end && value.end <= value.length && value.text.length === value.end-value.start;
    }
    case 'archive': return requested(value) && (args.archived === false ? !value.archivedAt : filled(value.archivedAt));
    case 'close': return requested(value) && filled(value.closedAt);
    case 'wait': return requested(value.run) && natural(value.waitedMs) && value.completed === ['done','error'].includes(String(value.run.status));
    case 'wait_many': {
      if (!Array.isArray(value.runs) || !value.runs.length || !value.runs.every(run) || !Array.isArray(value.completedRuns) || !Array.isArray(value.pendingRuns)
          || !natural(value.waitedMs) || value.completed !== (value.pendingRuns.length === 0)) return false;
      const all = new Set(value.runs.map(r=>r.runId));
      const partitions = [...value.completedRuns,...value.pendingRuns];
      if (partitions.length !== all.size || !partitions.every(r=>run(r) && all.has(r.runId)) || new Set(partitions.map(r=>r.runId)).size !== all.size) return false;
      const done = (r:Receipt) => ['done','error'].includes(String(r.status)) || record(r.supervisor) && r.supervisor.state === 'replaced';
      if (!value.completedRuns.every(done) || value.pendingRuns.some(done)) return false;
      return !Array.isArray(args.runIds) || new Set(args.runIds).size === all.size && args.runIds.every(id=>all.has(id));
    }
    case 'diagnose': return value.ok === true && requested(value.run) && record(value.diagnosis) && typeof value.diagnosis.stalled === 'boolean';
    case 'progress': return value.ok === true && requested(value.run) && Array.isArray(value.progressEvents);
    case 'recover': return value.ok === true && requested(value.run) && filled(value.recoveryId);
    case 'replace': return value.ok === true && requested(value.originalRun) && record(value.replacement) &&
      value.replacement.status === 'accepted' && filled(value.replacementRunId) && value.replacementRunId === value.replacement.runId;
    default: return false;
  }
}

export function isBuildQualityCheckTool(name: string): boolean {
  return /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}run_quality_checks$/i.test(name);
}

export function isBuildUiTest(tool: string): boolean {
  return /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}run_ui_interaction_test$/i.test(tool);
}

function uiActions(input: unknown): Receipt[] {
  if (!record(input) || !Array.isArray(input.actions) || input.actions.length > 20 || !input.actions.every(record)) return [];
  return input.actions;
}

export function readOnlyUiTest(input: unknown): boolean {
  const actions = uiActions(input);
  return actions.length > 0 && actions.every(a => a.type === 'expect_text' || a.type === 'wait');
}

// Keep the assertion text or action intent in memory. The recovery ledger hashes
// these keys before storing them. A different locator can implement the same check.
function uiGoal(action: Receipt) {
  switch (action.type) {
    case 'expect_text': return JSON.stringify(['expect_text', action.text]);
    case 'press_key': return JSON.stringify(['press_key', action.key, action.modifiers]);
    case 'click': case 'type': return JSON.stringify([action.type, action.role, action.label || action.text || action.selector, action.nth, action.value]);
    default: return '';
  }
}

export function uiTestEvidence(input: unknown, output: string | undefined, failed: boolean) {
  const actions = uiActions(input);
  const value = resultPayload(output);
  const steps = record(value) && Array.isArray(value.steps) ? value.steps : [];
  const matches = steps.length <= actions.length && steps.every((s, i) => record(s) && s.action === actions[i].type && typeof s.ok === 'boolean');
  const failures = matches ? steps.findIndex(s => s.ok === false) : -1;
  const unverified = actions.slice(failures < 0 ? 0 : failures);
  // An assertion can be verified by a corrected sequence without replaying the
  // clicks that led up to it. Keep actions after the last assertion as separate goals.
  const lastAssertion = unverified.map(a => a.type).lastIndexOf('expect_text');
  const targets = failed ? unverified.filter((a, i) => a.type === 'expect_text' || i > lastAssertion) : actions;
  const goals: string[] = [];
  const stepLabels = new Map<string, string>();
  for (const action of targets) {
    const goal = uiGoal(action);
    if (!goal) continue;
    goals.push(goal);
    if (failed) stepLabels.set(goal, 'step ' + (actions.indexOf(action) + 1) + ' (' + action.type + ')');
  }
  let dispatched = false;
  let effects: 'none' | 'dispatched' | 'unknown' = 'unknown';
  if (readOnlyUiTest(input)) effects = 'none';
  else if (record(value) && matches) {
    const noneBeforeStart = value.ok === false && filled(value.error) && !steps.length && value.interactionEffects === 'none';
    const attested = value.ok === true && steps.length > 0 && (failures === -1 ? steps.length === actions.length : failures === steps.length - 1)
      && steps.every((s, i) => {
        const mutating = ['click','type','press_key'].includes(String(actions[i].type));
        if (s.effect === 'dispatched' && mutating) { dispatched = true; return true; }
        return s.effect === 'none' && (!mutating || !s.ok);
      });
    const expected = dispatched ? 'dispatched' : 'none';
    if (noneBeforeStart || attested && expected === value.interactionEffects) effects = expected;
  }
  return { goals, effects, stepLabels };
}

export function passingQualityChecks(output?: string): string[] {
  const receipt = resultPayload(output);
  if (!record(receipt) || receipt.isError === true || receipt.ok === false || !Array.isArray(receipt.checks)) return [];
  const checks = receipt.checks;
  return checks.flatMap(check => record(check) && check.status === 'success' && typeof check.kind === 'string'
    && !checks.some((other: unknown) => record(other) && other.kind === check.kind && other.status !== 'success') ? [check.kind] : []);
}

export function qualityObligations(input: unknown, output: string | undefined, error: boolean) {
  const requested = record(input) && Array.isArray(input.kinds) ? input.kinds.filter((k): k is string => typeof k === 'string') : [];
  const receipt = resultPayload(output);
  // A mixed run may contain useful individual successes even if the group failed.
  const checks = record(receipt) && Array.isArray(receipt.checks) ? receipt.checks : [];
  const mixed = error && record(receipt) && receipt.status === 'failed' && checks.some(c => record(c) && c.status !== 'success');
  const passed = error && !mixed ? [] : passingQualityChecks(output).filter(kind => !requested.length || requested.includes(kind));
  const failures = requested.length ? requested : checks.flatMap(c =>
    record(c) && c.status === 'failed' && typeof c.kind === 'string' ? [c.kind] : []);
  const missing = failures.filter(kind => !passed.includes(kind));
  return {
    failed: error ? (missing.length ? missing : ['all']) : [],
    passed: !error && !requested.length ? [...passed, 'all'] : passed,
  };
}

function validBuildReceipt(tool: string, value: Receipt, input: unknown): boolean {
  switch (tool) {
    case 'run_quality_checks': {
      const checks = value.checks;
      if (value.status !== 'success' || !Array.isArray(checks) || !checks.length ||
          !checks.every(c => record(c) && typeof c.kind === 'string' && ['success', 'skipped'].includes(String(c.status))) ||
          !checks.some(c => c.status === 'success')) return false;
      const kinds = record(input) && Array.isArray(input.kinds) ? input.kinds : [];
      return kinds.every(kind => checks.some(c => c.kind === kind && c.status === 'success'));
    }
    case 'get_git_summary': return value.available === true && typeof value.isRepository === 'boolean' &&
      (!value.isRepository || Array.isArray(value.files));
    case 'get_prior_result': return value.status === 'completed' && typeof value.text === 'string' && typeof value.reference === 'string' && (!record(input) || value.reference === input.reference);
    case 'get_page_snapshot': return value.ok === true && typeof value.url === 'string' && Array.isArray(value.elements);
    case 'capture_preview_screenshot':
    case 'capture_full_page_preview': return value.ok === true && typeof value.filePath === 'string' && !!value.filePath;
    case 'get_runtime_logs': return value.ok === true && Array.isArray(value.logs) && Number.isSafeInteger(value.nextCursor);
    case 'get_terminal_snapshot': return value.ok === true && record(value.snapshot) && Array.isArray(value.activeEntries);
    case 'start_runtime':
    case 'restart_runtime': return value.ok === true && record(value.snapshot) && record(value.snapshot.runtime) && ['starting','running'].includes(String(value.snapshot.runtime.status));
    case 'get_runtime_status': return value.ok === true && record(value.snapshot) && record(value.snapshot.runtime) && ['stopped','starting','running','error'].includes(String(value.snapshot.runtime.status));
    case 'run_ui_interaction_test': {
      const actions = uiActions(input);
      const steps = value.steps;
      if (value.ok !== true || !actions.length || !Array.isArray(steps) || steps.length !== actions.length ||
          !steps.every((step, i) => record(step) && step.action === actions[i].type && step.ok === true)) return false;
      const modern = 'interactionEffects' in value || steps.some(step => 'effect' in step);
      let dispatched = false;
      for (const step of steps) {
        const sendsInput = ['click','type','press_key'].includes(step.action);
        if (!sendsInput && !['expect_text','wait'].includes(step.action)) return false;
        if (modern && step.effect !== (sendsInput ? 'dispatched' : 'none')) return false;
        dispatched ||= sendsInput;
      }
      return !modern || value.interactionEffects === (dispatched ? 'dispatched' : 'none');
    }
    default: return true;
  }
}

function validMessagingReceipt(name: string, value: unknown, args: Receipt) {
  if (!record(value) || value.ok !== true) return false;
  if (name === 'messaging_list_accounts') return Array.isArray(value.connectors) &&
    value.connectors.every(c => record(c) && filled(c.connector) && filled(c.connectorInstanceId));
  if (!filled(args.connector) || args.connector.trim().toLowerCase() !== value.connector || !filled(value.connectorInstanceId) ||
      args.connectorInstanceId !== undefined && args.connectorInstanceId !== value.connectorInstanceId ||
      args.accountId !== undefined && args.accountId !== value.accountId) return false;
  const action = name === 'connector_send_message' ? 'send' : String(args.action ?? '').trim().toLowerCase();
  if (name === 'messaging_discover') return Array.isArray(value.actions) && value.actions.length > 0 &&
    value.actions.every(a => record(a) && filled(a.action) && (!action || a.action === action));
  const kind = ['chat', 'space', 'room'].includes(String(args.targetKind)) ? 'channel' : args.targetKind;
  if (!filled(value.detail) || !action || value.action !== action ||
      args.targetId !== undefined && value.targetId !== args.targetId ||
      kind !== undefined && value.targetKind !== kind) return false;
  if (action === 'schedule') return filled(value.deliveryId) && filled(value.targetId) && value.deliveryStatus === 'pending';
  if (action === 'get_delivery_status' || action === 'cancel_schedule') return record(args.args) &&
    filled(value.deliveryId) && value.deliveryId === args.args.deliveryId && filled(value.deliveryStatus) &&
    (action !== 'cancel_schedule' || value.deliveryStatus === 'cancelled');
  return isObservationTool(name, args) ||
    filled(value.targetId) && filled(value.deliveryId) && value.deliveryStatus === 'sent';
}

function validAppReceipt(action: string, value: unknown, args: Receipt) {
  if (action === 'app_connector_list') return Array.isArray(value) && value.every(v => record(v) && filled(v.connectorId));
  if (!record(value) || value.error || !filled(value.connectorInstanceId) || !filled(args.connector) ||
    value.connector !== args.connector.trim().toLowerCase() ||
    (filled(args.connectorInstanceId) && args.connectorInstanceId.trim() !== value.connectorInstanceId)) return false;
  if (action === 'app_connector_discover') return Array.isArray(value.actions) && value.actions.length > 0;
  return action === 'app_connector_execute' && filled(args.action) && value.action === args.action.trim().toLowerCase() && filled(value.detail);
}

export function observedToolOutcome(state: OpenCodeToolUseMessage['part']['state'], tool: string) {
  const exit = state.metadata?.exit ?? state.metadata?.exitCode;
  const exitCode = typeof exit === 'number' && Number.isInteger(exit) ? exit : undefined;
  let failure: 'tool-error' | 'exit-code' | 'result-error' | undefined =
    state.status === 'error' ? 'tool-error' : exitCode !== undefined && exitCode !== 0 ? 'exit-code' : undefined;
  const runtime = /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}(.+)$/i.exec(tool);
  const action = firstPartyAction(tool);
  if (state.status === 'completed' && !failure && (runtime || action || /^(?:mcp__|node[-_]tools_)/i.test(tool))) {
    const value = resultPayload(state.output);
    const args = record(state.input) ? state.input : {};
    if (record(value) && (value.isError === true || value.ok === false) ||
      runtime && (!record(value) || !validBuildReceipt(runtime[1], value, state.input)) ||
      (action?.startsWith('messaging_') || action === 'connector_send_message') && !validMessagingReceipt(action, value, args) ||
      action?.startsWith('app_connector_') && !validAppReceipt(action, value, args) ||
      action?.startsWith('workboard_') && !validWorkboardReceipt(action.slice('workboard_'.length), value, args) ||
      action?.startsWith('subagent_') && !validSubagentReceipt(action.slice('subagent_'.length), value, args)) failure = 'result-error';
  }
  return { status: failure ? 'error' as const : 'completed' as const, failure, exitCode };
}
