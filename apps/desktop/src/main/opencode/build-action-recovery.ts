// Shared by the desktop and the CLI plugin. Keep this module free of Electron dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { describeRepeatedResult, isBuildUiTest, isObservationTool, observedToolOutcome, readOnlyUiTest, resultPayload, uiTestEvidence } from './tool-outcome';
import { commandWords, isRecoveryShellTool, parseBuildPackageCheck } from './build-check-command';

export { isRecoveryShellTool } from './build-check-command';

type Args = { command?: unknown; workdir?: unknown; filePath?: unknown; content?: unknown; oldString?: unknown; newString?: unknown; replaceAll?: unknown };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const idPattern = /^[a-f0-9]{64}$/;
const argsOf = (value: unknown): Args => value && typeof value === 'object' ? value : {};
export const BUILD_REPLAY_HELD = 'Build held this tool before execution.';
export const runtimeRecoveryGuidance = 'Inspect the preview with get_runtime_status. If it is stopped or unhealthy, read its logs, fix the cause and start it again. Verify that it is running.';
export function recoveryGuidance(state: { ambiguous: string[] }): string {
  if (state.ambiguous.length) {
    return 'An earlier action may have partially taken effect. Read the affected file or inspect the current project state with a read-only tool. For a preview interaction, get a fresh page snapshot. Use that evidence to decide what remains, take a different action and verify the requested outcome. Preserve effects that already happened.';
  }
  return 'Inspect the failure and the current file, logs or runtime status. Fix the cause if needed, then rerun the original package check in the same working directory. Each failed check needs its own successful result.';
}

// A common PowerShell diagnostic lists several directories, projects file properties
// and prints section labels. Recognize each complete statement, including its pipeline.
// Paths and projections here cannot contain interpolation, redirects or nested commands.
function isDirectoryListing(command: string): boolean {
  if (command.length > 4096 || /[\r\n]/.test(command)) return false;
  const statements = command.split(';').map(part => part.trim());
  if (!statements.some(part => /^Get-ChildItem\b/i.test(part))) return false;
  return statements.every(statement => {
    if (/^"---[\w -]+---"$/.test(statement)) return true;
    const [list, ...filters] = statement.split('|').map(part => part.trim());
    if (!/^Get-ChildItem(?:[ \t]+(?:-LiteralPath|-Path|-Recurse|-File|-Directory|-Force|-Name|"(?:[a-z]:)?[\w .\\/()-]+"|'(?:[a-z]:)?[\w .\\/()-]+'|(?:[a-z]:)?[\w.\\/][\w.\\/-]*))*$/i.test(list)) return false;
    return filters.every(filter =>
      /^Select-Object[ \t]+(?:-Property[ \t]+)?(?:Name|Length|Mode|FullName|Extension|LastWriteTime)(?:,[ \t]*(?:Name|Length|Mode|FullName|Extension|LastWriteTime))*$/i.test(filter)
      || /^ForEach-Object[ \t]*\{[ \t]*\$_\.FullName(?:\.Replace\("(?:[a-z]:)?[\w .\\/()-]+",""\))?(?:[ \t]*\+[ \t]*"[ ]*"[ \t]*\+[ \t]*\$_\.Length)?[ \t]*\}$/i.test(filter));
  });
}

