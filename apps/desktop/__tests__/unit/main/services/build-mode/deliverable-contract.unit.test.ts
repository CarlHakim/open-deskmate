import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildDeliverable, TaskConfig } from '@accomplish/shared';
import { buildDeliverableRepair, prepareBuildDeliverables, validateBuildDeliverables, verifyBuildDeliverables } from '@main/services/build-mode/deliverable-contract';
import { getWorkspaceCheckpointDirectory, saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';

const paths = vi.hoisted(() => ({ userData: '' }));
const runChecks = vi.hoisted(() => vi.fn());
vi.mock('@main/services/build-mode/quality-checks', () => ({ runBuildQualityChecks: runChecks }));
vi.mock('electron', () => ({ app: { getPath: () => paths.userData } }));

describe('approved Build deliverables', () => {
  let project: string;
  beforeEach(async () => {
    paths.userData = await fs.mkdtemp(path.join(os.tmpdir(), 'build-contract-'));
    project = path.join(paths.userData, 'project');
    await fs.mkdir(project);
  });
  afterEach(async () => { await fs.rm(paths.userData, { recursive: true, force: true }); });

  const config = (rules: BuildDeliverable[]): TaskConfig => ({
    prompt: 'Deliver the requested files', buildMode: true, workingDirectory: project, buildDeliverables: rules,
  });
  const prepare = async (rules: BuildDeliverable[]) => (await prepareBuildDeliverables(config(rules)))!;
  const check = (scope: NonNullable<Awaited<ReturnType<typeof prepare>>>) => verifyBuildDeliverables(scope, { status: 'success' });

  it('identifies only the wrong directory, rejects copying a second report, and verifies the corrected location', async () => {
    await fs.writeFile(path.join(project,'package.json'),'{"version":"1.2.3"}');
    const scope = await prepare([{path:'docs/release.md',operation:'create',unique:true,format:'text',documentTitle:'Release report',
      sections:['Changes'], facts:[{label:'Version',source:{path:'package.json',pointer:'/version'}}]}]);
    const report = '# Release report\nVersion: 1.2.3\n## Changes\nAdded verification.\n';
    await fs.writeFile(path.join(project,'release.md'),report);
    const result = await check(scope), file = result.buildDeliverableChecks![0];
    expect(file.observedPath).toBe('release.md');
    expect(file.requirements!.filter(entry => entry.verdict !== 'passed').map(entry => entry.name)).toEqual(['Directory']);
    expect(buildDeliverableRepair(scope,result)).toContain('"misplaced":"release.md"');
    await fs.mkdir(path.join(project,'docs'));
    await fs.copyFile(path.join(project,'release.md'),path.join(project,'docs','release.md'));
    expect((await check(scope)).buildDeliverableChecks![0].requirements!.filter(entry => entry.verdict !== 'passed').map(entry => entry.name)).toEqual(['Single delivered artifact']);
    await fs.unlink(path.join(project,'release.md'));
    expect((await check(scope)).status).toBe('success');
    await fs.writeFile(path.join(project,'docs','release.md'),report.replace('1.2.3','1.2.4'));
    const wrong = await check(scope);
    expect(wrong.buildDeliverableChecks![0].requirements!.filter(entry => entry.verdict !== 'passed').map(entry => entry.name)).toEqual(['Fact · Version']);
    await fs.writeFile(path.join(project,'package.json'),'{"version":"1.2.4"}');
    expect((await check(scope)).error).toContain('source changed');
  });

  it('never identifies an old or ambiguous alternative as the task’s output', async () => {
    await fs.writeFile(path.join(project,'report.txt'),'unrelated');
    const scope = await prepare([{path:'docs/report.txt',operation:'create'}]);
    expect((await check(scope)).buildDeliverableChecks![0].observedPath).toBeUndefined();
    for (const folder of ['a','b']) {
      await fs.mkdir(path.join(project,folder));
      await fs.writeFile(path.join(project,folder,'report.txt'),'new');
    }
    expect((await check(scope)).buildDeliverableChecks![0].observedPath).toBeUndefined();
  });

  it('diagnoses a filename typo separately from the directory and permits a move only with matching task-write evidence', async () => {
    const id = randomUUID();
    await saveWorkspaceCheckpoint({id,scopeId:'scope',agentId:'test',workspaceRoot:project,workspaceRelativePath:'.',
      createdAt:new Date().toISOString(),files:new Map(),totalBytes:0});
    const scope = (await prepareBuildDeliverables({...config([{path:'docs/release.md',operation:'create',facts:[{label:'Version',expected:'1'}]}]),
      buildBaselineId:id,buildBudgetScopeId:'scope'}))!;
    await fs.mkdir(path.join(project,'docs'));
    const value = 'Version: 1';
    await fs.writeFile(path.join(project,'docs','relase.md'),value);
    expect((await check(scope)).buildDeliverableChecks![0].observedPath).toBeUndefined();
    await fs.writeFile(path.join(getWorkspaceCheckpointDirectory(id),'writes','1.json'),JSON.stringify({
      relativePath:'docs/relase.md',before:null,after:value,verified:true,observed:true}));
    const result = await check(scope);
    expect(result.buildDeliverableChecks![0].requirements!.filter(row => row.verdict !== 'passed').map(row => row.name)).toEqual(['Filename']);
    expect(buildDeliverableRepair(scope,result)).toContain('The task created these bytes');
    await fs.writeFile(path.join(project,'docs','relase.md'),'owner edit');
    expect((await check(scope)).buildDeliverableChecks![0].observedPath).toBeUndefined();
  });

  it('ignores illustrative fenced facts and enforces typed zero, false and null JSON fields independently',async () => {
    const scope = await prepare([{path:'report.md',operation:'create',facts:[{label:'Version',expected:'1'}]},
      {path:'proof.json',operation:'create',jsonFields:{count:0,ready:false,summary:null}}]);
    await fs.writeFile(path.join(project,'report.md'),['Example:','~~~','Version: 1','~~~'].join('\n'));
    await fs.writeFile(path.join(project,'proof.json'),'{"count":"0","ready":false,"summary":null}');
    const checks = (await check(scope)).buildDeliverableChecks!;
    expect(checks.map(file => file.requirements!.filter(row => row.verdict !== 'passed').map(row => row.name)))
      .toEqual([['Fact · Version'],['JSON field count']]);
  });

  it.each(['normal','incognito'] as const)('verifies explicit Chat files against the original baseline after resume in %s mode', async privacyMode => {
    const chat: TaskConfig = {taskId:'task01',agentId:'test',workingDirectory:project,prompt:'Prepare the release',privacyMode,
      chatDelivery:{id:randomUUID(),files:[{path:'release.md',operation:'create',facts:[{label:'Version',expected:'1'}]}]}};
    const initial = (await prepareBuildDeliverables(chat))!;
    expect((await check(initial)).status).toBe('interrupted');
    await fs.writeFile(path.join(project,'release.md'),'Version: 1');
    await expect(prepareBuildDeliverables(chat)).rejects.toThrow('used previously');
    const resumed = (await prepareBuildDeliverables({...chat,resumeChatDelivery:true}))!;
    expect((await check(resumed)).status).toBe('success');
    const dirs = await fs.readdir(paths.userData);
    expect(dirs.includes('chat-output-receipts')).toBe(privacyMode === 'normal');
    await expect(prepareBuildDeliverables({...chat,taskId:'other',resumeChatDelivery:true})).rejects.toThrow('original Chat');
  });

  it('requires per-output check receipts, rejects a skipped check and invalidates receipts when bytes change', async () => {
    const scope = (await prepareBuildDeliverables({ ...config([{ path: 'report.txt', operation: 'verify',
      requiredChecks: ['test', 'preview'] }]), agentId: 'owner' }))!;
    await fs.writeFile(path.join(project, 'report.txt'), 'candidate');
    const passed = { kind: 'test', status: 'success', summary: '3 passed' };
    runChecks.mockResolvedValueOnce({ id: 'one', completedAt: 'now', checks: [passed, { kind: 'preview', status: 'skipped', summary: 'Offline' }] });
    expect(await check(scope)).toMatchObject({ status: 'interrupted', buildDeliverableChecks: [{ qualityChecks: [
      { kind: 'test', passed: true }, { kind: 'preview', passed: false }] }] });
    const dir = path.join(paths.userData, 'build-review-screenshots');
    await fs.mkdir(dir);
    const capture = path.join(dir, 'two.png');
    await fs.writeFile(capture, 'capture');
    runChecks.mockResolvedValueOnce({ id: 'two', completedAt: 'now', checks: [passed,
      { kind: 'preview', status: 'success', summary: 'Captured', artifactPath: capture,
        artifactSha256: createHash('sha256').update('capture').digest('hex') }] });
    const result = await check(scope);
    expect(result.status).toBe('success');
    expect((await verifyBuildDeliverables(scope, result, { recheckReceipt: true })).status).toBe('success');
    await fs.writeFile(path.join(project, 'report.txt'), 'other candidate');
    expect((await verifyBuildDeliverables(scope, result, { recheckReceipt: true })).status).toBe('interrupted');
    await fs.writeFile(path.join(project, 'report.txt'), 'candidate');
    await fs.writeFile(capture, 'replacement');
    expect((await verifyBuildDeliverables(scope, result, { recheckReceipt: true })).error).toMatch(/screenshot is missing or changed/);
    expect(runChecks).toHaveBeenCalledTimes(2);
  });

  it('distinguishes existing content, a changed artifact, a newly created file and an explicit verification', async () => {
    await fs.writeFile(path.join(project, 'old.txt'), 'existing');
    const old = await prepare([{ path: 'old.txt', operation: 'create' }]);
    expect(await check(old)).toMatchObject({ status: 'interrupted', error: expect.stringMatching(/already existed/) });
    const unchanged = await prepare([{ path: 'old.txt', operation: 'verify', contains: 'existing' }]);
    expect(await check(unchanged)).toMatchObject({ status: 'success' });
    const needsEdit = await prepare([{ path: 'old.txt', operation: 'update' }]);
    expect(await check(needsEdit)).toMatchObject({ status: 'interrupted', error: expect.stringMatching(/not changed/) });
    await fs.writeFile(path.join(project, 'old.txt'), 'new content');
    expect(await check(needsEdit)).toMatchObject({ status: 'success' });
    expect(await check(unchanged)).toMatchObject({ status: 'interrupted' });
  });

  it('uses the exact name, parent directory, JSON structure and role, and counts related files', async () => {
    await fs.mkdir(path.join(project, 'reports'));
    const rules: BuildDeliverable[] = [
      { path: 'reports/final.json', operation: 'create', role: { field: 'type', value: 'final' },
        jsonFields: { title: 'Release' }, siblings: { extension: '.json', count: 2 } },
      { path: 'reports/notes.json', operation: 'create', format: 'json' },
    ];
    const contract = await prepare(rules);
    await fs.writeFile(path.join(project, 'final.json'), '{}');
    await fs.writeFile(path.join(project, 'reports', 'notes.json'), '{"ok":true}');
    const incomplete = await check(contract);
    expect(incomplete.buildDeliverableChecks?.map(c => c.passed)).toEqual([false, true]);
    expect(buildDeliverableRepair(contract, incomplete)).toContain('reports/final.json');
    expect(buildDeliverableRepair(contract, incomplete)).not.toContain('notes.json');
    await fs.writeFile(path.join(project, 'reports', 'final.json'), '{"title":"Release","type":"draft"}');
    expect((await check(contract)).error).toMatch(/field.*type/);
    await fs.writeFile(path.join(project, 'reports', 'final.json'), '{"title":"Release","type":"final"}');
    expect((await check(contract)).status).toBe('success');
    await fs.writeFile(path.join(project, 'reports', 'extra.json'), '{}');
    expect((await check(contract)).error).toMatch(/found 3/);
    await fs.writeFile(path.join(project, 'reports', 'notes.json'), 'invalid');
    expect((await check(contract)).error).toMatch(/Invalid JSON/);
  });

  it('parses CSV fields, multiline quotes, and exact headers', async () => {
    const contract = await prepare([{ path: 'table.csv', operation: 'verify', csvHeaders: ['Name', 'Description'] }]);
    await fs.writeFile(path.join(project, 'table.csv'), 'Name,Description\r\n"dec","one,\n""two"""\r\n');
    expect((await check(contract)).status).toBe('success');
    await fs.writeFile(path.join(project, 'table.csv'), 'Name,Description\r\nextra,third,column\r\n');
    expect((await check(contract)).error).toMatch(/different numbers/);
    await fs.writeFile(path.join(project, 'table.csv'), 'Name,Other\r\n');
    expect((await check(contract)).error).toMatch(/headers/);
    expect(buildDeliverableRepair(contract, await check(contract))).toBeUndefined();
  });

  it('keeps the original fingerprints on resume and does not inherit requirements on a new turn', async () => {
    const id = randomUUID();
    await saveWorkspaceCheckpoint({ id, agentId: 'test', scopeId: 'scope', workspaceRoot: project,
      workspaceRelativePath: '.', createdAt: new Date().toISOString(), files: new Map(), totalBytes: 0 });
    const run = { ...config([{ path: 'new.txt', operation: 'create' }]), buildBaselineId: id, buildBudgetScopeId: 'scope' };
    await prepareBuildDeliverables(run);
    await fs.writeFile(path.join(project, 'new.txt'), 'new file');
    expect((await check((await prepareBuildDeliverables(run))!)).status).toBe('success');
    await expect(prepareBuildDeliverables({ ...run, buildBudgetScopeId: 'other' })).rejects.toThrow('checkpoint');
    expect(await prepareBuildDeliverables({ ...run, buildDeliverables: undefined })).toBeUndefined();
    expect(await prepareBuildDeliverables({ ...run, buildMode: false })).toBeUndefined();
  });

  it('rejects unsafe paths, unknown rules and duplicate outputs and refuses a redirected project subdirectory', async () => {
    for (const relative of ['../other', 'C:\\other', '\\\\server\\path', 'lpt1.txt', 'a:stream', 'folder/.', 'a.']) {
      expect(() => validateBuildDeliverables([{ path: relative, operation: 'verify' }])).toThrow();
    }
    expect(() => validateBuildDeliverables([{ path: 'a', operation: 'verify', invented: true }])).toThrow();
    expect(() => validateBuildDeliverables([{ path: 'a', operation: 'create' }, { path: 'A', operation: 'create' }])).toThrow();
    const contract = await prepare([{ path: 'sub/doc.txt', operation: 'verify' }]);
    const outside = path.join(paths.userData, 'outside');
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'doc.txt'), 'outside');
    await fs.symlink(outside, path.join(project, 'sub'), 'junction');
    expect(await check(contract)).toMatchObject({ status: 'interrupted', error: expect.stringContaining('symbolic') });
  });
});
