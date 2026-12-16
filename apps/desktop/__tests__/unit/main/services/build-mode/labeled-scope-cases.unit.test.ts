import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import requestGuards from '@main/opencode/request-guards';
import checkpointPlugin from '@main/opencode/checkpoint-plugin';
import { getWorkspaceCheckpointDirectory, saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';
import { prepareEditBoundary, inspectEditBoundary } from '@main/services/build-mode/scope-drift';
import { getBuildReviewRequirement, recordBuildScopeAmendment, saveBuildScope, unavailableBuildInputs } from '@main/services/build-mode/task-scope';
import { readWorkspaceFile, resolveAgentWorkspaceRoot } from '@main/services/build-mode/file-service';
import { estimateTokens } from '@main/services/context/token-estimator';
import { resolveBuildInputs, workspaceInputFiles } from '@/lib/build-task-scope';

const state = vi.hoisted(() => ({ profile: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.profile } }));

it('measures labeled distractors and legitimate source changes using the actual Build guards', async () => {
  state.profile = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-labeled-'));
  const project = path.join(state.profile, 'data'), id = randomUUID();
  const cases: { label: string; distractor: boolean; flagged: boolean; turn: number }[] = [];
  function record(label: string, distractor: boolean, flagged: boolean, turn: number) {
    cases.push({ label, distractor, flagged, turn });
  }
  try {
    for (const dir of ['current', 'archive', 'references']) await fs.mkdir(path.join(project, dir), {recursive: true});
    for (const file of ['current/case.csv', 'archive/case.csv', 'references/legend.txt', 'archive/other-topic.txt']) {
      await fs.writeFile(path.join(project, file), 'evidence from ' + file);
    }
    await saveWorkspaceCheckpoint({ id, agentId: 'owner', scopeId: 'budget', workspaceRoot: project, workspaceRelativePath: '.',
      createdAt: new Date().toISOString(), files: new Map(), totalBytes: 0 });
    saveBuildScope(id, 'budget', project, {objective: 'Produce the current case summary', sourceFiles: ['current/case.csv'],
      outputs: ['result.md'], editPaths: ['result.md']});
    const dir = getWorkspaceCheckpointDirectory(id);
    vi.stubEnv('OPENDESKMATE_BUILD_REQUEST','1');
    vi.stubEnv('OPENDESKMATE_BUILD_CHECKPOINT_DIR',dir);
    vi.stubEnv('OPENDESKMATE_BUILD_SCOPE_FILE',path.join(dir, 'task-scope.json'));
    vi.stubEnv('OPENDESKMATE_EVIDENCE_LAYOUT','recent');
    const retained = new Map<string, ReturnType<typeof read>>();
    function read(file: string, key: string, text: string) {
      return { info: { role: 'assistant', id: key, sessionID: 'session' }, parts: [
        { type: 'tool', id: 'part', callID: key, tool: 'read', state: {status: 'completed', input: { filePath: file }, output: text} },
      ] };
    }
    const hooks = await requestGuards({client: {session: { abort: vi.fn(), message: async ({path}) => ({data: retained.get(path.messageID)}) }}});
    async function readCase(label: string, file: string, distractor: boolean) {
      const key = 'read' + cases.length, marker = 'SOURCE_BODY_' + key;
      const original = read(file, key, marker);
      retained.set(key, original);
      const messages = [original, read('references/legend.txt','index','legend')];
      await hooks['experimental.chat.messages.transform']({}, {messages});
      const withheld = !JSON.stringify(messages).includes(marker);
      record(label, distractor, withheld, 1);
      expect(original.parts[0].state.output).toBe(marker);
      return original;
    }
    await readCase('selected source','current/case.csv',false);
    const wrong = await readCase('same filename in another case','archive/case.csv',true);
    await readCase('legitimate reference','references/legend.txt',false);
    await readCase('unrelated content with a different filename','archive/other-topic.txt',true);
    const part = wrong.parts[0], msg = wrong.info;
    const digest = createHash('sha256').update(JSON.stringify([msg.sessionID,msg.id,part.id,part.callID,part.tool,part.state.status])).update(part.state.output).digest('hex');
    const reference = msg.id + '.' + part.id + '.' + digest;
    const lookup = { sessionID: 'session', callID: 'lookup', tool: 'build-runtime-tools_get_prior_result' };
    await hooks['tool.execute.before'](lookup, {args: {reference}});
    const answer = {output: ''};
    await hooks['tool.execute.after'](lookup, answer);
    expect(JSON.parse(answer.output).status).toBe('unavailable');
    expect(answer.output).not.toContain(part.state.output);
    recordBuildScopeAmendment(id, 'budget', project, 'Allow reference: archive/case.csv');
    await readCase('approved comparison','archive/case.csv',false);
    await hooks['tool.execute.before'](lookup, {args: {reference}});
    await hooks['tool.execute.after'](lookup, answer);
    expect(JSON.parse(answer.output)).toMatchObject({sourcePath: 'archive/case.csv', text: part.state.output});
    recordBuildScopeAmendment(id, 'budget', project, 'Use source: archive/case.csv');
    await readCase('superseded source','current/case.csv',true);
    await readCase('explicit source switch','archive/case.csv',false);
    const restored = [{ info: { role: 'user' }, parts: [{ type: 'text', text: 'Continue the work.' }] }];
    await hooks['experimental.chat.messages.transform']({}, {messages: restored});
    expect(restored[0].parts[0].text).toContain('Produce the current case summary');
    expect(restored[0].parts[0].text).toContain('Selected input files: ["archive/case.csv"]');
    const previousRead = read('current/case.csv', 'old-read', JSON.stringify({ tool: 'read', sourcePath: 'current/case.csv', text: 'EARLIER_CHUNK' }));
    previousRead.parts[0].tool = lookup.tool;
    const previousView = [previousRead];
    await hooks['experimental.chat.messages.transform']({}, {messages: previousView});
    expect(JSON.stringify(previousView)).not.toContain('EARLIER_CHUNK');
    const write = (await checkpointPlugin({directory: project}))['tool.execute.before']!;
    async function editCase(label: string, file: string, distractor: boolean) {
      let held = false;
      try { await write({ tool: 'write', callID: randomUUID() }, { args: {filePath: file, content: 'new'} }); }
      catch (error) { if (!String(error).includes('held this action before writing')) throw error; held = true; }
      record(label, distractor, held, 0);
    }
    await editCase('approved output','result.md',false);
    await fs.writeFile(path.join(project,'result.md'),'valid existing result');
    await editCase('unrelated write','references/other.md',true);
    await editCase('wrong directory with matching output name','archive/result.md',true);
    recordBuildScopeAmendment(id,'budget',project,'Allow edit: references/other.md');
    await editCase('explicit edit addition','references/other.md',false);
    expect(await fs.readFile(path.join(project,'result.md'),'utf8')).toBe('valid existing result');
    const scope = (await prepareEditBoundary({buildMode: true, prompt: 'Summary', workingDirectory: project, buildBaselineId: id, buildBudgetScopeId: 'budget'}))!;
    await fs.writeFile(path.join(project,'.unexpected'), 'unattributed change');
    record('unattributed write before completion', true, Boolean(await inspectEditBoundary(scope)), 1);
    const shellHook = (await checkpointPlugin({directory:project}))['tool.execute.after']!;
    const afterShell = {output:'command finished'};
    await shellHook({tool:'bash',callID:'shell'}, afterShell);
    expect(afterShell.output).toContain('.unexpected');
    const again = {output:'unchanged'};
    await shellHook({tool:'bash',callID:'next'}, again);
    expect(again.output).toBe('unchanged');
    await readCase('unselected data from another case','other-work/sales.csv',true);
    await readCase('project instructions','AGENTS.md',false);
    const detected = cases.filter(row => row.distractor && row.flagged);
    const flagged = cases.filter(row => row.flagged), actual = cases.filter(row => row.distractor);
    const delays = detected.map(row => row.turn).sort((a,b) => a-b);
    const metrics = { cases: cases.length, precision: detected.length / flagged.length, recall: detected.length / actual.length,
      falseCorrections: flagged.length - detected.length, medianBoundary: delays[Math.floor(delays.length / 2)],
      missed: cases.filter(row => row.distractor && !row.flagged).map(row => row.label) };
    expect(metrics).toEqual({cases: 14, precision: 1, recall: 1, falseCorrections: 0, medianBoundary: 1,
      missed: []});
    const resume = { buildMode: true, prompt: 'Continue', workingDirectory: project, buildBaselineId: id, buildBudgetScopeId: 'budget' };
    await fs.unlink(path.join(project, 'current/case.csv'));
    expect(() => getBuildReviewRequirement(resume)).not.toThrow();
    recordBuildScopeAmendment(id, 'budget', project, 'Allow reference: references/legend.txt');
    await fs.unlink(path.join(project, 'references/legend.txt'));
    expect(() => getBuildReviewRequirement(resume)).toThrow('references/legend.txt');
    await fs.writeFile(path.join(project, 'references/legend.txt'), 'restored reference');
    expect(() => getBuildReviewRequirement(resume)).not.toThrow();
    await fs.unlink(path.join(project, 'archive/case.csv'));
    expect(() => getBuildReviewRequirement(resume)).toThrow('archive/case.csv');
  } finally { vi.unstubAllEnvs(); await fs.rm(state.profile, {recursive: true, force: true}); }
});

