import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureWorkspaceBaseline, listPendingWorkspaceBaselines, readWorkspaceDiffFileContent,
  resolveAgentWorkspaceRoot, resolveWorkspaceBaseline,
} from '@main/services/build-mode/file-service';
import { getWorkspaceCheckpointDirectory } from '@main/services/build-mode/workspace-checkpoint';
import checkpointPlugin from '@main/opencode/checkpoint-plugin';

const paths = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => paths.userData }, dialog: {} }));

describe('persisted Build undo', () => {
  let agent: string;
  let root: string;
  beforeEach(() => {
    paths.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'build-undo-'));
    agent = 'undo-test-' + randomUUID();
    root = resolveAgentWorkspaceRoot(agent);
    vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
    vi.stubEnv('GH_CONFIG_DIR', paths.userData);
    vi.stubEnv('GH_TOKEN', '');
    vi.stubEnv('GITHUB_TOKEN', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(paths.userData, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('only preselects clean verified writes after reopening a checkpoint and rejects a stale review', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    git('init', '--quiet');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    const names = ['clean.txt', 'staged.txt', 'mixed.txt'];
    for (const name of names) fs.writeFileSync(path.join(root, name), 'original\n');
    git('add', '.');
    git('commit', '-qm', 'Initial');
    fs.writeFileSync(path.join(root, 'staged.txt'), 'user staged\n');
    git('add', 'staged.txt');
    fs.writeFileSync(path.join(root, 'mixed.txt'), 'user unstaged\n');
    const { baselineId } = await captureWorkspaceBaseline(agent, '.', 'scope-a');
    vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR', getWorkspaceCheckpointDirectory(baselineId));
    const hooks = await checkpointPlugin({ directory: root });
    for (const name of names) {
      const filePath = path.join(root, name);
      const content = fs.readFileSync(filePath, 'utf8') + 'agent addition\n';
      await hooks['tool.execute.before']!({ tool: 'write', callID: name }, { args: { filePath, content } });
      fs.writeFileSync(filePath, content);
      await hooks['tool.execute.after']!({ callID: name });
    }
    vi.resetModules();
    const { getBuildTaskCommitSelection, commitBuildGitChanges } = await import('@main/services/build-mode/git-service');
    const files = await getBuildTaskCommitSelection(agent, '.', baselineId);
    expect(Object.keys(files)).toEqual(['clean.txt']);
    fs.appendFileSync(path.join(root, 'clean.txt'), 'later manual edit\n');
    const commit = () => commitBuildGitChanges(agent, '.', 'Selected task edit', Object.keys(files), { baselineId, files });
    expect((await commit()).message).toContain('review');
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe('1');
    fs.writeFileSync(path.join(root, 'clean.txt'), 'original\nagent addition\n');
    expect((await commit()).ok).toBe(true);
    expect(git('show', ':staged.txt')).toBe('user staged\n');
    expect(fs.readFileSync(path.join(root, 'mixed.txt'), 'utf8')).toContain('user unstaged');
  }, 30_000);

  it('only undoes proven file changes and recovers pending review by task', async () => {
    const button = path.join(root, 'button.ts');
    const clean = path.join(root, 'test.ts');
    fs.writeFileSync(button, 'red button');
    fs.writeFileSync(clean, 'old test');
    const { baselineId } = await captureWorkspaceBaseline(agent, '.', 'scope-a');
    vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR', getWorkspaceCheckpointDirectory(baselineId));
    const hooks = await checkpointPlugin({ directory: root });
    for (const [file, text] of [[button, 'blue button'], [clean, 'new test'], [path.join(root, 'generated.ts'), 'generated']]) {
      const callID = randomUUID();
      await hooks['tool.execute.before']!({ tool: 'write', callID }, { args: { filePath: file, content: text } });
      fs.writeFileSync(file, text);
      await hooks['tool.execute.after']!({ callID });
    }
    fs.writeFileSync(button, 'blue save button');
    fs.writeFileSync(path.join(root, 'notes.txt'), 'my private notes');

    const result = await resolveWorkspaceBaseline(agent, baselineId, 'reject');
    expect(result).toMatchObject({ restoredFiles: 1, deletedFiles: 1, reviewFiles: ['button.ts', 'notes.txt'] });
    expect(fs.readFileSync(clean, 'utf8')).toBe('old test');
    expect(fs.existsSync(path.join(root, 'generated.ts'))).toBe(false);
    expect(fs.readFileSync(button, 'utf8')).toBe('blue save button');
    expect(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8')).toBe('my private notes');
    expect(await readWorkspaceDiffFileContent(agent, '.', 'button.ts', baselineId)).toMatchObject({
      beforeContent: 'red button', agentContent: 'blue button', afterContent: 'blue save button', agentContentKnown: true,
    });
    await captureWorkspaceBaseline(agent, '.', 'scope-b');
    expect(await listPendingWorkspaceBaselines(agent, '.', 'scope-a')).toEqual([
      expect.objectContaining({ baselineId, reviewFiles: ['button.ts', 'notes.txt'] }),
    ]);
    expect((await resolveWorkspaceBaseline(agent, baselineId, 'reject')).restoredFiles).toBe(0);
    await resolveWorkspaceBaseline(agent, baselineId, 'approve');
    expect(await listPendingWorkspaceBaselines(agent, '.', 'scope-a')).toEqual([]);
  });

  it('attributes simple patch edits and deletions but keeps an unrelated shell edit', async () => {
    const original = path.join(root, 'original.txt');
    const removed = path.join(root, 'remove.txt');
    const other = path.join(root, 'other.txt');
    fs.writeFileSync(original, 'one\ntwo\n');
    fs.writeFileSync(removed, 'restore me');
    fs.writeFileSync(other, 'user state');
    const { baselineId } = await captureWorkspaceBaseline(agent);
    vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR', getWorkspaceCheckpointDirectory(baselineId));
    const hooks = await checkpointPlugin({ directory: root });
    const patchText = '*** Begin Patch\n*** Update File: original.txt\n@@\n one\n-two\n+three\n*** Delete File: remove.txt\n*** End Patch';
    await hooks['tool.execute.before']!({ tool: 'apply_patch', callID: 'patch-1' }, { args: { patchText } });
    fs.writeFileSync(original, 'one\nthree\n');
    fs.unlinkSync(removed);
    fs.writeFileSync(other, 'user state with shell activity');
    await hooks['tool.execute.after']!({ callID: 'patch-1' });
    expect(await resolveWorkspaceBaseline(agent, baselineId, 'reject')).toMatchObject({ restoredFiles: 2, reviewFiles: ['other.txt'] });
    expect(fs.readFileSync(original, 'utf8')).toBe('one\ntwo\n');
    expect(fs.readFileSync(removed, 'utf8')).toBe('restore me');
  });

  it('restores complete CRLF text from a long preview and preserves changed opaque files', async () => {
    const text = path.join(root, 'long.txt');
    const binary = path.join(root, 'picture.bin');
    const oversized = path.join(root, 'large.txt');
    const before = 'line\r\n'.repeat(4_000) + 'old\r\nend';
    fs.writeFileSync(text, before);
    fs.writeFileSync(binary, Buffer.from([0, 1, 2]));
    fs.writeFileSync(oversized, 'x'.repeat(600_000));
    const { baselineId } = await captureWorkspaceBaseline(agent);
    vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR', getWorkspaceCheckpointDirectory(baselineId));
    const hooks = await checkpointPlugin({ directory: root });
    await hooks['tool.execute.before']!({ tool: 'edit', callID: 'edit' }, {
      args: { filePath: text, oldString: 'old\nend', newString: 'new\nend' },
    });
    fs.writeFileSync(text, before.replace('old', 'new'));
    await hooks['tool.execute.after']!({ callID: 'edit' });
    fs.writeFileSync(binary, Buffer.from([0, 5, 6, 8]));
    fs.appendFileSync(oversized, 'mine');
    const result = await resolveWorkspaceBaseline(agent, baselineId, 'reject');
    expect(result).toMatchObject({ restoredFiles: 1, reviewFiles: ['large.txt', 'picture.bin'] });
    expect(fs.readFileSync(text)).toEqual(Buffer.from(before));
    expect(fs.readFileSync(binary)).toEqual(Buffer.from([0, 5, 6, 8]));
    expect(fs.readFileSync(oversized, 'utf8').endsWith('mine')).toBe(true);
    expect(await readWorkspaceDiffFileContent(agent, '.', 'large.txt', baselineId)).toMatchObject({ beforeAvailable: false });
  });

  it('resumes when the previous process exited after parking the agent version', async () => {
    const file = path.join(root, 'recover.txt');
    fs.writeFileSync(file, 'original user contents');
    const { baselineId } = await captureWorkspaceBaseline(agent);
    vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR', getWorkspaceCheckpointDirectory(baselineId));
    const hooks = await checkpointPlugin({ directory: root });
    await hooks['tool.execute.before']!({ tool: 'write', callID: 'write' }, { args: { filePath: file, content: 'agent contents' } });
    fs.writeFileSync(file, 'agent contents');
    await hooks['tool.execute.after']!({ callID: 'write' });
    const suffix = createHash('sha256').update(file).digest('hex').slice(0, 24);
    const stage = path.join(root, '.opendeskmate-undo-' + baselineId + '-' + suffix);
    fs.mkdirSync(stage);
    fs.writeFileSync(path.join(stage, 'restored'), 'original user contents');
    fs.renameSync(file, path.join(stage, 'original'));
    const result = await resolveWorkspaceBaseline(agent, baselineId, 'reject');
    expect(result.reviewFiles).toEqual([]);
    expect(fs.readFileSync(file, 'utf8')).toBe('original user contents');
    expect(fs.existsSync(stage)).toBe(false);
  });
});
