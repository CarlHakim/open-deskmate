import { createHash } from 'node:crypto';
import { validateBuildDeliverables, type SubagentExpectedOutput, type SubagentResultBundle,
  type SubagentResultBundleItem, type SubagentRunRecord, type TaskMessage } from '@accomplish/shared';
import { readDeclaredProjectFile } from '../build-mode/deliverable-contract';
import { z } from 'zod';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const kinds = ['text', 'file', 'artifact', 'json', 'diff', 'command_result'];

/** Only accept the documented, bounded schema subset. No external references or custom validators. */
function validateSchema(schema: unknown, depth = 0): void {
  if (!record(schema) || depth > 12 || Object.keys(schema).some(key =>
    !['type', 'properties', 'required', 'items', 'additionalProperties', 'enum', 'const', 'description'].includes(key))) throw new Error('Unsupported child JSON schema.');
  if (schema.type !== undefined && (typeof schema.type !== 'string'
    || !['object', 'array', 'number', 'integer', 'string', 'boolean', 'null'].includes(schema.type))) throw new Error('Unsupported child JSON type.');
  if (schema.properties !== undefined) {
    if (!record(schema.properties) || Object.keys(schema.properties).some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) throw new Error('Invalid JSON properties.');
    Object.values(schema.properties).forEach(item => validateSchema(item, depth + 1));
  }
  if (schema.items !== undefined) validateSchema(schema.items, depth + 1);
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') throw new Error('Unsupported additionalProperties value.');
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== 'string'
    || !record(schema.properties) || !Object.hasOwn(schema.properties, key)))) throw new Error('Every required JSON field needs a property schema.');
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length)) throw new Error('Invalid enumeration.');
}

export function normalizeExpectedOutputs(input: unknown): SubagentExpectedOutput[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input) || input.length > 32 || JSON.stringify(input).length > 16000) throw new Error('Invalid child output requirements.');
  const ids = new Set<string>();
  return input.map((item): SubagentExpectedOutput => {
    if (!record(item) || typeof item.id !== 'string' || !/^[\w.-]{1,80}$/.test(item.id) || ['constructor','__proto__','prototype'].includes(item.id)
      || ids.has(item.id) || typeof item.kind !== 'string' || !kinds.includes(item.kind) || typeof item.label !== 'string' || !item.label.trim()
      || item.label.length > 256 || (item.required !== undefined && typeof item.required !== 'boolean')) throw new Error('Expected child outputs need unique IDs, a kind and a label.');
    ids.add(item.id);
    const out: SubagentExpectedOutput = { id: item.id, kind: item.kind as SubagentExpectedOutput['kind'], label: item.label, required: item.required !== false };
    if (item.criterionId !== undefined) {
      if (typeof item.criterionId !== 'string' || !/^[\w.-]{1,80}$/.test(item.criterionId)) throw new Error('Invalid shared parent criterion.');
      out.criterionId = item.criterionId;
    }
    if (item.description !== undefined) {
      if (typeof item.description !== 'string' || item.description.length > 2048) throw new Error('Invalid child output description.');
      out.description = item.description;
    }
    if (item.path !== undefined) {
      const rule = validateBuildDeliverables([{ path: item.path, operation: item.operation ?? 'verify' }])![0];
      out.path = rule.path;
      if (item.operation !== undefined) out.operation = rule.operation;
    } else if (['file', 'artifact', 'diff'].includes(out.kind) || item.operation !== undefined) throw new Error('A file output needs an exact relative project path.');
    if (out.kind === 'command_result') {
      if (typeof item.command !== 'string' || !item.command.trim() || item.command.length > 2048) throw new Error('A command result needs the exact required command.');
      out.command = item.command.trim();
    }
    if (item.schema !== undefined) {
      if (out.kind !== 'json') throw new Error('A schema requires a JSON output.');
      validateSchema(item.schema);
      out.schema = item.schema as object;
    }
    return out;
  });
}

export function expectedOutputPrompt(outputs?: SubagentExpectedOutput[]): string {
  if (!outputs?.length) return '';
  return '\nRequired outputs: ' + JSON.stringify(outputs)
    + '\nWrite file outputs at their specified paths. For inline text or JSON, include a final JSON object {"outputs":{"output-id":value}}. The host checks file contents, changes and command receipts independently.';
}

export async function captureOutputBaselines(outputs?: SubagentExpectedOutput[], root?: string): Promise<Record<string, string | null> | undefined> {
  const files = outputs?.filter(output => output.path);
  if (!files?.length) return;
  if (!root) throw new Error('Choose a workspace for the child file outputs.');
  const before: Record<string, string | null> = {};
  for (const output of files) {
    const bytes = await readDeclaredProjectFile(root, output.path!);
    before[output.id] = bytes ? hash(bytes) : null;
  }
  return before;
}

