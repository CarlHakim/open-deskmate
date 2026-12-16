import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AGENT_QUESTION_REQUEST_PREFIX, type PermissionRequest, type PermissionResponse, type TaskStatus } from '@accomplish/shared';
import { z } from 'zod';
import { evaluateInteractivePermissionPolicy } from './permissions/policy-engine';
import { resolveToolScope, toolScopeSignal } from './runtime/task-tool-scope';
import { forwardToAllRenderers } from './runtime/task-runtime-messaging';
import { getTask, updateTaskStatus } from './store/taskHistory';

const questionTimeoutMs = 5 * 60 * 1000;
const questionSchema = z.object({
  question: z.string().trim().min(1).max(500),
  options: z.array(z.object({
    label: z.string().trim().min(1).max(80),
    description: z.string().trim().max(240).optional(),
  })).min(2).max(4),
  multiSelect: z.boolean().optional(),
}).refine(value => new Set(value.options.map(option => option.label.toLowerCase())).size === value.options.length, {
  message: 'Option labels must be distinct.',
});

type QuestionResult = { status: 'answered'; selectedOptions: string[] } | { status: 'answered'; customText: string }
  | { status: 'skipped' | 'timed-out' | 'cancelled' };

const pendingQuestions = new Map<string, {
  request: PermissionRequest;
  finish: (result: QuestionResult) => void;
}>();

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function changeStatus(taskId: string, from: TaskStatus, to: TaskStatus) {
  if (getTask(taskId)?.status !== from) return false;
  updateTaskStatus(taskId, to);
  forwardToAllRenderers('task:status-change', { taskId, status: to });
  return true;
}

export function listPendingAgentQuestions(taskId?: string): PermissionRequest[] {
  return [...pendingQuestions.values()].map(item => item.request).filter(request => !taskId || request.taskId === taskId);
}

export function isAgentQuestionRequest(requestId: string): boolean {
  return requestId.startsWith(AGENT_QUESTION_REQUEST_PREFIX);
}

export function respondToAgentQuestion(response: PermissionResponse): void {
  const pending = pendingQuestions.get(response.requestId);
  if (!pending || pending.request.taskId !== response.taskId) throw new Error('This question is no longer waiting for an answer.');
  if (response.decision === 'deny') {
    pending.finish({ status: 'skipped' });
    return;
  }
  if (response.decision !== 'allow') throw new Error('Choose an answer or skip this question.');

  const selected = response.selectedOptions ?? [];
  const customText = response.message?.trim();
  if (customText) {
    if (selected.length || customText.length > 2000) throw new Error('Enter one custom answer of up to 2,000 characters.');
    pending.finish({ status: 'answered', customText });
    return;
  }
  const options = pending.request.options ?? [];
  if (selected.length < 1 || selected.length > (pending.request.multiSelect ? options.length : 1)
    || new Set(selected).size !== selected.length || selected.some(label => !options.some(option => option.label === label))) {
    throw new Error('Choose from the options shown for this question.');
  }
  pending.finish({ status: 'answered', selectedOptions: selected });
}

export async function handleAgentQuestion(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const scope = resolveToolScope(req.headers);
  const signal = toolScopeSignal(req.headers);
  if (req.method !== 'POST' || !scope?.allowUserQuestions || !signal || signal.aborted) {
    sendJson(res, 403, { error: 'An active desktop task is required to ask a question.' });
    return;
  }

  let parsed: ReturnType<typeof questionSchema.safeParse>;
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of req) {
      const buffer = Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > 8192) throw new Error('Question is too large');
      chunks.push(buffer);
    }
    parsed = questionSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch {
    sendJson(res, 400, { error: 'Enter a question and two to four short options.' });
    return;
  }
  if (!parsed.success) {
    sendJson(res, 400, { error: 'Enter a question and two to four distinct, short options.' });
    return;
  }
  if (signal.aborted || res.destroyed) {
    sendJson(res, 403, { error: 'The desktop task already stopped.' });
    return;
  }
  if (listPendingAgentQuestions(scope.taskId).length) {
    sendJson(res, 409, { error: 'Wait for the current question to be answered before asking another.' });
    return;
  }

  const request: PermissionRequest = {
    id: AGENT_QUESTION_REQUEST_PREFIX + randomUUID(),
    type: 'question',
    taskId: scope.taskId,
    ...parsed.data,
    createdAt: new Date().toISOString(),
    timeoutMs: questionTimeoutMs,
  };
  if (evaluateInteractivePermissionPolicy(request, undefined, scope.agentId).action === 'deny') {
    sendJson(res, 403, { error: 'Interactive questions are disabled by the agent question policy.' });
    return;
  }

  let markedWaiting = false;
  const finish = (result: QuestionResult) => {
    if (!pendingQuestions.delete(request.id)) return;
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    res.removeListener('close', cancel);
    if (markedWaiting && !signal.aborted) changeStatus(request.taskId, 'waiting_permission', 'running');
    forwardToAllRenderers('agent-question:closed', request.id);
    sendJson(res, 200, result);
  };
  const cancel = () => finish({ status: 'cancelled' });
  const timer = setTimeout(() => finish({ status: 'timed-out' }), questionTimeoutMs);
  pendingQuestions.set(request.id, { request, finish });
  signal.addEventListener('abort', cancel, { once: true });
  res.once('close', cancel);
  markedWaiting = changeStatus(request.taskId, 'running', 'waiting_permission');
  forwardToAllRenderers('permission:request', request);
}
