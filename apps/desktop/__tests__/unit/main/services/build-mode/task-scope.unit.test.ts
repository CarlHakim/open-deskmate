import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordBuildScopeAmendment, saveBuildScope } from '@main/services/build-mode/task-scope';
import { getWorkspaceCheckpointDirectory, saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';
import requestGuards from '@main/opencode/request-guards';

const roots = vi.hoisted(() => ({ profile: '' }));
vi.mock('electron', () => ({ app: { getPath: () => roots.profile } }));
let workspace: string;
let checkpoint: string;
const record = { objective: 'Write the current invoice summary.', criteria: 'Include the current total.',
  sourceFiles: ['current/invoice.csv'], outputs: ['summary.txt'] };
beforeEach(async () => {
  roots.profile = await fs.mkdtemp(path.join(os.tmpdir(), 'build-scope-record-'));
  workspace = path.join(roots.profile, 'project');
  await fs.mkdir(path.join(workspace, 'current'), { recursive: true });
  await fs.writeFile(path.join(workspace, 'current/invoice.csv'), 'total\n42\n');
  checkpoint = randomUUID();
  await saveWorkspaceCheckpoint({ id: checkpoint, agentId: 'agent', scopeId: 'budget', workspaceRoot: workspace,
    workspaceRelativePath: 'project', createdAt: new Date().toISOString(), totalBytes: 0, files: new Map() });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(roots.profile, { recursive: true, force: true });
});
it('resolves named inputs and binds an immutable scope to the correct workspace and task allowance', () => {
  expect(() => saveBuildScope(checkpoint, 'unrelated', workspace, record)).toThrow('does not match');
  expect(() => saveBuildScope(checkpoint, 'budget', workspace, { ...record, sourceFiles: ['missing.csv'] })).toThrow('unavailable: missing.csv');
  expect(() => saveBuildScope(checkpoint, 'budget', workspace, { ...record, sourceFiles: ['../other.csv'] })).toThrow('workspace-relative');
  saveBuildScope(checkpoint, 'budget', workspace, record);
  expect(() => saveBuildScope(checkpoint, 'budget', workspace, record)).toThrow();
});
it('restores a compacted objective, marks a same-name distractor, honors steering and leaves Chat untouched', async () => {
  saveBuildScope(checkpoint, 'budget', workspace, record);
  recordBuildScopeAmendment(checkpoint, 'budget', workspace, 'Also report the currency.');
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
  vi.stubEnv('OPENDESKMATE_BUILD_SCOPE_FILE', path.join(getWorkspaceCheckpointDirectory(checkpoint), 'task-scope.json'));
  const client = { session: { abort: vi.fn() } };
  const user = { info: { role: 'user' }, parts: [{ type: 'text', text: 'Continue after the interruption.' }] };
  const file = (filePath: string) => ({ info: { role: 'assistant' }, parts: [{ type: 'tool', tool: 'read',
    state: { status: 'completed', input: { filePath }, output: 'data' } }] });
  const messages = [user, file('old/invoice.csv'), file('current/invoice.csv'), file('src/util.ts')];
  const hooks = await requestGuards({ client });
  await hooks['experimental.chat.messages.transform']({}, { messages });
  const transformed = JSON.stringify(messages);
  expect(transformed).toContain(record.objective);
  expect(transformed).toContain('Also report the currency.');
  expect(transformed.match(/\[Build source check\]/g)).toHaveLength(1);
  expect(transformed).toContain('Read the selected path');
  expect(user.parts[0].text).toBe('Continue after the interruption.');
  await hooks['experimental.chat.messages.transform']({}, { messages });
  expect(JSON.stringify(messages)).toEqual(transformed);
  vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '0');
  const chat = await requestGuards({ client });
  const chatMessages = [user, file('old/invoice.csv')];
  const before = JSON.stringify(chatMessages);
  await chat['experimental.chat.messages.transform']({}, { messages: chatMessages });
  expect(JSON.stringify(chatMessages)).toBe(before);
});