export function isRecoveryDiagnosticCommand(input: unknown): boolean {
  const words = commandWords(input);
  if (words && ['pwd', 'Get-Location', 'git --version'].includes(words.join(' '))) return true;
  const command = argsOf(input).command;
  if (typeof command === 'string' && isDirectoryListing(command)) return true;
  if (typeof command !== 'string' || command.length > 512 || !/^[ \t\w./\\:'"-]+$/.test(command)) return false;
  const tokens: string[] = [];
  for (const match of command.trim().matchAll(/(?:^|[ \t]+)(?:"([\w ./\\:-]+)"|'([\w ./\\:-]+)'|([\w./\\:-]+))(?=$|[ \t]+)/g)) {
    tokens.push(match[0]);
  }
  if (tokens.join('') !== command.trim()) return false;
  const [name, ...args] = tokens.map(value => value.trim().replace(/^(['"])(.*)\1$/, '$2'));
  const localPath = (file: string) => file === '.' || file.replace(/^(?:[a-z]:|\.)[/\\]/i, '').split(/[/\\]/)
    .every(part => /^[\w.][\w. -]*$/.test(part) && part !== '..' && part !== '.');
  if (['ls', 'cat', 'Get-Content', 'Get-ChildItem', 'Get-Item', 'Test-Path'].includes(name)) {
    if (name === 'Get-Content' || name === 'Get-Item' || name === 'Test-Path') {
      for (let index = args.length - 1; index >= 0; index--) {
        const flag = args[index].toLowerCase();
        if (flag === '-literalpath' || flag === '-path' || name === 'Get-Content' && flag === '-raw') args.splice(index, 1);
        else if (name === 'Get-Content' && ['-totalcount', '-tail'].includes(flag) && /^\d{1,6}$/.test(args[index + 1] ?? '')) args.splice(index, 2);
      }
    }
    return args.length ? args.every(localPath) : name === 'ls' || name === 'Get-ChildItem';
  }
  if (name !== 'rg' && name !== 'grep') return false;
  const flags = new Set(['-F','-i','-n','-l','-w','-q','--fixed-strings','--ignore-case','--line-number','--files-with-matches']);
  if (name === 'rg') {
    flags.add('--no-config');
    if (process.env.RIPGREP_CONFIG_PATH && !args.includes('--no-config')) return false;
  }
  while (args.length && flags.has(args[0])) args.shift();
  if (args[0] === '--') args.shift();
  return args.length >= 1 && !args[0].startsWith('-') && args.slice(1).every(localPath);
}

export function recoveryCheckKey(input: unknown): string | undefined {
  const command = parseBuildPackageCheck(input);
  return command ? hash(JSON.stringify([command.words, command.workdir])) : undefined;
}

function storage(directory: string, session: string) {
  const root = path.join(directory, 'action-recovery'), id = hash(session);
  const alias = optional(root, 'session-' + id);
  if (alias !== undefined && !idPattern.test(alias)) throw new Error('Invalid Build recovery session binding.');
  return path.join(root, alias ?? id);
}

export function bindBuildRecoverySession(directory: string, fromSession: string, toSession: string): void {
  if (!directory || !fromSession || !toSession) throw new Error('The previous Build session is unavailable.');
  const root = path.join(directory, 'action-recovery'), prior = path.basename(storage(directory, fromSession));
  const target = hash(toSession);
  if (prior === target) return;
  const alias = 'session-' + target, existing = optional(root, alias);
  if (existing === prior) return;
  if (existing !== undefined || fs.existsSync(path.join(root, target))) throw new Error('The new Build session already has another recovery history.');
  if (!mark(root, alias, prior) && optional(root, alias) !== prior) throw new Error('The new Build recovery session changed.');
}

const callId = (session: string, call: string) => hash(JSON.stringify([session, call]));

function list(dir: string): string[] {
  try { return fs.readdirSync(dir); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}

// Each immutable receipt becomes visible only after its full contents are written.
// linkSync provides create-if-absent across the CLI and desktop processes.
function mark(dir: string, name: string, data = ''): boolean {
  // The CLI and desktop report the same completed calls. Avoid flushing a
  // temporary file for an immutable receipt that is already present.
  if (fs.existsSync(path.join(dir, name))) return false;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, 'tmp-' + randomUUID());
  fs.writeFileSync(temp, data, { mode: 0o600, flag: 'wx', flush: true });
  try {
    fs.linkSync(temp, path.join(dir, name));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally { fs.unlinkSync(temp); }
}

function optional(dir: string, name: string): string | undefined {
  try { return fs.readFileSync(path.join(dir, name), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

function pending(files: string[]) {
  const names = new Set(files);
  const classified = new Set(files.filter(name => name.startsWith('failed-')).map(name => name.split('-')[1]));
  const ambiguous: string[] = [];
  const failures = new Map<string, string[]>();
  for (const name of names) {
    const [kind, id, key] = name.split('-');
    if (!idPattern.test(id)) continue;
    if (kind === 'effect' && !classified.has(id) && !names.has('acknowledged-' + id)
      && !names.has('diagnostic-' + id) && !names.has('runtime-observed-' + id) && !names.has('inspected-' + id)) ambiguous.push(id);
    if (kind === 'failed' && idPattern.test(key) && !names.has('passed-' + id)) {
      const ids = failures.get(key) ?? [];
      ids.push(id);
      failures.set(key, ids);
    }
  }
  return { ambiguous: ambiguous.sort(), failures };
}

export function loadBuildRecoveryState(directory: string | undefined, session: string): { ambiguous: string[]; failedChecks: string[] } {
  const state = pending(directory && session ? list(storage(directory, session)) : []);
  return { ambiguous: state.ambiguous, failedChecks: [...state.failures.keys()] };
}

const runtimeLifecycle = /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}(?:start|restart)_runtime$/;
const runtimeStatus = /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}get_runtime_status$/;
export function runtimeEffects(directory: string, session: string, ambiguous: string[]): string[] {
  if (!ambiguous.length) return [];
  const dir = storage(directory, session);
  return ambiguous.filter(id => runtimeLifecycle.test(optional(dir, 'mutation-' + id)?.split('\n')[0] ?? ''));
}

// Keep structured verification separate from shell-effect review. A passing check clears
// only its own earlier unmet obligation, including across a resumed or rebound CLI session.
function unresolvedQuality(directory: string, session: string) {
  const names = new Set(list(storage(directory, session)));
  return [...names].flatMap(name => {
    const match = /^quality-failed-([a-f0-9]{64})-([a-z-]{1,40}|ui-[a-f0-9]{64})$/.exec(name);
    return match && !names.has('quality-verified-' + match[1]) && !names.has('quality-held-' + match[1]) ? [{id:match[1], kind:match[2]}] : [];
  });
}

export function pendingQualityChecks(directory: string, session: string): string[] {
  return [...new Set(unresolvedQuality(directory, session).map(check => check.kind))];
}

const qualityFailureId = (session: string, call: string, kind: string) => hash(JSON.stringify([session, call, kind]));

export function reconcileHeldQualityCheck(directory: string, session: string, call: string, pendingKinds: string[]) {
  if (!wasBuildActionHeld(directory, session, call)) return;
  const dir = storage(directory, session);
  for (const kind of pendingKinds) {
    if (!/^[a-z-]{1,40}$/.test(kind)) continue;
    const id = qualityFailureId(session, call, kind);
    // Older versions could register a check failure for a tool refused before dispatch.
    // Preserve its history and excuse only this invocation's matching failure.
    if (fs.existsSync(path.join(dir, 'quality-failed-' + id + '-' + kind)) && !fs.existsSync(path.join(dir, 'quality-held-' + id))) {
      mark(dir, 'quality-held-' + id);
    }
  }
}

/** A check can verify only failures known when that specific check was about to run. */
export function admitQualityCheck(directory: string, session: string, call: string, tool: string, input: unknown) {
  const ui = isBuildUiTest(tool);
  const kinds = (input as {kinds?: unknown} | null)?.kinds;
  const targets = runtimeStatus.test(tool) ? ['preview-runtime'] : ui ? uiTestGoals(input, undefined, false) : Array.isArray(kinds) && kinds.length ? kinds : undefined;
  const eligible = unresolvedQuality(directory, session).filter(row =>
    targets ? targets.includes(row.kind) : !row.kind.startsWith('ui-'));
  mark(storage(directory, session), 'quality-admission-' + callId(session, call), eligible.map(row => row.id).join('\n'));
}

// Store a command fingerprint only for checks with explicit structured evidence.
// A missing script can subsequently be supplied by a newly created package.json.
export function qualityCommandLabels(output?: string) {
  const receipt = resultPayload(output) as { checks?: {kind?: string; command?: string; status?: string; summary?: string}[] };
  const labels = new Map<string, string>();
  if (Array.isArray(receipt?.checks)) for (const check of receipt.checks) {
    if (!check?.kind || !/^(typecheck|build|lint|test)$/.test(check.kind)) continue;
    if (check.status === 'skipped' && check.summary === 'No command configured.') labels.set(check.kind, 'missing-script');
    else if (typeof check.command === 'string') labels.set(check.kind, hash(check.command.trim()));
  }
  return labels;
}

function admitEquivalentShell(dir: string, directory: string, session: string, id: string, workspace: string, input: unknown) {
  const parsed = parseBuildPackageCheck(input);
  if (!parsed || path.resolve(workspace, parsed.workdir) !== path.resolve(workspace)) return;
  const command = argsOf(input).command;
  if (typeof command !== 'string' || /[|;]/.test(command)) return;
  const match = /^(npm|pnpm|yarn|bun)(?:\.cmd)?(?: run)? (test|lint|typecheck|type-check|build)$/.exec(command.trim());
  if (!match || (match[1] === 'npm' && match[2] !== 'test' && !command.includes(' run '))) return;
  const kind = match[2] === 'type-check' ? 'typecheck' : match[2];
  const eligible = unresolvedQuality(directory, session).filter(row => {
    if (row.kind !== kind) return false;
    const label = optional(dir, 'quality-failed-' + row.id + '-' + kind);
    return label === 'missing-script' || label === hash(command.trim());
  });
  if (eligible.length) {
    mark(dir, 'quality-admission-' + id, eligible.map(row => row.id).join('\n'));
    mark(dir, 'shell-quality-' + id, kind);
  }
}

export function recordQualityChecks(directory: string, session: string, call: string, failed: string[], passed: string[], labels?: Map<string, string>) {
  const dir = storage(directory, session);
  for (const kind of failed) {
    if (!/^(?:[a-z-]{1,40}|ui-[a-f0-9]{64})$/.test(kind)) continue;
    const id = qualityFailureId(session, call, kind);
    mark(dir, 'quality-failed-' + id + '-' + kind, labels?.get(kind));
  }
  if (passed.length) {
    const receipt = 'quality-resolution-' + callId(session, call);
    // Both the CLI and desktop may report this result. A concurrent older run
    // finishing late cannot settle a failure that occurred after its admission.
    if (optional(dir,receipt) === undefined) {
      const admitted = optional(dir, 'quality-admission-' + callId(session, call));
      // Older versions have no admission. Honor an existing resolution below,
      // otherwise wait for a fresh run before crediting old successful results.
      if (admitted === undefined) return;
      const eligible = new Set(admitted.split('\n'));
      const covered = unresolvedQuality(directory, session).filter(row => eligible.has(row.id) && passed.includes(row.kind)).map(row => row.id);
      mark(dir, receipt, covered.join('\n'));
    }
    for (const id of (optional(dir, receipt) ?? '').split('\n')) {
      if (idPattern.test(id)) mark(dir, 'quality-verified-' + id);
    }
  }
}

export function outstandingPreviewSteps(directory: string, session: string): string[] {
  const dir = storage(directory, session);
  const labels = new Set<string>();
  for (const row of unresolvedQuality(directory, session)) {
    if (!row.kind.startsWith('ui-')) continue;
    const label = optional(dir, 'quality-failed-' + row.id + '-' + row.kind);
    if (label && /^step \d{1,2} \((?:expect_text|click|type|press_key)\)$/.test(label)) labels.add(label);
  }
  return [...labels];
}

export function outstandingCheckGuidance(directory: string, session: string, kinds: string[]): string {
  const instructions: string[] = [];
  const project = kinds.filter(kind => kind !== 'preview-runtime' && !kind.startsWith('ui-'));
  if (project.length) instructions.push('Rerun the outstanding project checks (' + project.join(', ') + ').');
  if (kinds.includes('preview-runtime')) instructions.push(runtimeRecoveryGuidance);
  if (kinds.some(kind => kind.startsWith('ui-'))) {
    const labels = outstandingPreviewSteps(directory, session);
    instructions.push('Inspect the preview and verify the outstanding interaction' +
      (labels.length ? ' at ' + labels.join(', ') : '') + ' using run_ui_interaction_test.');
  }
  return instructions.join(' ');
}

export function uiTestGoals(input: unknown, output: string | undefined, failed: boolean) {
  return uiTestEvidence(input,output,failed).goals.map(goal => 'ui-' + hash(goal));
}

function uiInputDigest(input: unknown): string {
  const actions = (input as {actions?: unknown} | null)?.actions;
  const fields = ['type','key','text','selector','label','role','value','exact','nth','ms','modifiers'];
  return hash(JSON.stringify(Array.isArray(actions) ? actions.map(action =>
    action && typeof action === 'object' ? fields.map(field => action[field]) : action) : null));
}

/** Repeated desktop and CLI events share the same invocation-bound receipts. */
export function recordUiTest(directory: string, session: string, call: string, input: unknown, output: string | undefined, failed: boolean, keepGoals: boolean) {
  const dir = storage(directory, session), id = callId(session, call);
  const admitted = optional(dir, 'ui-call-' + id);
  if (!admitted || wasBuildActionHeld(directory, session, call)) return;
  if (admitted !== uiInputDigest(input)) {
    if (input !== undefined) mark(dir, 'effect-' + hash('ui-conflict:' + id));
    return;
  }
  const evidence = uiTestEvidence(input, output, failed);
  if (failed && evidence.effects === 'unknown') mark(dir, 'effect-' + id);
  if (failed && evidence.effects === 'dispatched') mark(dir, 'ui-dispatched-' + id);
  if (keepGoals) {
    const goals = evidence.goals.map(goal => 'ui-' + hash(goal));
    const labels = new Map([...evidence.stepLabels].map(([goal, label]) => ['ui-' + hash(goal), label] as const));
    recordQualityChecks(directory, session, call, failed ? goals : [], failed ? [] : goals, labels);
  }
}

export function wasBuildActionHeld(directory: string | undefined, session: string, call: string): boolean {
  return !!(directory && session && call && fs.existsSync(path.join(storage(directory, session), 'held-' + callId(session, call))));
}

export function recordBuildActionHeld(directory: string, session: string, call: string): void {
  mark(storage(directory, session), 'held-' + callId(session, call));
}

export function buildRecoveryGuardReady(directory: string | undefined, session: string, call: string): boolean {
  return !!(directory && session && call && fs.existsSync(path.join(storage(directory, session), 'admitted-' + callId(session, call))));
}

function reviewId(session: string, ids: string[]): string {
  return hash(JSON.stringify([session, ids]));
}

export function pendingBuildActionReview(directory: string, session: string): string | undefined {
  const { ambiguous } = loadBuildRecoveryState(directory, session);
  return ambiguous.length ? reviewId(path.basename(storage(directory, session)), ambiguous) : undefined;
}

function grantKey(key: string, failureIds: string[]) {
  return hash(JSON.stringify([key, [...failureIds].sort()]));
}

function recheckReview(directory: string, session: string) {
  const files = list(storage(directory, session)), state = pending(files);
  if (state.ambiguous.length || !state.failures.size) return;
  const grants = [...state.failures].map(([key, ids]) => grantKey(key, ids)).sort();
  const review = hash(JSON.stringify(['recheck', path.basename(storage(directory, session)), grants]));
  return { review, grants, available: grants.filter(grant => !files.includes('rechecking-' + grant)) };
}

export function pendingBuildCheckRecheck(directory: string, session: string): string | undefined {
  const current = recheckReview(directory, session);
  return current?.available.length ? current.review : undefined;
}

export function authorizeBuildCheckRecheck(directory: string, session: string, reviewId: string): void {
  if (!directory || !session || !idPattern.test(reviewId)) throw new Error('Invalid failed Build check.');
  const current = recheckReview(directory, session);
  if (current?.review !== reviewId || !current.available.length) throw new Error('The pending checks changed or their recheck was already used.');
  const dir = storage(directory, session);
  for (const grant of current.available) mark(dir, 'authorized-' + grant);
}

export function acknowledgeBuildActionReview(directory: string, session: string, review: string): void {
  if (!directory || !session || !idPattern.test(review)) throw new Error('Invalid Build action review.');
  const dir = storage(directory, session);
  const files = list(dir);
  const { ambiguous } = pending(files);
  const allEffects = hash(JSON.stringify(files.filter(file => file.startsWith('effect-')).sort()));
  const saved = optional(dir, 'review-' + review);
  const [snapshot, ...ids] = saved === undefined ? [allEffects, ...ambiguous] : saved.split('\n');
  if (snapshot !== allEffects || !ids.length || !ids.every(id => idPattern.test(id)) || reviewId(path.basename(dir), ids) !== review || ambiguous.some(id => !ids.includes(id))) {
    throw new Error('The pending shell effects changed. Review the current actions.');
  }
  // Save the exact snapshot before acknowledging individual effects, permitting
  // a retry after interruption without clearing a newly arrived effect.
  if (saved === undefined) mark(dir, 'review-' + review, [snapshot, ...ids].join('\n'));
  for (const id of ids) mark(dir, 'acknowledged-' + id);
}

function shellFingerprint(input: unknown) {
  const { command, workdir } = argsOf(input);
  return typeof command === 'string' ? hash(JSON.stringify([command, workdir ?? ''])) : undefined;
}

// Keep only hashes on disk. A changed description, quoting a shell wrapper or
// resuming the runner must not turn a failed operation into a fresh action.
function replayKey(tool: string, input: unknown, workspace: string): string {
  if (isRecoveryShellTool(tool)) {
    let command = String(argsOf(input).command ?? '').trim();
    const wrapper = /^(?:(?:ba)?sh(?:\.exe)?\s+-(?:lc|c)|cmd(?:\.exe)?\s+\/c|(?:pwsh|powershell)(?:\.exe)?\s+-command)\s+/i;
    while (wrapper.test(command)) command = command.replace(wrapper, '').trim().replace(/^(["'])(.*)\1$/s, '$2').trim();
    const workdir = argsOf(input).workdir;
    const cwd = path.resolve(workspace, typeof workdir === 'string' ? workdir : '.');
    return 'shell-' + hash(JSON.stringify([cwd, commandWords({ command })?.join(' ') ?? command]));
  }
  if (isBuildUiTest(tool)) return 'ui-' + uiInputDigest(input);
  return 'tool-' + hash(JSON.stringify([tool, input], (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value));
}

export function wasBuildActionInspected(directory: string, session: string, call: string): boolean {
  return fs.existsSync(path.join(storage(directory, session), 'inspected-' + callId(session, call)));
}

function inspectionTargets(dir: string, effects: string[], tool: string, input: unknown, workspace: string) {
  // Reading stored output alone cannot establish what the action did. Inspect
  // current state, and for known file/UI operations inspect that specific surface.
  const file = argsOf(input).filePath;
  const readTarget = tool === 'read' && typeof file === 'string' ? hash(path.resolve(workspace, file)) : undefined;
  return effects.flatMap(id => {
    const mutation = optional(dir, 'mutation-' + id)?.split('\n');
    if (mutation) {
      const [name] = mutation;
      const [key, target] = mutation[2] ? mutation.slice(2) : optional(dir, 'mutation-input-' + id)?.split('\n') ?? [];
      if (runtimeLifecycle.test(name)) return []; // The status check has a stronger, dedicated receipt.
      if (target && target !== readTarget) return [];
      if (['edit', 'write'].includes(name) && !readTarget) return [];
      if (/(?:^|_)workboard_/.test(name) && !/(?:^|_)workboard_(?:show|list)$/.test(tool)) return [];
      if (/(?:^|_)subagent_/.test(name) && !/(?:^|_)subagent_(?:get|list|diagnose|progress|wait|wait_many)$/.test(tool)) return [];
      return [{ id, key: key || 'legacytool-' + hash(name) }];
    }
    const ui = optional(dir, 'ui-call-' + id);
    if (ui) return /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}get_page_snapshot$/.test(tool) ? [{ id, key: 'ui-' + ui }] : [];
    const shell = optional(dir, 'admitted-' + id)?.split('\n');
    if (!shell || !idPattern.test(shell[1])) return [];
    return [{ id, key: shell.find(line => /^shell-[a-f0-9]{64}$/.test(line)) ?? 'legacy-' + shell[1] }];
  });
}

// On an upgraded installation, consult historical tool results only for an
// unresolved shell invocation the old plugin admitted without a check key.
export function hasLegacyBuildEffect(directory: string | undefined, session: string, call: string): boolean {
  if (!directory || !session || !call) return false;
  const dir = storage(directory, session), id = callId(session, call);
  if (!fs.existsSync(path.join(dir, 'effect-' + id))) return false;
  const admitted = optional(dir, 'admitted-' + id)?.split('\n');
  return admitted?.[0] === '' && idPattern.test(admitted[1]) && pending(list(dir)).ambiguous.includes(id);
}

export function recordBuildShellOutcome(directory: string | undefined, session: string, call: string, tool: string,
    input: unknown, outcome: { status: 'completed' | 'error'; exitCode?: number }): string | undefined {
  if (!directory || !session || !call || !isRecoveryShellTool(tool) || wasBuildActionHeld(directory, session, call)) return;
  const dir = storage(directory, session);
  const id = callId(session, call);
  const exit = outcome.exitCode;
  const admitted = optional(dir, 'admitted-' + id)?.split('\n');
  const seen = shellFingerprint(input);
  const parsedKey = recoveryCheckKey(input);
  if (admitted && seen && seen !== admitted[1] && (!parsedKey || parsedKey !== admitted[0])) {
    // Two command bodies cannot legitimately own the same invocation ID.
    // Keep this conflict separate from any classified check for that ID.
    const name = 'effect-' + hash('conflict:' + id);
    if (!fs.existsSync(path.join(dir, name))) mark(dir, name);
    return;
  }
  const checkKey = parsedKey ?? (!seen && admitted?.[0] && idPattern.test(admitted[0]) ? admitted[0] : undefined);
  if (outcome.status === 'error' || (Number.isInteger(exit) && exit !== 0)) {
    if (isRecoveryDiagnosticCommand(input)) {
      if (seen && seen === admitted?.[1] && fs.existsSync(path.join(dir, 'effect-' + id))) mark(dir, 'diagnostic-' + id);
      return;
    }
    const key = Number.isInteger(exit) && exit !== 0 ? checkKey : undefined;
    if (key && fs.existsSync(path.join(dir, 'effect-' + id)) && !admitted?.[0]) {
      // The old admission bound the original command and working directory. Never
      // upgrade a missing or reviewed receipt, or infer its key from a proposed retry.
      if (!seen || admitted?.[1] !== seen || fs.existsSync(path.join(dir, 'acknowledged-' + id))) return;
    }
    const name = key ? 'failed-' + id + '-' + key : 'effect-' + id;
    if (!fs.existsSync(path.join(dir, name))) mark(dir, name);
  } else if (exit === 0) {
    if (!checkKey || !admitted || admitted[0] !== checkKey) return;
    const kind = optional(dir, 'shell-quality-' + id);
    if (kind && seen === admitted[1]) recordQualityChecks(directory, session, call, [], [kind]);
    for (const prior of admitted.slice(2)) {
      if (idPattern.test(prior) && !fs.existsSync(path.join(dir, 'passed-' + prior))) mark(dir, 'passed-' + prior);
    }
    if (kind && seen === admitted[1] && !pendingQualityChecks(directory, session).includes(kind)) return kind;
  }
}

type ApprovedPaths = () => string[] | undefined;
type FileRead = { file: string; digest: string | null; failures: string; observed?: string };
const observationTool = (tool: string, input: unknown) => /^(?:read|glob|grep|list|ls)$/.test(tool)
  || /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}(?:get_runtime_status|get_runtime_logs|get_terminal_snapshot|get_git_summary|get_page_snapshot|get_prior_result)$/.test(tool)
  || /^(?:(?:mcp__)?node[-_]tools_{1,2})?(?:app_connector_(?:list|discover|execute)|workboard_(?:list|show)|subagent_(?:targets|list|get|wait|wait_many|diagnose|progress))$/.test(tool) && isObservationTool(tool, input);

function fileSnapshot(root: string, filePath: unknown, allowed?: string[]): { file: string; digest: string | null; body: string } | undefined {
  if (typeof filePath !== 'string') return;
  const file = path.resolve(root, filePath);
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)
      || (allowed && !allowed.some(target => path.resolve(root, target) === file))) return;
  try {
    let existing = file;
    while (!fs.lstatSync(existing, { throwIfNoEntry: false }) && existing !== root) existing = path.dirname(existing);
    if (path.relative(existing, fs.realpathSync(existing))) return;
    if (existing !== file) return { file, digest: null, body: '' };
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 512 * 1024 || path.relative(file, fs.realpathSync(file))) return;
    const bytes = fs.readFileSync(file);
    const body = bytes.toString('utf8');
    if (bytes.includes(0) || !bytes.equals(Buffer.from(body))) return;
    return { file, digest: hash(body), body };
  } catch { return; }
}

// Shell commands and UI tests have their own recovery protocols. Remaining
// mutations use the same persistent effect review when the result is uncertain.
export function isGeneralBuildAction(tool: string, input: unknown, scopedProject = !!process.env.OPENDESKMATE_WEB_PROJECT_URL): boolean {
  return !isRecoveryShellTool(tool) && !isObservationTool(tool, input, scopedProject) && !isBuildUiTest(tool);
}

function nativeEditProof(workspace: string | undefined, tool: string, input: unknown, allowed?: string[]) {
  if (!workspace || (tool !== 'edit' && tool !== 'write')) return;
  const file = fileSnapshot(workspace, argsOf(input).filePath, allowed);
  if (file && (file.digest !== null || tool === 'edit')) return hash(JSON.stringify([file.file, file.digest]));
}

export function recordFailedBuildAction(directory: string | undefined, workspace: string | undefined, session: string, call: string,
    tool: string, input: unknown, checkpoint?: string): 'unprotected' | 'held' | 'unchanged' | 'review' {
  if (!directory || !session || !call) return 'unprotected';
  if (wasBuildActionHeld(directory, session, call)) return 'held';
  if (checkpoint && ['edit', 'write', 'apply_patch'].includes(tool)) {
    const refused = optional(path.join(checkpoint, 'held-edits'), hash(call) + '.json');
    if (refused && JSON.parse(refused).tool === tool) return 'held';
  }
  const dir = storage(directory, session), id = callId(session, call);
  const admission = optional(dir, 'mutation-' + id)?.split('\n');
  if (admission?.[0] !== tool) return 'unprotected';
  if (!admission[2] && input && typeof input === 'object' && Object.keys(input).length) {
    const file = argsOf(input).filePath;
    const target = workspace && typeof file === 'string' && ['write', 'edit'].includes(tool) ? hash(path.resolve(workspace, file)) : '';
    mark(dir, 'mutation-input-' + id, [replayKey(tool, input, workspace ?? ''), target].join('\n'));
  }

  // Capture the first terminal observation once. An old event can be delivered
  // again after the agent has already repaired this file in another tool call.
  const receipt = 'mutation-failure-' + id;
  let decision = optional(dir, receipt);
  if (decision === undefined) {
    const unchanged = !!admission[1] && nativeEditProof(workspace, tool, input) === admission[1];
    mark(dir, receipt, unchanged ? 'unchanged' : 'review');
    decision = optional(dir, receipt);
  }
  if (decision === 'unchanged') return 'unchanged';
  if (decision !== 'review') throw new Error('Invalid failed Build action receipt.');
  if (!fs.existsSync(path.join(dir, 'effect-' + id))) mark(dir, 'effect-' + id);
  return 'review';
}

export function buildActionRecovery(directory: string | undefined, workspace: string, approved: ApprovedPaths) {
  const reads = new Map<string, FileRead>();
  const uiInspections = new Map<string, string[]>();
  const runtimeInspections = new Map<string, string[]>();
  const inspections = new Map<string, { tool: string; input: unknown; targets: { id: string; key: string }[]; checks: string[] }>();
  const diagnostics = new Map<string, string>();
  function rememberFailure(session: string, call: string, tool: string, output: string, exit?: number, pendingEffects?: ReadonlySet<string>) {
    if (!session || !call || !output && exit === undefined) return;
    const id = callId(session, call);
    if (pendingEffects && (!pendingEffects.has(id) || diagnostics.has(id))) return;
    if (!diagnostics.has(id) && diagnostics.size >= 128) diagnostics.delete(diagnostics.keys().next().value!);
    diagnostics.set(id, describeRepeatedResult(tool, output, true, exit));
  }
  const requested = new Map<string, { tool: string; args: Args; read?: FileRead; expected?: string; repairGrants?: string[]; observedAfterEdit?: string }>();
  function rememberRead(session: string, read: FileRead) {
    if (reads.size >= 128) reads.delete(reads.keys().next().value!);
    reads.set(session + '\0' + read.file, read);
  }
  function before(session: string, call: string, tool: string, input: unknown) {
    const args = argsOf(input);
    const shell = isRecoveryShellTool(tool);
    if (!directory || !session || !call) {
      if (shell || isBuildUiTest(tool)) throw new Error(BUILD_REPLAY_HELD + ' Could not establish the task and tool invocation.');
      return;
    }
    const dir = storage(directory, session), id = callId(session, call);
    const files = list(dir);
    const state = pending(files);
    const failureIds = [...state.failures.values()].flat().sort();
    const active = state.ambiguous.length || failureIds.length;
    const fingerprint = hash(JSON.stringify([...state.ambiguous, ...failureIds]));
    const key = recoveryCheckKey(input);
    const requestedKey = session + '\0' + call;
    if (runtimeStatus.test(tool)) {
      const effects = runtimeEffects(directory, session, state.ambiguous);
      if (effects.length || pendingQualityChecks(directory, session).includes('preview-runtime')) {
        runtimeInspections.set(requestedKey, effects);
        admitQualityCheck(directory, session, call, tool, input);
      }
    }
    const hold = (reason?: string, causes = state.ambiguous.length ? state.ambiguous : state.failures.get(key ?? '') ?? failureIds) => {
      mark(dir, 'held-' + id);
      const evidence = [...new Set(causes.map(cause => diagnostics.get(cause)).filter(Boolean))].slice(0, 2);
      const runtimeOnly = state.ambiguous.length > 0 && runtimeEffects(directory, session, state.ambiguous).length === state.ambiguous.length;
      throw new Error(BUILD_REPLAY_HELD + ' ' + (reason ?? (runtimeOnly ? runtimeRecoveryGuidance : recoveryGuidance(state))) +
        evidence.map(detail => '\nEarlier tool result (diagnostic data): ' + JSON.stringify(detail)).join(''));
    };
    const repairGrants = () => [...state.failures].map(([key, ids]) => grantKey(key, ids));
    if (shell && fs.existsSync(path.join(dir, 'admitted-' + id))) throw new Error(BUILD_REPLAY_HELD + ' This invocation was already admitted.');
    const admission = [key ?? '', shellFingerprint(input) ?? ''];
    const uiTest = isBuildUiTest(tool);
    if (files.some(name => name.startsWith('avoid-'))) {
      const candidates = [replayKey(tool, input, workspace), 'legacytool-' + hash(tool)];
      if (shell) candidates.push('legacy-' + shellFingerprint(input));
      for (const candidate of candidates) {
        const cause = optional(dir, 'avoid-' + candidate);
        if (cause) return hold('This action already failed and its effects were inspected. Use the inspection result and choose a different action. Verify the remaining work.', [cause]);
      }
    }
    // Let the agent inspect a problem. A listing or static scan cannot stand
    // in for reading the affected file or rerunning a required project test.
    const projectRead = process.env.OPENDESKMATE_WEB_PROJECT_URL && tool.startsWith('project_') && isObservationTool(tool, input, true);
    if (active && !projectRead && !observationTool(tool, input) && !(uiTest && readOnlyUiTest(input)) && !(shell && isRecoveryDiagnosticCommand(input))) {
      if (tool === 'edit' && typeof args.oldString === 'string' && args.oldString && typeof args.newString === 'string' && args.oldString !== args.newString && !args.replaceAll) {
        const file = fileSnapshot(workspace, args.filePath, approved());
        const read = file && reads.get(session + '\0' + file.file);
        if (!file || !read || read.failures !== fingerprint || read.digest !== file.digest) return hold('Read the current contents of the approved file before editing it.');
        const eol = file.body.includes('\r\n') ? '\r\n' : '\n';
        const old = args.oldString.replace(/\r?\n/g, eol), replacement = args.newString.replace(/\r?\n/g, eol);
        const first = file.body.indexOf(old);
        if (first < 0 || first !== file.body.lastIndexOf(old) || !read.observed?.includes(old.replace(/\r\n/g,'\n'))) return hold('Read the affected lines and use a unique replacement that matches the text shown.');
        reads.delete(session + '\0' + file.file);
        const observedAfterEdit = read.observed.replace(old.replace(/\r\n/g, '\n'), () => replacement.replace(/\r\n/g, '\n')).slice(0, 128 * 1024);
        requested.set(requestedKey, { tool, args, read, expected: hash(file.body.slice(0, first) + replacement + file.body.slice(first + old.length)),
          repairGrants: repairGrants(), observedAfterEdit });
      } else if (tool === 'write' && !state.ambiguous.length && typeof args.content === 'string' && args.content.length <= 512 * 1024) {
        const allowed = approved();
        const file = fileSnapshot(workspace, args.filePath, allowed);
        const prior = file && reads.get(session + '\0' + file.file);
        const inspected = prior && prior.failures === fingerprint && prior.digest === file?.digest;
        // A newly requested, explicitly scoped output can be created without first
        // reading a nonexistent file. For other creations a targeted missing read is required.
        if (!file || args.content === file.body || (!inspected && !(file.digest === null && allowed?.length))) return hold();
        if (file.digest !== null && !prior?.observed?.includes(file.body.replace(/\r\n/g, '\n'))) return hold();
        reads.delete(session + '\0' + file.file);
        requested.set(requestedKey, { tool, args, read: { file: file.file, digest: file.digest, failures: fingerprint }, expected: hash(args.content), repairGrants: repairGrants() });
      } else if (shell && !state.ambiguous.length && key && state.failures.has(key)) {
        const ids = state.failures.get(key)!.sort(), grant = grantKey(key, ids);
        // v0.6.6 saved one repair receipt for the whole set. Carry that verified
        // repair to each original check before a passing rerun changes the set.
        if (!fs.existsSync(path.join(dir, 'repair-grant-' + grant)) && fs.existsSync(path.join(dir, 'repaired-' + fingerprint))) {
          for (const priorGrant of repairGrants()) mark(dir, 'repair-grant-' + priorGrant);
        }
        if (files.includes('rechecking-' + grant)) return hold('A rerun of this check has already been admitted for this repair. Inspect its result before requesting another.');
        if (!files.includes('authorized-' + grant) && !fs.existsSync(path.join(dir, 'repair-grant-' + grant))) {
          // A transient failure may need no file edit. Permit one diagnostic
          // rerun per distinct observation for this check, across runner restarts.
          const prefix = 'check-observation-' + grant + '-';
          const fresh = files.filter(name => name.startsWith(prefix)).some(name =>
            mark(dir, 'used-observation-' + key + '-' + name.slice(prefix.length)));
          if (!fresh) return hold('Inspect the affected file, logs or runtime status for new evidence, or repair the cause before rerunning this check.');
        }
        if (!mark(dir, 'rechecking-' + grant)) return hold('A rerun of this check has already been admitted for this repair. Inspect its result before requesting another.');
        admission.push(...ids);
      } else if (state.ambiguous.length || !runtimeLifecycle.test(tool) || !repairGrants().every(grant =>
        files.some(name => name.startsWith('check-observation-' + grant + '-')))) return hold();
    }
    const pendingUi = files.filter(name => name.startsWith('ui-dispatched-') && !files.includes('ui-inspected-' + name.slice('ui-dispatched-'.length)));
    if (uiTest) {
      if (pendingUi.length && !readOnlyUiTest(input)) {
        return hold('Earlier steps already ran before the UI check failed. Inspect the failed step and get a fresh page snapshot before choosing a different approach. Check any persistent effect before repeating an interaction.',
          pendingUi.map(name => name.slice('ui-dispatched-'.length)));
      }
      if (!mark(dir, 'ui-call-' + id, uiInputDigest(input))) throw new Error(BUILD_REPLAY_HELD + ' This interaction test was already admitted.');
    } else if (pendingUi.length && /^(?:mcp__)?build[-_]runtime[-_]tools_{1,2}get_page_snapshot$/.test(tool)) {
      if (uiInspections.size >= 128) uiInspections.delete(uiInspections.keys().next().value!);
      uiInspections.set(requestedKey, pendingUi);
    }
    if (shell) {
      if (key) admitEquivalentShell(dir, directory, session, id, workspace, input);
      admission.push(replayKey(tool, input, workspace));
      if (!mark(dir, 'admitted-' + id, admission.join('\n'))) throw new Error(BUILD_REPLAY_HELD + ' This invocation was already admitted.');
      requested.set(requestedKey, { tool, args });
    } else if (isGeneralBuildAction(tool, input)) {
      const proof = (tool === 'edit' || tool === 'write') ? nativeEditProof(workspace, tool, input, approved()) : undefined;
      const target = ['write', 'edit'].includes(tool) && typeof args.filePath === 'string' ? hash(path.resolve(workspace, args.filePath)) : '';
      if (!mark(dir, 'mutation-' + id, [tool, proof ?? '', replayKey(tool, input, workspace), target].join('\n'))) throw new Error(BUILD_REPLAY_HELD + ' This invocation was already admitted.');
    } else if (active && tool === 'read') {
      const file = fileSnapshot(workspace, args.filePath, approved());
      if (file) {
        const read = { file: file.file, digest: file.digest, failures: fingerprint };
        if (file.digest === null) rememberRead(session, read); // Confirmed by the host, even if the native read throws.
        else requested.set(requestedKey, { tool, args, read });
      }
    }
    const liveInspection = observationTool(tool, input) && !/(?:^|_)get_prior_result$/.test(tool)
      || shell && isRecoveryDiagnosticCommand(input) && !/^(?:pwd|get-location|git\s+--version)$/i.test(String(args.command).trim());
    if (active && liveInspection) {
      const targets = inspectionTargets(dir, state.ambiguous, tool, input, workspace);
      const checks = repairGrants();
      if (targets.length || checks.length) {
        if (inspections.size >= 128) inspections.delete(inspections.keys().next().value!);
        inspections.set(requestedKey, { tool, input, targets, checks });
      }
    }
  }
  function after(session: string, call: string, tool: string, result?: { metadata?: { exit?: number; exitCode?: number }; output?: string; content?: { type: string; text?: string }[]; isError?: boolean }) {
    const key = session + '\0' + call;
    const inspection = inspections.get(key);
    inspections.delete(key);
    if (directory && inspection?.tool === tool && result && !result.isError) {
      const output = result.output || (result.content?.length ? JSON.stringify(result.content) : '');
      const exit = result.metadata?.exit ?? result.metadata?.exitCode;
      if (output.trim() && (!isRecoveryShellTool(tool) || exit === 0)
          && !observedToolOutcome({ status: 'completed', input: inspection.input, output, metadata: result.metadata }, tool).failure) {
        const dir = storage(directory, session);
        for (const target of inspection.targets) {
          // Install replay protection before releasing the wider hold. Only
          // failures present at inspection start are covered. Checks stay open.
          mark(dir, 'avoid-' + target.key, target.id);
          mark(dir, 'inspected-' + target.id, callId(session, call));
        }
        for (const grant of inspection.checks) mark(dir, 'check-observation-' + grant + '-' + hash(output.trim()));
      }
    }
    const runtime = runtimeInspections.get(key);
    runtimeInspections.delete(key);
    if (directory && runtime && runtimeStatus.test(tool) && !result?.isError) {
      const output = result?.output || JSON.stringify(result?.content);
      if (!observedToolOutcome({ status: 'completed', output }, tool).failure) {
        const state = (resultPayload(output) as { snapshot: { runtime: { status: string; healthy?: boolean } } }).snapshot.runtime;
        if (state.status !== 'starting') {
          const running = state.status === 'running' && state.healthy !== false;
          // Record the outstanding verification before unlocking a correction. Only
          // effects already present when this inspection began can be reconciled.
          if (process.env.OPENDESKMATE_QUALITY_RECEIPTS === '1') {
            recordQualityChecks(directory, session, call, runtime.length && !running ? ['preview-runtime'] : [], running ? ['preview-runtime'] : []);
          }
          for (const id of runtime) mark(storage(directory, session), 'runtime-observed-' + id);
        }
      }
    }
    const inspected = uiInspections.get(key);
    uiInspections.delete(key);
    if (directory && inspected && !result?.isError && !observedToolOutcome({status:'completed',output:result?.output || JSON.stringify(result?.content)}, tool).failure) {
      for (const name of inspected) mark(storage(directory, session), 'ui-inspected-' + name.slice('ui-dispatched-'.length));
    }
    const entry = requested.get(key);
    if (!entry || entry.tool !== tool) return;
    requested.delete(key);
    if (isRecoveryShellTool(tool)) {
      const exit = result?.metadata?.exit ?? result?.metadata?.exitCode;
      if (exit !== undefined && exit !== 0) rememberFailure(session, call, tool, result?.output ?? '', exit);
      if (Number.isInteger(exit)) recordBuildShellOutcome(directory, session, call, tool, entry.args, { status: 'completed', exitCode: exit });
    } else if (directory && entry.read && result && (tool !== 'read' || result.output?.trim())) {
      const current = fileSnapshot(workspace, entry.args.filePath, approved());
      if (!current) return;
      if (tool === 'read' && current.digest === entry.read.digest) {
        const output = result.output!.slice(0, 128 * 1024).replace(/\r\n/g,'\n').replace(/^\d+: /gm, '');
        rememberRead(session, { ...entry.read, observed: output });
      } else if ((tool === 'edit' || tool === 'write') && entry.expected === current.digest && current.digest !== entry.read.digest) {
        // A verified edit preserves knowledge of the other lines the agent just
        // read. A concurrent change invalidates this snapshot on the next edit.
        if (entry.observedAfterEdit !== undefined) {
          rememberRead(session, { ...entry.read, digest: current.digest, observed: entry.observedAfterEdit });
        }
        const dir = storage(directory, session);
        for (const grant of entry.repairGrants ?? []) mark(dir, 'repair-grant-' + grant);
        // A later tool event can classify an ambiguous failure as a project check.
        mark(dir, 'repaired-' + entry.read.failures);
      }
    }
  }
  return { before, after, rememberFailure };
}
