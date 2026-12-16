import { afterEach, beforeEach, expect, it } from 'vitest';
import { writeFile, mkdtemp, rm, link } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import type { StoredTask } from '@main/store/taskHistory';
import { readAnswerPreview } from '@main/services/answer-preview';

let root: string;
let file: string;
let task: StoredTask;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'odm-preview-'));
  file = join(root, 'report.txt');
  await writeFile(file, 'report');
  task = { id: 'one', prompt: 'Write', workingDirectory: root, messages: [], status: 'completed', createdAt: '' };
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('limits preview access to the exact selected attachment', async () => {
  task.attachedFiles = [file];
  expect(new TextDecoder().decode(await readAnswerPreview(task, 'report.txt'))).toBe('report');
  await expect(readAnswerPreview(task, '../report.txt')).rejects.toThrow();
  await expect(readAnswerPreview(undefined, file)).rejects.toThrow();
  await link(file, join(root, 'extra.txt'));
  await expect(readAnswerPreview(task, file)).rejects.toThrow(/without links/);
});

it('does not trust generated prose or attempted and failed writes', async () => {
  task.messages = [{ content: file, type: 'assistant' } as any];
  await expect(readAnswerPreview(task, file)).rejects.toThrow();
  task.messages.push({ toolName: 'write', toolExecution: { status: 'started', callId: 'abc' }, toolInput: { filePath: file } } as any);
  await expect(readAnswerPreview(task, file)).rejects.toThrow();
  task.messages.push({ toolName: 'tool_result', toolExecution: { status: 'error', callId: 'abc' } } as any);
  await expect(readAnswerPreview(task, file)).rejects.toThrow();
  task.messages.push({ toolName: 'tool_result', toolExecution: { status: 'completed', callId: 'abc' } } as any);
  expect(await readAnswerPreview(task, file)).toHaveLength(6);
});

it('checks recorded file digests before showing verified outputs', async () => {
  task.result = { buildDeliverableChecks: [{ passed: true, path: file, sha256: createHash('sha256').update('report').digest('hex') }] } as any;
  expect(await readAnswerPreview(task, file)).toHaveLength(6);
  await writeFile(file, 'replacement');
  await expect(readAnswerPreview(task, file)).rejects.toThrow(/changed/);
});
