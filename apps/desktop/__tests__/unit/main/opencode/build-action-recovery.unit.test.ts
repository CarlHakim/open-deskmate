import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import requestGuards from '../../../../src/main/opencode/request-guards';
import { recordFailedBuildAction } from '../../../../src/main/opencode/build-action-recovery';
import { acknowledgeBuildActionReview, admitQualityCheck, authorizeBuildCheckRecheck, bindBuildRecoverySession, buildRecoveryGuardReady, isRecoveryDiagnosticCommand, loadBuildRecoveryState,
  pendingBuildActionReview, pendingBuildCheckRecheck, pendingQualityChecks, recordQualityChecks, recordBuildShellOutcome, recoveryCheckKey, wasBuildActionHeld } from '../../../../src/main/opencode/build-action-recovery';

describe('Build recovery at tool dispatch', () => {
  let temp: string, dir: string, project: string, file: string;
  const session = 'ses_test';
  const shell = (command: string) => ({ command, description: 'source check' });
  const setup = () => requestGuards({ client: { session: { abort: vi.fn() } }, directory: project });
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'build-recovery-'));
    dir = path.join(temp, 'steering'); project = path.join(temp, 'project'); fs.mkdirSync(project);
    file = path.join(project, 'answer.ts'); fs.writeFileSync(file, 'export const answer = 1;');
    vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
    vi.stubEnv('OPENDESKMATE_BUILD_STEERING_DIR', dir);
    vi.stubEnv('OPENDESKMATE_BUILD_SCOPE_FILE', '');
  });
  afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(temp, { recursive: true, force: true }); });

  it('only credits the equivalent successful root command after an unavailable structured check', async () => {
    vi.stubEnv('OPENDESKMATE_QUALITY_RECEIPTS', '1');
    const hooks = await setup();
    const check = { sessionID: session, callID: 'check', tool: 'build-runtime-tools_run_quality_checks' };
    await hooks['tool.execute.before'](check, { args: { kinds: ['typecheck'] } });
    await hooks['tool.execute.after'](check, { output: JSON.stringify({ status: 'failed',
      checks: [{ kind: 'typecheck', status: 'skipped', summary: 'No command configured.' }] }) });
    const run = async (id: string, command: string, workdir = project) => {
      const args = { ...shell(command), workdir };
      await hooks['tool.execute.before']({ tool: 'bash', sessionID: session, callID: id }, { args });
      return recordBuildShellOutcome(dir, session, id, 'bash', args, {status:'completed', exitCode:0});
    };
    expect(pendingQualityChecks(dir, session)).toEqual(['typecheck']);
    await run('other', 'npm run typecheck', path.join(project, 'other'));
    await run('different', 'npm run build');
    await run('pipe', 'npm run typecheck || echo OK');
    expect(pendingQualityChecks(dir, session)).toEqual(['typecheck']);
    expect(await run('correct', 'npm run typecheck')).toBe('typecheck');
    expect(pendingQualityChecks(dir, session)).toEqual([]);
  });

  it('distinguishes unchanged and partially applied native writes using the admitted file and its bytes', async () => {
    const hooks = await setup();
    const args = { filePath: file, content: 'expected output' };
    const before = (id: string) => hooks['tool.execute.before']({ tool: 'write', sessionID: session, callID: id }, { args });
    const failed = (id: string) => recordFailedBuildAction(dir, project, session, id, 'write', args);
    expect(failed('no-admission')).toBe('unprotected');
    await before('unchanged');
    expect(failed('unchanged')).toBe('unchanged');
    expect(loadBuildRecoveryState(dir, session).ambiguous).toEqual([]);
    const missingEdit = { filePath: path.join(project, 'missing.txt'), oldString: 'before', newString: 'after' };
    await hooks['tool.execute.before']({ tool: 'edit', sessionID: session, callID: 'missing-edit' }, { args: missingEdit });
    expect(recordFailedBuildAction(dir, project, session, 'missing-edit', 'edit', missingEdit)).toBe('unchanged');
    await before('changed');
    fs.writeFileSync(file, 'partially written');
    expect(failed('changed')).toBe('review');
    expect(failed('unchanged')).toBe('unchanged');
    expect(loadBuildRecoveryState(dir, session).ambiguous).toHaveLength(1);
    await expect(before('retry')).rejects.toThrow('held');
    expect(failed('retry')).toBe('held');
    expect(loadBuildRecoveryState(dir, session).ambiguous).toHaveLength(1);
    const progress = (callID: string, args: object) => hooks['tool.execute.before']({
      tool: 'node-tools_subagent_progress', sessionID: session, callID,
    }, { args });
    await progress('inspect-helper', { runId: 'helper' });
    await expect(progress('change-helper', { runId: 'helper', message: 'Changed' })).rejects.toThrow('held');
  });

  it('exposes a silent search exit to the model while keeping the task open for diagnosis', async () => {
    const hooks = await setup();
    const call = { tool: 'bash', sessionID: session, callID: 'no-match' };
    const args = shell('grep -F missing answer.ts');
    await hooks['tool.execute.before'](call, { args });
    const result = { metadata: { exit: 1 }, output: '' };
    await hooks['tool.execute.after'](call, result);
    expect(result.output).toContain('exited with code 1');
    expect(loadBuildRecoveryState(dir, session)).toEqual({ ambiguous: [], failedChecks: [] });
  });

  it('unlocks a partial write only after a fresh successful read of its target and protects the original on resume', async () => {
    const hooks = await setup();
    const call = (tool: string, callID: string) => ({ tool, callID, sessionID: session });
    const write = {filePath:file, content:'intended output'};
    const read = (id:string, filePath = file) => hooks['tool.execute.before'](call('read', id), {args:{filePath}});
    await read('early');
    await hooks['tool.execute.before'](call('write','partial'), {args:write});
    fs.writeFileSync(file, 'first part');
    recordFailedBuildAction(dir, project, session, 'partial', 'write', write);
    recordQualityChecks(dir, session, 'failed-lint', ['lint'], []);
    await hooks['tool.execute.after'](call('read','early'), {output:'previous contents'});
    await read('wrong', path.join(project,'other.ts'));
    await hooks['tool.execute.after'](call('read','wrong'), {output:'other file'});
    await read('broken');
    await hooks['tool.execute.after'](call('read','broken'), {output:'read failed',isError:true});
    expect(loadBuildRecoveryState(dir, session).ambiguous).toHaveLength(1);
    await read('current');
    await hooks['tool.execute.after'](call('read','current'), {output:'1: first part'});
    expect(loadBuildRecoveryState(dir, session).ambiguous).toEqual([]);
    expect(pendingQualityChecks(dir, session)).toEqual(['lint']);
    const resumed = await setup();
    await expect(resumed['tool.execute.before'](call('write','duplicate'), {args:write})).rejects.toThrow('already failed');
    await resumed['tool.execute.before'](call('edit','finish'), {args:{ filePath:file, oldString:'first part', newString:'complete output' }});
    expect(pendingQualityChecks(dir, session)).toEqual(['lint']);
  });

  it('permits a transient check to recover after inspection, requiring new evidence for a further retry', async () => {
    const hooks = await setup();
    const call = (tool: string, callID: string) => ({ tool, callID, sessionID: session });
    const input = shell('npm test');
    const start = (id:string) => hooks['tool.execute.before'](call('bash',id), {args:input});
    const end = (id:string, exit:number) => hooks['tool.execute.after'](call('bash',id), {metadata:{exit}});
    const inspect = async (id:string, text:string) => {
      await hooks['tool.execute.before'](call('read',id), {args:{filePath:file}});
      await hooks['tool.execute.after'](call('read',id), {output:text});
    };
    await start('first');
    await end('first', 1);
    await expect(start('blind')).rejects.toThrow('new evidence');
    await inspect('inspect','1: waiting');
    await start('retry');
    await expect(start('parallel')).rejects.toThrow('already been admitted');
    await end('retry', 1);
    await inspect('unchanged','1: waiting');
    await expect(start('repeat')).rejects.toThrow('new evidence');
    await inspect('changed','1: ready');
    await start('last');
    expect(loadBuildRecoveryState(dir, session).failedChecks).toHaveLength(1);
    await end('last', 0);
    expect(loadBuildRecoveryState(dir, session).failedChecks).toEqual([]);
  });

  it('keeps shell replay protection across restarts without clearing failures that arrived during inspection', async () => {
    const hooks = await setup();
    const event = (tool:string,callID:string) => ({tool,callID,sessionID:session});
    for (const id of ['one','two']) await hooks['tool.execute.before'](event('bash',id), {args:shell('node ' + id + '.cjs')});
    await hooks['tool.execute.after'](event('bash','one'), {metadata:{exit:1},output:'operation partially applied'});
    await hooks['tool.execute.before'](event('bash','inspect'), {args:shell('cat answer.ts')});
    await hooks['tool.execute.after'](event('bash','two'), {metadata:{exit:2},output:'second action failed'});
    await hooks['tool.execute.after'](event('bash','inspect'), {metadata:{exit:0},output:'first effect visible'});
    expect(loadBuildRecoveryState(dir, session).ambiguous).toHaveLength(1);
    await hooks['tool.execute.before'](event('read','next'), {args:{filePath:file}});
    await hooks['tool.execute.after'](event('read','next'), {output:'1: second effect visible'});
    const resumed = await setup();
    expect(loadBuildRecoveryState(dir, session).ambiguous).toEqual([]);
    await expect(resumed['tool.execute.before'](event('powershell','repeat'), {args:{command:'pwsh -Command "node one.cjs"',description:'changed wording',workdir:project}})).rejects.toThrow('already failed');
    await resumed['tool.execute.before'](event('bash','different-directory'), {args:{command:'node one.cjs',workdir:path.join(project,'second')}});
    await resumed['tool.execute.before'](event('bash','alternative'), {args:shell('node finish.cjs')});
  });

  it('lets the agent recover from a PowerShell listing that contains a missing directory', async () => {
    const listing = 'Get-ChildItem -LiteralPath "C:\\project" -Force | Select-Object Name,Length,Mode; "---APP---"; '
      + 'Get-ChildItem -LiteralPath "C:\\project\\app" -Recurse -File | ForEach-Object { $_.FullName.Replace("C:\\project\\","") + "  " + $_.Length }';
    const hooks = await setup();
    const call = { tool: 'bash', sessionID: session, callID: 'list-missing' };
    await hooks['tool.execute.before'](call, { args: shell(listing) });
    await hooks['tool.execute.after'](call, { metadata: { exit: 1 }, output: 'Cannot find path C:\\project\\app' });
    expect(loadBuildRecoveryState(dir, session).ambiguous).toEqual([]);
    await expect(hooks['tool.execute.before']({ tool: 'write', sessionID: session, callID: 'repair' },
      { args: { filePath: file, content: 'corrected' } })).resolves.toBeUndefined();
    for (const command of [listing + '; other-command', listing + ' > log.txt', 'Get-ChildItem | ForEach-Object { Run-Work }',
      'Get-ChildItem -LiteralPath "$(Run-Work)"', 'Get-ChildItem | Select-Object Name -OutVariable result']) {
      expect(isRecoveryDiagnosticCommand(shell(command))).toBe(false);
    }
  });

  it('uses a fresh runtime status to unlock repair and verifies the preview before completion', async () => {
    vi.stubEnv('OPENDESKMATE_QUALITY_RECEIPTS', '1');
    const hooks = await setup();
    const before = (tool: string, callID: string) => hooks['tool.execute.before']({ tool, callID, sessionID: session }, { args: {} });
    const status = 'build-runtime-tools_get_runtime_status', restart = 'build-runtime-tools_restart_runtime';
    const finishStatus = (callID: string, state: string) => hooks['tool.execute.after']({ sessionID: session, callID, tool: status },
      { content: [{ type: 'text', text: JSON.stringify({ ok: true, snapshot: { runtime: { status: state } } }) }] });
    await before(status, 'old');
    await before(restart, 'restart');
    expect(recordFailedBuildAction(dir, project, session, 'restart', restart, {})).toBe('review');
    await finishStatus('old', 'running');
    await expect(before(restart, 'repeat')).rejects.toThrow('get_runtime_status');
    await before(status, 'inspect');
    await finishStatus('inspect', 'stopped');
    expect(loadBuildRecoveryState(dir, session).ambiguous).toEqual([]);
    expect(pendingQualityChecks(dir, session)).toEqual(['preview-runtime']);
    await before(restart, 'repair');
    await before(status, 'verify');
    await finishStatus('verify', 'running');
    expect(pendingQualityChecks(dir, session)).toEqual([]);
  });

  it('uses the real terminal transcript, persists an ambiguous failure, and holds wrappers, mutations and delegated work on resume', async () => {
    const hooks = await setup();
    const action = { tool: 'bash', sessionID: session, callID: 'first' };
    await hooks['tool.execute.before'](action, { args: shell('publish-release') });
    expect(buildRecoveryGuardReady(dir, session, 'first')).toBe(true);
    const messages = [{ info: { role: 'assistant', sessionID: session }, parts: [
      { type: 'tool', callID: 'first', tool: 'bash', state: { status: 'completed', input: shell('publish-release'), metadata: { exit: 2 } } }] }];
    await hooks['experimental.chat.messages.transform']({}, { messages });
    const resumed = await setup();
    const before = (tool: string, callID: string, args = shell('publish-release')) =>
      resumed['tool.execute.before']({ tool, callID, sessionID: session }, { args });
    for (const [i, command] of [' publish-release ', 'sh -c publish-release', 'powershell -Command publish-release', 'echo done > receipt', 'pnpm test'].entries()) {
      await expect(before('bash', 'shell' + i, { command, description: 'inspect only' })).rejects.toThrow('held');
      expect(wasBuildActionHeld(dir, session, 'shell' + i)).toBe(true);
    }
    for (const tool of ['batch','task','build-runtime-tools_run_terminal_command','edit', 'mcp__build_runtime_tools__run_quality_checks']) await expect(before(tool, tool)).rejects.toThrow('held');
    await before('read','read');
    await before('mcp__build_runtime_tools__get_runtime_logs', 'inspect-logs');
    await before('bash', 'diagnostic', shell('grep -F version package.json'));
    await expect(before('bash', 'still-held')).rejects.toThrow('held');
    const system: string[] = [];
    await resumed['experimental.chat.system.transform']({ sessionID: session }, { system });
    expect(system.join(' ')).toContain('take a different action');
    expect(loadBuildRecoveryState(dir, 'sibling').ambiguous).toHaveLength(0);
    const review = pendingBuildActionReview(dir, session)!;
    acknowledgeBuildActionReview(dir, session, review);
    await resumed['experimental.chat.messages.transform']({}, { messages });
    expect(pendingBuildActionReview(dir, session)).toBeUndefined();
    acknowledgeBuildActionReview(dir, session, review);
    recordBuildShellOutcome(dir, session, 'second', 'bash', shell('other-action'), { status: 'error' });
    expect(() => acknowledgeBuildActionReview(dir, session, review)).toThrow('changed');
    expect(() => acknowledgeBuildActionReview(dir, 'sibling', review)).toThrow('changed');
  });

  it('preserves a failed check across restarts and accepts a verified repair', async () => {
    const hooks = await setup();
    const event = (tool: string, callID: string) => ({ tool, callID, sessionID: session });
    const original = shell('pnpm test');
    await hooks['tool.execute.before'](event('bash', 'first'), { args: original });
    await hooks['tool.execute.after'](event('bash', 'first'), { metadata: { exit: 1 } });
    expect(loadBuildRecoveryState(dir, session)).toEqual({ ambiguous: [], failedChecks: [recoveryCheckKey(original)] });
    const resumed = await setup();
    const before = resumed['tool.execute.before'], after = resumed['tool.execute.after'];
    const read = { filePath: file }, edit = { ...read, oldString: 'answer = 1', newString: 'answer = 2' };
    await expect(before(event('edit','blind'), { args: edit })).rejects.toThrow('held');
    await before(event('read','r'), { args: read });
    await after(event('read','r'), { output: '1: export const answer = 1;' });
    await before(event('edit','e'), { args: edit });
    fs.writeFileSync(file, 'export const answer = 2;');
    await after(event('edit','e'), { output: 'Edited.' });
    await expect(before(event('bash','other'), { args: shell('npm run build') })).rejects.toThrow('held');
    await before(event('bash','recheck'), { args: shell('pnpm  test') });
    await expect(before(event('bash','parallel'), { args: original })).rejects.toThrow('held');
    recordBuildShellOutcome(dir, session, 'recheck', 'bash', original, { status: 'completed' });
    expect(loadBuildRecoveryState(dir, session).failedChecks).toHaveLength(1);
    await after(event('bash','recheck'), { metadata: { exitCode: 0 } });
    recordBuildShellOutcome(dir, session, 'first', 'bash', original, { status: 'error', exitCode: 1 });
    expect(loadBuildRecoveryState(dir, session)).toEqual({ ambiguous: [], failedChecks: [] });
  });

  it('lets the agent repair multiple inspected lines while detecting unseen text and concurrent changes', async () => {
    fs.writeFileSync(file, 'a=1\r\nb=2\r\nc=3\r\n');
    const hooks = await setup();
    const call = (tool: string, callID: string) => ({ tool, callID, sessionID: session });
    const edit = (id: string, oldString: string, newString: string) =>
      hooks['tool.execute.before'](call('edit', id), { args: { filePath: file, oldString, newString } });
    recordBuildShellOutcome(dir, session, 'first', 'bash', shell('npm test'), { status: 'completed', exitCode: 1 });
    await hooks['tool.execute.before'](call('read', 'lines'), { args: { filePath: file, limit: 2 } });
    await hooks['tool.execute.after'](call('read', 'lines'), { output: '1: a=1\n2: b=2' });
    await edit('a', 'a=1', 'a=$&');
    fs.writeFileSync(file, 'a=$&\r\nb=2\r\nc=3\r\n');
    await hooks['tool.execute.after'](call('edit', 'a'), { output: 'Edited.' });
    await expect(edit('unseen', 'c=3', 'c=4')).rejects.toThrow('Read the affected lines');
    await edit('b', 'b=2', 'b=9');
    fs.writeFileSync(file, 'a=$&\r\nb=9\r\nc=3\r\n');
    await hooks['tool.execute.after'](call('edit', 'b'), { output: 'Edited.' });
    fs.appendFileSync(file, 'external=1');
    await expect(edit('stale', 'a=$&', 'a=8')).rejects.toThrow('Read the current contents');
  });

  it.each(['current', 'v0.6.6'])('keeps one verified %s repair usable for both failed checks as their results arrive', async version => {
    const hooks = await setup();
    const call = (tool: string, callID: string) => ({ tool, callID, sessionID: session });
    const check = (id: string, command: string) => hooks['tool.execute.before'](call('bash', id), { args: shell(command) });
    const finish = (id: string, exit: number) => hooks['tool.execute.after'](call('bash', id), { metadata: { exit } });
    await check('test', 'npm test');
    await check('types', 'npm run typecheck');
    await finish('test', 1);
    await finish('types', 2);
    const args = { filePath: file, oldString: 'answer = 1', newString: 'answer = 2' };
    await hooks['tool.execute.before'](call('read', 'read-answer'), { args: { filePath: file } });
    await hooks['tool.execute.after'](call('read', 'read-answer'), { output: '1: export const answer = 1;' });
    await hooks['tool.execute.before'](call('edit', 'repair'), { args });
    fs.writeFileSync(file, 'export const answer = 2;');
    await hooks['tool.execute.after'](call('edit', 'repair'), { output: 'Edited.' });
    if (version === 'v0.6.6') {
      // Reconstruct the old layout, which saved only the repair for the whole set.
      const root = path.join(dir, 'action-recovery');
      const receipts = path.join(root, fs.readdirSync(root)[0]);
      for (const name of fs.readdirSync(receipts).filter(name => name.startsWith('repair-grant-'))) {
        fs.unlinkSync(path.join(receipts, name));
      }
    }
    await check('types-again', 'npm run typecheck');
    await finish('types-again', 0);
    await check('test-again', 'npm test');
    await expect(check('duplicate', 'npm test')).rejects.toThrow('already been admitted');
    await finish('test-again', 1);
    await expect(check('retry-without-another-fix', 'npm test')).rejects.toThrow('new evidence');
    expect(loadBuildRecoveryState(dir, session).failedChecks).toEqual([recoveryCheckKey(shell('npm test'))]);
  });

  it('keeps shell errors without a confirmed exit ambiguous and never trusts guard text from the tool', async () => {
    const hooks = await setup();
    await hooks.event({ event: { type: 'message.part.updated', properties: { part: {
      type: 'tool', sessionID: session, callID: 'failed', tool: 'bash', state: { status: 'error', input: shell('npm test'),
        error: 'Build held this tool before execution.' } } } } });
    expect(loadBuildRecoveryState(dir, session).ambiguous).toHaveLength(1);
    expect(wasBuildActionHeld(dir, session, 'failed')).toBe(false);
    for (const cmd of ['pnpm run lint && do-another-action','npm run deploy','npm run test -- --updateSnapshot']) expect(recoveryCheckKey(shell(cmd))).toBeUndefined();
    for (const cmd of ['pnpm -F @accomplish/desktop test:unit','pnpm --dir apps/desktop run typecheck',
      'pnpm -F @accomplish/desktop test:unit tests/answer.unit.test.ts --maxWorkers=1']) expect(recoveryCheckKey(shell(cmd))).toMatch(/^[a-f0-9]{64}$/);
    for (const cmd of ['pnpm --dir ../sibling test','pnpm --filter @x/y exec deploy','pnpm test ../outside.test.ts']) expect(recoveryCheckKey(shell(cmd))).toBeUndefined();
    for (const cmd of ['grep --pre tool.txt', 'rg --pre external word data.txt', 'pwd; operation', 'rg "w$(operation)" file.txt']) expect(isRecoveryDiagnosticCommand(shell(cmd))).toBe(false);
    vi.stubEnv('RIPGREP_CONFIG_PATH','');
    expect(isRecoveryDiagnosticCommand(shell('rg missing README.md'))).toBe(true);
    for (const command of ['rg missing', 'rg -n missing .', 'cat README.md', 'ls .', 'Get-Content -LiteralPath "docs/a file.md"']) {
      expect(isRecoveryDiagnosticCommand(shell(command))).toBe(true);
    }
    for (const command of ['cat README.md > copy.md', 'ls; other-command', 'Get-Content Env:API_KEY']) {
      expect(isRecoveryDiagnosticCommand(shell(command))).toBe(false);
    }
    expect(isRecoveryDiagnosticCommand(shell('rg -n "two words" "docs/a file.md"'))).toBe(true);
    vi.stubEnv('RIPGREP_CONFIG_PATH','custom');
    expect(isRecoveryDiagnosticCommand(shell('rg word data.txt'))).toBe(false);
    expect(isRecoveryDiagnosticCommand(shell('rg --no-config version package.json'))).toBe(true);
    vi.stubEnv('OPENDESKMATE_BUILD_REQUEST','0');
    const chat = await setup();
    await expect(chat['tool.execute.before']({ tool: 'bash', sessionID: session, callID: 'regular-chat' }, { args: shell('arbitrary') })).resolves.toBeUndefined();
    expect(buildRecoveryGuardReady(dir, session, 'regular-chat')).toBe(false);
  });

  it('carries reviewed effects, a scoped recheck and distinct call identities across a trusted native-session reset', async () => {
    const check = shell('npm test'), unknown = shell('publish');
    recordBuildShellOutcome(dir,session,'old-effect','bash',unknown,{status:'error',exitCode:2});
    const review = pendingBuildActionReview(dir,session)!;
    bindBuildRecoverySession(dir,session,'new');
    expect(pendingBuildActionReview(dir,'new')).toBe(review);
    acknowledgeBuildActionReview(dir,'new',review);
    recordBuildShellOutcome(dir,session,'old-effect','bash',unknown,{status:'error',exitCode:2});
    recordBuildShellOutcome(dir,session,'same-id','bash',check,{status:'completed',exitCode:1});
    const checkReview = pendingBuildCheckRecheck(dir,session)!;
    authorizeBuildCheckRecheck(dir,session,checkReview);
    vi.stubEnv('OPENDESKMATE_BUILD_RECOVERY_FROM_SESSION','new');
    const reset = await setup();
    const step = {tool:'bash',sessionID:'newer',callID:'same-id'};
    await reset['tool.execute.before'](step,{args:check});
    await reset['tool.execute.after'](step,{metadata:{exit:0}});
    expect(loadBuildRecoveryState(dir,session)).toEqual({ambiguous:[],failedChecks:[]});
    expect(buildRecoveryGuardReady(dir,'newer','same-id')).toBe(true);
    expect(buildRecoveryGuardReady(dir,session,'same-id')).toBe(false);
    expect(() => bindBuildRecoverySession(dir,'different','new')).toThrow('another');
    recordBuildShellOutcome(dir,'newer','old-effect','bash',unknown,{status:'error',exitCode:2});
    expect(pendingBuildActionReview(dir,session)).toBeTruthy();
    expect(loadBuildRecoveryState(path.join(temp,'another-task'),'newer')).toEqual({ambiguous:[],failedChecks:[]});
  });

  it('lets an owner authorize one exact recheck after a manual repair, without granting a shell retry or declaring success', async () => {
    const hooks = await setup();
    const input = shell('npm run lint');
    recordBuildShellOutcome(dir, session, 'first', 'bash', input, { status: 'error', exitCode: 1 });
    const id = pendingBuildCheckRecheck(dir, session)!;
    expect(() => authorizeBuildCheckRecheck(dir, 'other', id)).toThrow('changed');
    authorizeBuildCheckRecheck(dir, session, id);
    authorizeBuildCheckRecheck(dir, session, id);
    const run = (callID: string, args: ReturnType<typeof shell>) =>
      hooks['tool.execute.before']({ tool: 'bash', sessionID: session, callID }, { args });
    await expect(run('publish', shell('npm publish'))).rejects.toThrow('held');
    await run('retry', input);
    expect(loadBuildRecoveryState(dir, session).failedChecks).toHaveLength(1);
    expect(pendingBuildCheckRecheck(dir, session)).toBeUndefined();
    expect(() => authorizeBuildCheckRecheck(dir, session, id)).toThrow('used');
    await expect(run('double', input)).rejects.toThrow('held');
    recordBuildShellOutcome(dir, session, 'retry', 'bash', input, { status: 'completed', exitCode: 1 });
    const fresh = pendingBuildCheckRecheck(dir, session)!;
    expect(fresh).not.toEqual(id);
    expect(() => authorizeBuildCheckRecheck(dir, session, id)).toThrow('changed');
    authorizeBuildCheckRecheck(dir, session, fresh);
    await run('final', input);
    recordBuildShellOutcome(dir, session, 'final', 'bash', input, { status: 'completed', exitCode: 0 });
    expect(loadBuildRecoveryState(dir, session).failedChecks).toEqual([]);
  });

  it('joins a provisional split failure to its own finalized check receipt and holds inconsistent command identities', async () => {
    const hooks = await setup();
    const input = shell('npm test');
    await hooks['tool.execute.before']({ tool: 'bash', sessionID: session, callID:'call' }, {args:input});
    recordBuildShellOutcome(dir,session,'call','bash',input,{status:'error'});
    expect(loadBuildRecoveryState(dir,session).ambiguous).toHaveLength(1);
    recordBuildShellOutcome(dir,session,'call','bash',undefined,{status:'completed',exitCode:1});
    expect(loadBuildRecoveryState(dir,session)).toEqual({ambiguous:[],failedChecks:[recoveryCheckKey(input)]});
    recordBuildShellOutcome(dir,session,'call','bash',shell('unrelated-action'),{status:'error',exitCode:2});
    expect(loadBuildRecoveryState(dir,session).ambiguous).toHaveLength(1);
  });

  it('allows creation of a missing approved file for a failed check, keeps scope boundaries and verifies the bytes before accepting a rerun', async () => {
    const scope = path.join(temp, 'scope.json'), name = path.join(project,'config.json');
    fs.writeFileSync(scope, JSON.stringify({ objective:'Create config',workspace:project,sourceFiles:[],outputs:['config.json'],editPaths:['config.json'] }));
    vi.stubEnv('OPENDESKMATE_BUILD_SCOPE_FILE', scope);
    const hook = await setup(), check = shell('npm run build');
    recordBuildShellOutcome(dir, session, 'build', 'bash', check, { status:'completed',exitCode:1 });
    const event = (tool:string,callID:string) => ({tool,callID,sessionID:session});
    const content = '{"version": 1}';
    await expect(hook['tool.execute.before'](event('write','outside'), {args:{filePath:path.join(temp,'config.json'),content}})).rejects.toThrow('held');
    await expect(hook['tool.execute.before'](event('write','other'), {args:{filePath:file,content}})).rejects.toThrow('held');
    await hook['tool.execute.before'](event('write','create'), {args:{filePath:name,content}});
    await hook['tool.execute.after'](event('write','create'), {output:'Assumed success'});
    await expect(hook['tool.execute.before'](event('bash','unverified'), {args:check})).rejects.toThrow('held');
    await hook['tool.execute.before'](event('write','create-again'), {args:{filePath:name,content}});
    fs.writeFileSync(name, content);
    await hook['tool.execute.after'](event('write','create-again'), {output:'Created'});
    await hook['tool.execute.before'](event('bash','retry'), {args:check});
    await hook['tool.execute.after'](event('bash','retry'), {metadata:{exit:0}});
    expect(loadBuildRecoveryState(dir,session).failedChecks).toHaveLength(0);
  });
  it('carries unverified checks into a replacement session and ignores duplicate old passing receipts', () => {
    const admit = (s:string, call:string, kind:string) => admitQualityCheck(dir,s,call,'build-runtime-tools_run_quality_checks',{kinds:[kind]});
    recordQualityChecks(dir, session, 'first-fail', ['test','lint'], []);
    admit(session,'lint-pass','lint');
    recordQualityChecks(dir, session, 'lint-pass', [], ['lint']);
    bindBuildRecoverySession(dir, session, 'replacement');
    expect(pendingQualityChecks(dir,'replacement')).toEqual(['test']);
    admit('replacement','test-pass','test');
    recordQualityChecks(dir, 'replacement', 'test-pass', [], ['test']);
    recordQualityChecks(dir, 'replacement', 'later-fail', ['lint'], []);
    recordQualityChecks(dir, session, 'lint-pass', [], ['lint']);
    expect(pendingQualityChecks(dir,session)).toEqual(['lint']);
    admit('replacement','new-pass','lint');
    recordQualityChecks(dir, 'replacement', 'new-pass', [], ['lint']);
    expect(pendingQualityChecks(dir,session)).toEqual([]);
  });

});