function reportedOutputs(report?: string): Record<string, unknown> {
  if (!report || report.length > 100_000) return {};
  const fences = [...report.matchAll(/\x60\x60\x60(?:json)?\s*\n([\s\S]*?)\x60\x60\x60/g)];
  for (const text of [report, ...fences.map(block => block[1]).reverse()]) {
    try {
      const parsed = JSON.parse(text);
      if (record(parsed) && record(parsed.outputs)) return parsed.outputs;
    } catch { /* Prose or unrelated code blocks may accompany a report. */ }
  }
  return {};
}

/** Verify the host's observations, never a generic progress report or an agent-declared pass. */
export async function verifySubagentOutputs(run: SubagentRunRecord, report: string | undefined, messages: TaskMessage[], now: string): Promise<SubagentResultBundle> {
  const reported = reportedOutputs(report);
  const expected = run.expectedOutputs ?? [];
  const items: SubagentResultBundleItem[] = [];
  const missingExpectedOutputIds: string[] = [], evidenceIssues: string[] = [];
  const generation = run.lastResumedAt || run.createdAt;
  for (const output of expected) {
    try {
      let value: unknown = Object.hasOwn(reported, output.id) ? reported[output.id] : undefined;
      const metadata: Record<string, unknown> = { verified: true, runId: run.runId, observedAt: now };
      if (output.path) {
        const root = run.inheritedContext?.workingDirectory;
        if (!root) throw new Error('Workspace unavailable.');
        const bytes = await readDeclaredProjectFile(root, output.path);
        const current = bytes ? hash(bytes) : null;
        const before = run.expectedOutputBaselines?.[output.id];
        if (output.operation !== 'verify' || output.kind === 'diff') {
          if (before === undefined) throw new Error('Original fingerprint unavailable.');
          if (before === current) throw new Error('No observed change.');
          if (output.operation === 'create' && before !== null) throw new Error('File existed before the assignment.');
          if (output.operation === 'update' && before === null) throw new Error('No original file to update.');
        }
        if (output.kind !== 'diff' && !bytes?.length) throw new Error('File is missing or empty.');
        metadata.sha256 = current;
        metadata.beforeSha256 = before;
        if (output.kind === 'json' || output.kind === 'text') {
          if (!bytes || bytes.length > 1024 * 1024) throw new Error('Text evidence exceeds the verification limit.');
          const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          value = output.kind === 'json' ? JSON.parse(text) : text;
        }
      }
      if (output.kind === 'text') {
        if (!output.path && value === undefined && expected.length === 1 && !Object.keys(reported).length) value = report;
        if (typeof value !== 'string' || !value.trim()) throw new Error('Expected a nonempty text result for this ID.');
      }
      if (output.kind === 'json') {
        if (value === undefined) throw new Error('Missing JSON value for this ID.');
        if (output.schema) {
          validateSchema(output.schema);
          if (!z.fromJSONSchema(output.schema as Parameters<typeof z.fromJSONSchema>[0]).safeParse(value).success) throw new Error('JSON did not match the declared schema.');
        }
      }
      if (output.kind === 'command_result') {
        const receipt = [...messages].reverse().find(message => Date.parse(message.timestamp) >= Date.parse(generation)
          && ['bash','shell','powershell'].includes(message.toolName ?? '') && record(message.toolInput)
          && !!output.command && message.toolInput.command === output.command && message.toolExecution);
        if (!receipt || receipt.toolExecution?.status !== 'completed' || receipt.toolExecution.exitCode !== 0) throw new Error('Missing successful command exit receipt.');
        metadata.messageId = receipt.id;
        metadata.exitCode = 0;
        value = receipt.content;
      }
      if (!output.path && value !== undefined) metadata.sha256 = hash(JSON.stringify(value));
      items.push({ id: output.id, kind: output.kind, label: output.label, path: output.path, metadata,
        content: output.path || value === undefined ? undefined : (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, 2048) });
    } catch (error) {
      if (output.required) missingExpectedOutputIds.push(output.id);
      evidenceIssues.push(output.id + ': ' + (error instanceof SyntaxError ? 'Malformed JSON.' : error instanceof Error ? error.message : 'Evidence unavailable.'));
    }
  }
  return { evidenceVersion: 1, items, missingExpectedOutputIds, evidenceIssues, generatedAt: now,
    summary: report?.slice(0, 1200), partialReport: report?.slice(0, 12000), finalReport: report?.slice(0, 12000),
    finalReportTruncated: !!report && report.length > 12000 };
}
