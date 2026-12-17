import { expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildAttachmentsPrefix } from '@main/utils/file-attachments';
import { stageBuildAnswer } from '@main/services/build-mode/stage-answer';
import { detectProjectRuntime } from '@main/services/build-mode/runtime-adapters';
import { canStartRuntimeRepair, dispatchBuildTask } from '../../../../../src/renderer/lib/dispatch-build-task';

it('keeps large SVG bytes outside the workspace and preserves them across an unsent resume', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-handoff-'));
  try {
    const source = '<svg>' + 'é'.repeat(17131) + '</svg>';
    const attachment = await stageBuildAnswer(root, source, '../bad');
    expect(path.dirname(attachment)).toBe(path.join(root, 'build-answer-sources'));
    expect(fs.readFileSync(attachment, 'utf8')).toBe(source);
    expect(attachment.endsWith('.source.txt')).toBe(true);
    expect((await buildAttachmentsPrefix([attachment])).prompt).toContain(source);
    const large = await stageBuildAnswer(root, source.repeat(5), 'svg');
    const prepared = await buildAttachmentsPrefix([large]);
    expect(prepared.prompt).toContain(JSON.stringify(large));
    expect(prepared.prompt.length).toBeLessThan(600);
    const api = {startTask:vi.fn(), resumeSession:vi.fn()};
    await dispatchBuildTask(api, { prompt:'continue', agentId:'a', workingDirectory:root, workspaceRelativePath:'.',
      scopeId:'scope', usageProjectId:null, budgetPausedTask:{id:'id',sessionId:'session',prompt:'Older request',
        messages:[{type:'user',id:'u',timestamp:new Date().toISOString(),content:'Build the attachment'}],
        attachedFiles:[attachment],result:{status:'interrupted',buildNoRequestsDispatched:true}} });
    expect(api.resumeSession.mock.calls[0].slice(0,4)).toEqual(['session','Build the attachment','id',[attachment]]);
    fs.writeFileSync(path.join(root,'index.html'), '<html></html>');
    expect(detectProjectRuntime(root).projectType).toBe('static-html');
    fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{typecheck:'tsc'}}));
    expect(detectProjectRuntime(root).commands.typecheckCommand).toContain('typecheck');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

it('ignores stale failures and stops, while allowing a fresh independent runtime failure', () => {
  const runtime = {status:'error',autoRepairRequestedAt:new Date(100).toISOString()};
  expect(canStartRuntimeRepair(runtime,{status:'completed',completedAt:new Date(110).toISOString()},0)).toBe(false);
  expect(canStartRuntimeRepair(runtime,{status:'interrupted'},0)).toBe(false);
  expect(canStartRuntimeRepair({...runtime,healthy:true},null,0)).toBe(false);
  expect(canStartRuntimeRepair(runtime,null,101)).toBe(false);
  expect(canStartRuntimeRepair(runtime,{status:'completed',completedAt:new Date(90).toISOString()},0)).toBe(true);
});
