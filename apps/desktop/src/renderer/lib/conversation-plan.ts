import type { TaskMessage } from '@accomplish/shared';
import { resultPayload } from '@main/opencode/tool-outcome';
import { splitAssistantReasoningContent } from './assistant-reasoning';

export interface ParsedPlanItem {
  id: string;
  content: string;
  status?: string;
  priority?: string;
}

export function messageRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function planItems(value: unknown): ParsedPlanItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: ParsedPlanItem[] = [];
  for (const [index, entry] of value.entries()) {
    const row = messageRecord(entry);
    if (!row || typeof row.content !== 'string' || !row.content.trim()) return null;
    items.push({
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : String(index + 1),
      content: row.content.trim(),
      status: typeof row.status === 'string' ? row.status.trim().toLowerCase() : undefined,
      priority: typeof row.priority === 'string' ? row.priority.trim().toLowerCase() : undefined,
    });
  }
  return items;
}

function json(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

export function parsePlanItemsFromAssistantContent(content: string): ParsedPlanItem[] | null {
  const text = content.trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const parse = (value: unknown) => planItems(messageRecord(value)?.plan ?? value);
  const items = (fenced && parse(json(fenced))) || parse(json(text));
  return items?.length ? items : null;
}

export function formatPlanStatusLabel(status?: string): string {
  return status?.replace(/_/g, ' ') || 'pending';
}

const planStatuses = new Set(['pending', 'in_progress', 'completed', 'blocked', 'failed', 'cancelled']);
const isTodoTool = (name: string) => /^(?:todoread|todowrite)$/i.test(name);

function readPlan(message: TaskMessage, tool: string, input: unknown) {
  if (isTodoTool(tool) && (!message.toolExecution || message.toolExecution.status === 'completed')) {
    // Older history can have just the tool's JSON output.
    const parsed = json(message.content) ?? resultPayload(message.content);
    return planItems(messageRecord(parsed)?.todos ?? parsed)
      ?? (tool.toLowerCase() === 'todowrite' ? planItems(messageRecord(input)?.todos) : null);
  }
  if (tool || message.type !== 'assistant') return null;
  const parts = splitAssistantReasoningContent(message.content);
  const items = parsePlanItemsFromAssistantContent(parts.hasReasoning ? parts.answer : message.content);
  return items?.some(item => item.status && planStatuses.has(item.status)) ? items : null;
}

export function currentConversationTurn(messages: readonly TaskMessage[]) {
  let prompt: TaskMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index].type !== 'user') continue;
    prompt = messages[index];
    break;
  }
  const turn = prompt ? messages.filter(message => message.timestamp >= prompt.timestamp) : messages;
  return { prompt, turn };
}

export function getConversationPlan(messages: readonly TaskMessage[]): ParsedPlanItem[] {
  const calls = new Map<string, TaskMessage>();
  let plan: ParsedPlanItem[] = [];
  for (const message of messages) {
    const callId = message.toolExecution?.callId;
    if (callId && message.toolName && message.toolName !== 'tool_result') calls.set(callId, message);
    const call = callId ? calls.get(callId) : undefined;
    const tool = message.toolName === 'tool_result' ? call?.toolName : message.toolName;
    const update = readPlan(message, tool || '', message.toolInput ?? call?.toolInput);
    if (update) plan = update;
  }
  return plan;
}
