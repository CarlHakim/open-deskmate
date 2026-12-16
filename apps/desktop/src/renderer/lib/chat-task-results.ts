import type { BuildDeliverableCheck, Task, TaskMessage } from '@accomplish/shared';
import { isRecoveryShellTool } from '@main/opencode/build-check-command';
import { resultPayload } from '@main/opencode/tool-outcome';
import { currentConversationTurn, messageRecord } from './conversation-plan';

export type ChatOutputArtifact =
  | { kind: 'file'; path: string; label: string }
  | { kind: 'screenshot'; data: string; label: string };

const outputExtension = /\.(?:png|jpe?g|webp|gif|bmp|pdf|docx|xlsx|pptx|rtf|txt|md|csv|json)$/i;
const rasterData = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const cameraTool = /^(?:(?:mcp__)?(?:node[-_]tools|file[-_]permission)_{1,2})?nodes_camera_snapshot$/i;
const screenshotRequest = /\b(?:screenshots?|snapshots?|screen[ -]?captures?|capture (?:the |my )?screen)\b/i;

function localOutputPath(value: unknown, directory?: string): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return;
  const path = value.trim().replace(/\//g, '\\');
  if (!outputExtension.test(path) || path.startsWith('\\')) return;
  const absolute = /^[a-z]:\\/i.test(path) ? path
    : directory && /^[a-z]:[\\/]/i.test(directory) ? directory.replace(/\//g, '\\').replace(/\\+$/, '') + '\\' + path
    : undefined;
  if (!absolute || absolute.slice(3).split('\\').some(part => !part || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) return;
  return absolute;
}

export function getChatOutputArtifacts(
  messages: readonly TaskMessage[],
  prompt: string,
  directory?: string,
  checks: readonly BuildDeliverableCheck[] = [],
): ChatOutputArtifact[] {
  const files = new Map<string, ChatOutputArtifact>();
  const images = new Map<string, ChatOutputArtifact>();
  const { prompt: latestPrompt } = currentConversationTurn(messages);
  let includeScreenshots = screenshotRequest.test(prompt);
  const toolCalls = new Map<string, TaskMessage>();
  const addFile = (value: unknown, base?: string) => {
    const path = localOutputPath(value, base);
    if (path) files.set(path.toLowerCase(), { kind: 'file', path, label: path.split('\\').pop()! });
  };
  for (const message of messages) {
    if (message.type === 'user') {
      includeScreenshots = screenshotRequest.test(message.content);
      continue;
    }
    if (!message.toolName && message.type !== 'tool') continue;
    const callId = message.toolExecution?.callId;
    const call = callId ? toolCalls.get(callId) : undefined;
    const tool = message.toolName === 'tool_result' ? call?.toolName || '' : message.toolName || '';
    if (callId && message.toolName && message.toolName !== 'tool_result') toolCalls.set(callId, message);
    const outcome = message.toolExecution?.status;
    const camera = cameraTool.test(tool);
    if (outcome === 'error' || outcome === 'started') continue;
    const base = !latestPrompt || message.timestamp >= latestPrompt.timestamp ? directory : undefined;
    if (camera) {
      const payload = resultPayload(message.content);
      if (typeof payload === 'string') {
        addFile(/^Snapshot captured[^\r\n]*\. Saved to:\s*([^\r\n]+)$/i.exec(payload)?.[1]);
      }
    } else if (tool.toLowerCase() === 'write' && outcome === 'completed') {
      addFile(messageRecord(message.toolInput ?? call?.toolInput)?.filePath, base);
    } else if (isRecoveryShellTool(tool.toLowerCase()) && outcome === 'completed' && message.toolExecution?.exitCode === 0) {
      const workdir = messageRecord(message.toolInput ?? call?.toolInput)?.workdir;
      for (const match of message.content.matchAll(/^\s*(?:Saved to|Output file):[ \t]*([^\r\n]+)$/gim)) {
        addFile(match[1].trim().replace(/^(['"])(.*)\1$/, '$2'), typeof workdir === 'string' ? workdir : base);
      }
    }
    if (includeScreenshots || camera) {
      for (const attachment of message.attachments ?? []) {
        if (attachment.type === 'screenshot' && rasterData.test(attachment.data)) {
          images.set(attachment.data, { kind: 'screenshot', data: attachment.data, label: attachment.label || 'Screenshot' });
        }
      }
    }
  }
  for (const check of checks) {
    if (check.passed) addFile(check.observedPath ?? check.path, directory);
  }
  return [...files.values(), ...images.values()];
}

export function getChatBlocker(task: Pick<Task, 'status' | 'result' | 'activity' | 'chatDelivery'>, hasSession: boolean, requestError?: string | null) {
  if (task.status !== 'interrupted' && task.status !== 'failed') {
    return requestError ? { reason: requestError, action: 'review' as const } : null;
  }
  const result = task.result;
  const missingFiles = result?.buildMissingInputs ?? [];
  const terminalEvent = [...(task.activity ?? [])].reverse()
    .find(event => event.kind === 'task_finished' || event.kind === 'task_started');
  const detail = requestError || result?.error || (terminalEvent?.kind === 'task_finished' ? terminalEvent.detail : undefined);
  const reason = detail && detail !== 'Aborted' ? detail
    : task.status === 'failed' ? 'The chat ended before it finished.' : 'The chat paused before it finished.';
  if (missingFiles.length) return { reason, missingFiles, action: 'files' as const };
  if (task.status === 'interrupted' && hasSession && task.chatDelivery
    && (result?.buildDeliverableChecks?.some(check => !check.passed) || result?.answerSchemaCheck?.passed === false)) {
    return { reason, action: 'retry-outputs' as const };
  }
  return { reason, action: hasSession && !requestError ? 'continue' as const : 'review' as const };
}
