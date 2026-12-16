import type { BuildQualityCheckRun, TaskMessage } from '@accomplish/shared';
import { isRecoveryShellTool, parseBuildPackageCheck } from '@main/opencode/build-check-command';
import { isBuildQualityCheckTool, isBuildUiTest, observedToolOutcome, resultPayload } from '@main/opencode/tool-outcome';
import { getConversationPlan, messageRecord as record } from './conversation-plan';
export { formatPlanStatusLabel, parsePlanItemsFromAssistantContent, type ParsedPlanItem } from './conversation-plan';

export type RecordedCheckStatus = 'passed' | 'failed' | 'running' | 'incomplete';
export type BuildRecordedCheck = { key: string; label: string; status: RecordedCheckStatus; detail?: string };

function identifyCheck(tool: string, input: unknown) {
  if (isRecoveryShellTool(tool.toLowerCase())) {
    const command = parseBuildPackageCheck(input);
    return command && { key: JSON.stringify(command), label: command.words.join(' '), shell: true };
  }
  const label = isBuildUiTest(tool) ? 'UI interaction test' : isBuildQualityCheckTool(tool) ? 'Project checks' : null;
  if (!label) return;
  const args = record(input);
  const scope = isBuildUiTest(tool)
    ? args?.actions
    : Array.isArray(args?.kinds) ? [...args.kinds].sort() : undefined;
  return { key: JSON.stringify([label, scope]), label, shell: false };
}

export function manualCheckForTurn(
  run: BuildQualityCheckRun | null | undefined,
  progress: { promptTimestamp?: string; checks: BuildRecordedCheck[] },
  diffSignature?: string,
  nextPromptTime?: string,
) {
  if (run?.trigger !== 'manual') return;
  if (progress.promptTimestamp && run.startedAt < progress.promptTimestamp) return;
  if (nextPromptTime && (!progress.promptTimestamp || run.startedAt >= nextPromptTime)) return;
  if (run.diffSignature) return run.diffSignature === diffSignature ? run : undefined;
  if (!progress.checks.some(check => check.label === 'Project checks')) return run;
}

export interface BuildProgressRow {
  start: number;
  end: number;
  latest: boolean;
}

// Restored messages with the same timestamp are sorted by ID. Include a
// receipt sorted before its prompt, unless a previous prompt owns that time.
function turnStart(messages: TaskMessage[], promptIndex: number) {
  let start = promptIndex;
  while (start > 0 && messages[start - 1].timestamp === messages[promptIndex].timestamp) {
    if (messages[start - 1].type === 'user') return promptIndex;
    start--;
  }
  return start;
}

// Anchor summaries to real rows so virtual scrolling, history links and the
// prompt navigator keep their indices. Read receipts from the unfiltered turn.
export function buildProgressRows(
  messages: TaskMessage[],
  visible: TaskMessage[],
  hidden: ReadonlyMap<string, string>,
  working: boolean,
  isEditedFiles: (message: TaskMessage) => boolean,
) {
  const rows = new Map<string, BuildProgressRow>();
  const shown = new Set(visible.map(message => message.id));
  let end = messages.length;
  for (let index = messages.length - 1; index >= 0; index--) {
    if (index > 0 && messages[index].type !== 'user') continue;
    const start = turnStart(messages, index);
    const latest = end === messages.length;
    if (!latest || !working) {
      let anchor: string | undefined;
      let fallback: string | undefined;
      for (let i = end - 1; i >= start; i--) {
        const message = messages[i];
        if (!shown.has(message.id) || hidden.has(message.id)) continue;
        if (message.type === 'system' && isEditedFiles(message)) {
          anchor = message.id;
          break;
        }
        if (message.type === 'assistant') anchor ??= message.id;
        if (message.type === 'user' || !fallback) fallback = message.id;
      }
      const id = anchor ?? fallback;
      if (id) rows.set(id, { start, end, latest });
    }
    end = start;
    index = start;
  }
  return rows;
}

export function summarizeBuildProgress(messages: TaskMessage[], working: boolean) {
  let promptIndex = messages.length - 1;
  while (promptIndex >= 0 && messages[promptIndex].type !== 'user') promptIndex--;
  const prompt = messages[promptIndex];
  const turn = prompt ? messages.slice(turnStart(messages, promptIndex)) : messages;
  const calls = new Map<string, { tool: string; input: unknown }>();
  const attempts = new Map<string, { check: BuildRecordedCheck; finished: boolean; native: boolean }>();
  const heldAttempts = new Set<string>();
  for (const message of turn) {
    const execution = message.toolExecution;
    const callId = execution?.callId;
    const precedingCall = callId ? calls.get(callId) : undefined;
    const genericResult = message.toolName === 'tool_result';
    const tool = genericResult ? precedingCall?.tool || '' : message.toolName || '';
    const input = message.toolInput ?? precedingCall?.input;
    if (callId && tool && !genericResult) calls.set(callId, { tool, input });

    if (message.type !== 'tool' && !execution) continue;
    const check = identifyCheck(tool, input);
    if (!check) continue;
    const attemptId = callId ?? message.id;
    if (/^(?:Build held this tool before execution|Build skipped this repeated call)\b/.test(message.content)) {
      heldAttempts.add(attemptId);
      attempts.delete(attemptId);
      continue;
    }
    if (heldAttempts.has(attemptId)) continue;
    const status = execution?.status;
    const prior = attempts.get(attemptId);
    if (prior?.finished && (status === 'started' || genericResult && prior.native)) continue;
    const observed = genericResult && status === 'completed' && !check.shell
      ? observedToolOutcome({ status: 'completed', input: record(input) ?? {}, output: message.content }, tool).status
      : status;
    const quality = isBuildQualityCheckTool(tool) && status !== 'started' ? record(resultPayload(message.content)) : undefined;
    const reported = Array.isArray(quality?.checks) ? quality.checks.map(item => record(item)?.status) : [];
    const skipped = reported.includes('skipped') && reported.every(item => item === 'success' || item === 'skipped');
    const verdict: RecordedCheckStatus = skipped ? 'incomplete'
      : observed === 'error' || (execution?.exitCode !== undefined && execution.exitCode !== 0) ? 'failed'
      : observed === 'started' && working ? 'running'
      : observed === 'completed' && (!check.shell || execution?.exitCode === 0) ? 'passed'
      : 'incomplete';
    attempts.set(attemptId, {
      native: !genericResult,
      finished: status !== 'started',
      check: {
        key: check.key,
        label: check.label,
        status: verdict,
        detail: status !== 'started' ? message.content.slice(0, 4000) : undefined,
      },
    });
  }

  const checks = new Map<string, BuildRecordedCheck>();
  for (const { check } of attempts.values()) checks.set(check.key, check);
  return { plan: getConversationPlan(turn), checks: [...checks.values()], promptId: prompt?.id, promptTimestamp: prompt?.timestamp };
}