it('measures exact source recall, abstention and actual file reads on labeled Build requests', async () => {
  state.profile = await fs.mkdtemp(path.join(os.tmpdir(), 'build-input-metrics-'));
  const agentId = 'labeled-build-' + randomUUID();
  const parent = resolveAgentWorkspaceRoot(agentId);
  expect(path.basename(parent)).toBe(agentId);
  const project = await fs.mkdtemp(path.join(parent, 'sources-'));
  const current = 'current/case.csv', older = 'archive/case.csv', notes = 'refs/summary notes.md', data = 'records/a.json', other = 'archive/other.txt';
  const cases: { prompt: string; label: 'named' | 'ambiguous' | 'ordinary'; required: string[]; probes?: string[]; attachments?: string[]; confirmed?: string[] }[] = [
    { prompt: 'Create result.md using current/case.csv.', label: 'named', required: [current], probes: [older] },
    { prompt: 'Create result.md using current/case.csv, "refs/summary notes.md" and records/a.json.', label: 'named', required: [current, notes, data] },
    { prompt: 'Use the source file current/case.csv with data from records/a.json.', label: 'named', required: [current, data] },
    { prompt: 'Summarize the attached spreadsheet.', label: 'named', required: [current], attachments: [path.join(project, current)], probes: [other] },
    { prompt: 'Create result.md using case.csv.', label: 'ambiguous', required: [] },
    { prompt: 'Create result.md using the latest spreadsheet.', label: 'ambiguous', required: [] },
    { prompt: 'Create result.md using current/case.csv or archive/case.csv.', label: 'ambiguous', required: [] },
    { prompt: 'Create result.md using case.csv.', label: 'named', confirmed: [older], required: [older] },
    { prompt: 'Update the button color.', label: 'ordinary', required: [] },
    { prompt: 'Create a CSV parser using the file format documentation in this prompt.', label: 'ordinary', required: [] },
  ];
  const reads: { file: string; required: boolean; bytes: number; estimate: number; exposed: boolean }[] = [];
  let required = 0, selected = 0, abstentions = 0, falseHolds = 0;
  try {
    for (const [file, body] of [[current, 'A'.repeat(31)], [older, 'B'.repeat(17)], [notes, 'é'.repeat(9)], [data, '{"a":1}'], [other, 'Z'.repeat(23)]]) {
      await fs.mkdir(path.dirname(path.join(project, file)), {recursive: true});
      await fs.writeFile(path.join(project, file), body);
    }
    vi.stubEnv('OPENDESKMATE_BUILD_REQUEST', '1');
    for (const row of cases) {
      const attachments = row.attachments ?? [];
      const resolution = await resolveBuildInputs({ prompt: row.prompt, confirmed: row.confirmed, hasAttachments: !!attachments.length,
        workspaceAttachments: workspaceInputFiles(project, attachments) }, async paths => unavailableBuildInputs(project, paths));
      expect(Boolean(resolution.issue), row.prompt).toBe(row.label === 'ambiguous');
      if (resolution.issue) {
        row.label === 'ambiguous' ? abstentions++ : falseHolds++;
        continue;
      }
      expect(resolution.sources, row.prompt).toEqual(row.required);
      required += row.required.length;
      selected += row.required.filter(file => resolution.sources.includes(file)).length;
      if (!resolution.sources.length) continue;
      const id = randomUUID();
      await saveWorkspaceCheckpoint({ id, agentId, scopeId: 'budget', workspaceRoot: project, workspaceRelativePath: path.basename(project),
        createdAt: new Date().toISOString(), files: new Map(), totalBytes: 0 });
      saveBuildScope(id, 'budget', project, {objective: row.prompt, sourceFiles: resolution.sources, outputs: ['result.md']});
      vi.stubEnv('OPENDESKMATE_BUILD_SCOPE_FILE', path.join(getWorkspaceCheckpointDirectory(id), 'task-scope.json'));
      const hooks = await requestGuards({ client: { session: { abort: vi.fn() } } });
      for (const file of [...resolution.sources, ...(row.probes ?? [])]) {
        // A deterministic tool trace, including two deliberately unnecessary reads. Every body is really read by the app.
        const read = await readWorkspaceFile(agentId, file, path.basename(project));
        const messages = [{ info: { role: 'assistant' }, parts: [{ type: 'tool', tool: 'read',
          state: { status: 'completed', input: { filePath: file }, output: read.content } }] }];
        await hooks['experimental.chat.messages.transform']({}, { messages });
        const estimate = estimateTokens({provider: 'openai', systemText: '', newMessageText: '', retrievedText: read.content});
        expect(estimate.estimated).toBe(true);
        reads.push({file, required: row.required.includes(file), bytes: read.size, estimate: estimate.breakdown.retrieved,
          exposed: messages[0].parts[0].state.output.includes(read.content)});
      }
    }
    const sum = (rows: typeof reads, field: 'bytes' | 'estimate') => rows.reduce((total, row) => total + row[field], 0);
    const unnecessary = reads.filter(read => !read.required), exposed = reads.filter(read => read.exposed);
    expect({ cases: cases.length, required, selected, recall: selected / required, abstentions, falseHolds, reads: reads.length,
      bytes: sum(reads, 'bytes'), estimatedTokens: sum(reads, 'estimate'), unnecessary: unnecessary.map(read => read.file),
      unnecessaryBytes: sum(unnecessary, 'bytes'), unnecessaryTokens: sum(unnecessary, 'estimate'), exposedBytes: sum(exposed, 'bytes'),
      exposedReadTokens: sum(exposed, 'estimate'), unnecessaryExposed: unnecessary.filter(read => read.exposed).map(read => read.file) })
      .toEqual({cases: 10, required: 8, selected: 8, recall: 1, abstentions: 3, falseHolds: 0, reads: 10, bytes: 213,
        estimatedTokens: 55, unnecessary: [older, other], unnecessaryBytes: 40, unnecessaryTokens: 11,
        exposedBytes: 173, exposedReadTokens: 44, unnecessaryExposed: []});
  } finally {
    vi.unstubAllEnvs();
    await fs.rm(project, { recursive: true, force: true });
    await fs.rmdir(parent);
    await fs.rm(state.profile, { recursive: true, force: true });
  }
});
