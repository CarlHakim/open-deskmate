import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { findBuildInputs, recordBuildScopeAmendment, saveBuildScope, unavailableBuildInputs } from '@main/services/build-mode/task-scope';
import { namedBuildInputs, resolveBuildInputs } from '@/lib/build-task-scope';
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
function resolve(prompt: string, extra: Partial<Parameters<typeof resolveBuildInputs>[0]> = {}) {
  return resolveBuildInputs({ prompt, hasAttachments: false, workspaceAttachments: [], ...extra },
    async paths => unavailableBuildInputs(workspace, paths), names => findBuildInputs(workspace, names));
}

it('gives the model all three Aven candidates and the unique companion without requiring any of them', async () => {
  const prompt = 'For a live drawing use motion.aven with geometry.aven.';
  const folders = ['widgets', 'optional', 'examples/pulse858'];
  for (const dir of folders) {
    await fs.mkdir(path.join(workspace, dir), { recursive: true });
    await fs.writeFile(path.join(workspace, dir, 'motion.aven'), 'do not embed the contents');
  }
  await fs.writeFile(path.join(workspace, 'optional/geometry.aven'), '');
  expect(namedBuildInputs(prompt)).toEqual([]);
  const result = await resolve(prompt);
  expect(result.issue).toBe('');
  expect(result.sources).toEqual([]);
  for (const dir of folders) expect(result.guidance).toContain(dir + '/motion.aven');
  expect(result.guidance).toContain('optional/geometry.aven');
  expect(result.guidance).not.toContain('do not embed');
});

it('lets the agent investigate unavailable code and keeps explicit requirements separate', async () => {
  for (const prompt of ['Use motion.aven.', 'Use React.js or Vue.js.', 'Read App.tsx and helpers.ts.']) {
    expect(await resolve(prompt)).toMatchObject({ issue: '', sources: [] });
  }
  expect((await resolve('Use the input file motion.aven.')).issue).toContain('motion.aven');
  expect((await resolve('Use widgets/motion.aven.')).issue).toContain('widgets/motion.aven');
  expect((await resolve('Use motion.aven and missing.xlsx.')).issue).toContain('missing.xlsx');
});

it('resolves one nested document, offers duplicates and honors the selected copy', async () => {
  const prompt = 'Read invoice.csv.';
  expect(await resolve(prompt)).toMatchObject({ issue: '', sources: ['current/invoice.csv'] });
  await fs.mkdir(path.join(workspace, 'old'));
  await fs.copyFile(path.join(workspace, 'current/invoice.csv'), path.join(workspace, 'old/invoice.csv'));
  const result = await resolve(prompt);
  expect(result.issue).toContain('invoice.csv');
  expect(result.choices['invoice.csv']).toEqual(['current/invoice.csv', 'old/invoice.csv']);
  expect(await resolve(prompt, { workspaceAttachments: ['current/invoice.csv'], hasAttachments: true }))
    .toMatchObject({ issue: '', sources: ['current/invoice.csv'] });
  expect(await resolve(prompt, { confirmed: ['old/invoice.csv'] })).toMatchObject({ issue: '', sources: ['old/invoice.csv'] });
});

it('can start a coding request even if the lookup fails and preserves mandatory document checks', async () => {
  const search = async () => { throw new Error('Temporary search failure'); };
  const check = async (paths: string[]) => unavailableBuildInputs(workspace, paths);
  const request = { prompt: 'Use motion.aven.', hasAttachments: false, workspaceAttachments: [] };
  const result = await resolveBuildInputs(request, check, search);
  expect(result.issue).toBe('');
  expect(result.guidance).toContain('motion.aven');
  const mixed = await resolveBuildInputs({ ...request, prompt: 'Use motion.aven and absent.pdf.' }, check, search);
  expect(mixed.issue).toContain('absent.pdf');
  expect(mixed.issue).not.toContain('motion.aven');
});

it('never silently redirects an exact file or relies on an incomplete search', async () => {
  for (const extra of [{ confirmed: ['invoice.csv'] }, { approved: ['invoice.csv'] },
    { factSources: ['invoice.csv'] }, { workspaceAttachments: ['invoice.csv'], hasAttachments: true }]) {
    expect((await resolve('Read invoice.csv.', extra)).issue).toContain('invoice.csv');
  }
  const partial = await resolveBuildInputs({ prompt: 'Read invoice.csv.', hasAttachments: false, workspaceAttachments: [] },
    async paths => unavailableBuildInputs(workspace, paths), async () => ({ complete: false, matches: { 'invoice.csv': ['current/invoice.csv'] } }));
  expect(partial.issue).toContain('invoice.csv');
  expect((await resolve('Read wrong/invoice.csv.')).issue).toContain('wrong/invoice.csv');
});

it('ignores dependency trees and directory links outside the project', async () => {
  const outside = path.join(roots.profile, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'motion.aven'), '');
  await fs.symlink(outside, path.join(workspace, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await fs.mkdir(path.join(workspace, 'node_modules'));
  await fs.writeFile(path.join(workspace, 'node_modules/motion.aven'), '');
  expect((await findBuildInputs(workspace, ['motion.aven'])).matches['motion.aven']).toEqual([]);
  await expect(findBuildInputs(workspace, ['../outside/motion.aven'])).rejects.toThrow();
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
