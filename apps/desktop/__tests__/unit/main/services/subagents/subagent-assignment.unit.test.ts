import { beforeEach, expect, it, vi } from 'vitest';
import path from 'node:path';
import type { AgentProfile, SubagentRunRecord, Task } from '@accomplish/shared';
import { spawnSubagent } from '@main/services/subagents/subagent-spawn';
import { resolveSelectedModelForTask } from '@main/services/agent-context';
import { setTaskModelOverride } from '@main/store/taskModelOverrides';
import { assignedAttachments, rankSpecialists, measureSpecialistRouting } from '@main/services/subagents/subagent-assignment';

const state = vi.hoisted(() => ({ agents: [] as AgentProfile[], tasks: [] as Task[], runs: [] as SubagentRunRecord[],
  start: vi.fn(), budget: 1000, mode: "fixed" }));
vi.mock('@main/store/agents', () => ({ getAgent: (id: string) => state.agents.find(agent => agent.id === id), listAgents: () => state.agents }));
vi.mock('@main/store/taskHistory', () => ({ getTask: (id: string, agentId?: string) => state.tasks.find(task => task.id === id && (!agentId || agentId === task.agentId)) }));
vi.mock('@main/store/appSettings', () => ({ getOllamaConfig: () => undefined }));
vi.mock('@main/store/subagentRegistry', () => ({
  listSubagentRuns: (id?: string) => state.runs.filter(run => !id || run.parentTaskId === id),
  getSubagentRun: (id: string) => state.runs.find(run => run.runId === id),
  registerSubagentRun: (run: SubagentRunRecord) => state.runs.push(run),
  patchSubagentRun: (id: string, patch: Partial<SubagentRunRecord>) => Object.assign(state.runs.find(run => run.runId === id)!, patch),
  countActiveSubagentRuns: (id: string) => state.runs.filter(run => run.parentTaskId === id && !run.pendingAssignment && ['accepted','running'].includes(run.status)).length,
}));
vi.mock('@main/store/gatewaySessions', () => ({ getGatewaySessionByTaskId: () => undefined, upsertGatewaySession: vi.fn() }));
vi.mock('@main/store/taskModelOverrides', () => ({ setTaskModelOverride: vi.fn() }));
vi.mock('@main/store/tokenUsage', () => ({ getTaskCost: () => ({ costUsd: 0 }) }));
vi.mock('@main/services/agent-context', () => ({ resolveSelectedModelForAgent: () => undefined, resolveSelectedModelForTask: vi.fn() }));
vi.mock('@main/services/toolsets', async (importOriginal) => ({
  filterToolsetIdsForOllamaToolMode: (await importOriginal<typeof import('@main/services/toolsets')>()).filterToolsetIdsForOllamaToolMode,
  resolveRuntimeToolsetIds: ({agentToolsetIds}: AgentProfile & {agentToolsetIds: string[]}) => agentToolsetIds,
  mergeToolsetIds: (...sets: string[][]) => [...new Set(sets.flat())],
  resolveToolDiscoveryRuntimeMetadata: ({requestedToolsetIds}: {requestedToolsetIds: string[]}) => ({
    enabledToolsetIds: requestedToolsetIds, availableToolsetIds: requestedToolsetIds, mode: 'full',
  }),
}));
vi.mock('@main/services/build-mode/token-budget', () => ({ getBuildTokenBudget: () => ({ remaining: state.budget, policy: { mode: state.mode, maximum: 2000 }, used: 1000, reserved: 0 }) }));
vi.mock('@main/services/build-mode/file-service', () => ({ resolveAgentWorkspaceRoot: () => process.cwd() }));
vi.mock('@main/services/subagents/subagent-build-handoff', () => ({ captureSubagentBuildHandoffBaseline: () => undefined }));
vi.mock('@main/services/subagents/subagent-supervisor', () => ({ appendSubagentProgressEvent: vi.fn() }));
vi.mock('@main/runtime/agent-engine', () => ({ startAgentEngineTask: state.start }));

const parent = { parentTaskId: 'parent', parentAgentId: 'manager' };
const workspace = path.resolve('routing-test-workspace');
const agent = (id: string, roleName: string, toolsetIds: AgentProfile['toolsetIds']): AgentProfile => ({
  id, name: id, roleName, toolsetIds, createdAt: '', updatedAt: '', subagentsEnabled: true,
});
beforeEach(() => {
  state.runs = [];
  state.budget = 1000;
  state.mode = 'fixed';
  state.agents = [agent('manager', 'Coordinator', ['chat_safe']), agent('writer', 'Writer', ['coding']), agent('stats', 'Statistician', ['coding']), agent('forbidden', 'Statistician', ['research'])];
  state.agents[0].subagentAllowedAgentIds = ['manager','writer','stats'];
  state.tasks = [{ id: 'parent', status: 'running', agentId: 'manager', messages: [], prompt: '', createdAt: '',
    workingDirectory: workspace, attachedFiles: ['sales.csv','diary.txt'].map(file => path.join(workspace, file)) }];
  state.start.mockReset().mockResolvedValue({ task: { status: 'running' }, completion: new Promise(() => {}) });
});
it.each([true, false])('uses the parent task model even over a different requested model (Build %s)', async buildMode => {
  const flash = { provider: 'deepseek', model: 'deepseek/deepseek-flash', baseUrl: 'https://example.com' };
  const pro = { ...flash, model: 'deepseek/deepseek-v4-pro' };
  state.tasks[0].buildMode = buildMode;
  Object.assign(state.agents[0], { selectedModel: pro, subagentDefaultModel: pro, subagentUseParentModel: true });
  vi.mocked(resolveSelectedModelForTask).mockReturnValueOnce(flash);
  const result = await spawnSubagent({ task: 'Review the sources', targetAgentId: 'writer', model: pro }, parent);
  expect(result.status).toBe('accepted');
  expect(resolveSelectedModelForTask).toHaveBeenCalledWith('parent', 'manager');
  expect(state.runs[0].model).toEqual(flash);
  expect(setTaskModelOverride).toHaveBeenCalledWith(state.runs[0].childTaskId, flash);
});

it('retains existing fixed child settings unless the parent option is selected', async () => {
  const pro = { provider: 'deepseek', model: 'deepseek/deepseek-v4-pro' };
  state.agents[0].subagentDefaultModel = pro;
  await spawnSubagent({ task: 'Review the sources', targetAgentId: 'writer' }, parent);
  expect(state.runs[0].model).toEqual(pro);
});

it('does not silently switch to a child model if the parent model is missing', async () => {
  state.agents[0].subagentUseParentModel = true;
  vi.mocked(resolveSelectedModelForTask).mockReturnValueOnce(null);
  expect(await spawnSubagent({ task: 'Review the sources', targetAgentId: 'writer' }, parent)).toMatchObject({ status: 'direct' });
  expect(state.start).not.toHaveBeenCalled();
});

it('keeps simple tasks and unready serial work in the parent and spends no tokens when the allowance is exhausted', async () => {
  for (const shape of ['simple', 'dependent'] as const) {
    expect(await spawnSubagent({ task: 'Summarize', assignment: { shape } }, parent)).toMatchObject({ status: 'direct' });
  }
  state.tasks[0].buildMode = true;
  state.budget = 0;
  expect(await spawnSubagent({ task: 'Analyze', assignment: { shape: 'independent' } }, parent)).toMatchObject({ status: 'direct', routingReason: expect.stringContaining('allowance') });
  expect(state.start).not.toHaveBeenCalled();
  expect(state.runs).toHaveLength(0);
});
it('uses Desktop Full for coding and picks a qualified alternative without granting extra tools', async () => {
  state.tasks[0].buildMode = true;
  state.agents[2].toolsetIds = ['desktop_full', 'custom'];
  const result = await spawnSubagent({ task: 'Review code and docs', assignment: {
    shape: 'independent', specialistRole: 'Writer', requiredToolsets: ['coding', 'research'],
  } }, parent);
  expect(result).toMatchObject({ status: 'accepted', targetAgentId: 'stats' });
  expect(state.agents[2].toolsetIds).toEqual(['desktop_full', 'custom']);
  // Desktop Full now includes the guarded messaging capabilities, but not runtime or custom MCP access.
  expect(rankSpecialists({ shape: 'independent', requiredToolsets: ['messaging_safe'] }, 'Review',
    [{ id: 'stats', name: 'Stats', tools: ['desktop_full'] }], 'manager').id).toBe('stats');
  expect(rankSpecialists({ shape: 'independent', requiredToolsets: ['messaging_safe'] }, 'Review',
    [{ id: 'stats', name: 'Stats', tools: ['coding'] }], 'manager').id).toBeUndefined();
  for (const required of ['build_runtime', 'custom'] as const) {
    expect(rankSpecialists({ shape: 'independent', requiredToolsets: [required] }, 'Review',
      [{ id: 'stats', name: 'Stats', tools: ['desktop_full'] }], 'manager').id).toBeUndefined();
  }
});

it('does not pass Desktop Full coding access to a local helper with tools off', async () => {
  state.agents[0].toolsetIds = ['desktop_full'];
  state.agents[2].toolsetIds = ['desktop_full'];
  const result = await spawnSubagent({ task: 'Review code', targetAgentId: 'stats',
    model: { provider: 'ollama', model: 'local' },
    assignment: { shape: 'independent', requiredToolsets: ['coding'] } }, parent);
  expect(result).toMatchObject({ status: 'forbidden', toolsetMismatch: true });
  expect(state.start).not.toHaveBeenCalled();
});

it('keeps explicit selections and explains a real mismatch without starting a child', async () => {
  const result = await spawnSubagent({ task: 'Review code', targetAgentId: 'manager',
    assignment: { shape: 'independent', requiredToolsets: ['coding'] } }, parent);
  expect(result).toMatchObject({ status: 'forbidden', toolsetMismatch: true,
    error: expect.stringContaining('coding. Do not repeat') });
  expect(state.start).not.toHaveBeenCalled();
});

it('suggests direct work only when authorized and independent of child isolation or prerequisites', async () => {
  state.agents[0].subagentAllowedAgentIds = ['absent'];
  state.agents[0].toolsetIds = ['desktop_full'];
  const request = { task: 'Review code', assignment: { shape: 'independent' as const, requiredToolsets: ['coding' as const] } };
  expect(await spawnSubagent(request, parent)).toMatchObject({ status: 'direct', toolsetMismatch: true });
  expect((await spawnSubagent({ ...request, isolation: 'worktree' }, parent)).status).toBe('forbidden');
  expect((await spawnSubagent({ ...request, dependsOnRunIds: ['pending'] }, parent)).status).toBe('forbidden');
  expect(state.start).not.toHaveBeenCalled();
});

it('routes to the allowed specialist and sends the selected attachment and relevant sibling evidence only', async () => {
  state.runs = ['relevant', 'irrelevant'].map(id => ({
    runId: id, parentTaskId: 'parent', resultBundle: { summary: id + '-memo' }, status: 'done',
    progressEvents: [{ timestamp: '', type: 'blocked', title: 'HTTP 403 on https://' + id + '.example' }],
  } as unknown as SubagentRunRecord));
  const result = await spawnSubagent({ task: 'Analyze distribution', assignment: { shape: 'independent', requiredToolsets: ['coding'],
    specialistRole: 'Statistician', attachments: ['sales.csv'], contextRunIds: ['relevant'] } }, parent);
  expect(result).toMatchObject({ status: 'accepted', targetAgentId: 'stats', routingReason: expect.stringContaining('coding') });
  const config = state.start.mock.calls[0][0];
  expect(config.attachedFiles).toEqual([path.join(workspace, 'sales.csv')]);
  expect(config.systemPromptAppend).toContain('relevant: relevant-memo');
  expect(config.systemPromptAppend).toContain('from relevant');
  expect(config.systemPromptAppend).not.toContain('irrelevant');
  expect(state.runs.at(-1)?.assignment?.attachments).toEqual(['sales.csv']);
});
it('rejects forbidden targets, unconfigured tools, unrelated sibling context and unapproved attachments', async () => {
  const request = { task: 'Analyze', assignment: { shape: 'independent' as const } };
  expect((await spawnSubagent({ ...request, targetAgentId: 'forbidden' }, parent)).status).toBe('forbidden');
  expect((await spawnSubagent({ ...request, assignment: { ...request.assignment, requiredToolsets: ['research'] } }, parent)).status).toBe('forbidden');
  expect((await spawnSubagent({ ...request, assignment: { ...request.assignment, contextRunIds: ['other'] } }, parent)).status).toBe('forbidden');
  expect((await spawnSubagent({ ...request, assignment: { ...request.assignment, attachments: ['other.csv'] } }, parent)).status).toBe('forbidden');
  expect(() => assignedAttachments({shape:'independent', attachments:['../other.csv']}, [], workspace)).toThrow('exact authorized');
  expect(state.start).not.toHaveBeenCalled();
});
it('reports equal fits, breaks ties reproducibly, and respects concurrent parent and ancestor limits', async () => {
  const targets = ['z','parent','a'].map(id => ({ id, name: id, tools: [] }));
  const ranked = rankSpecialists({ shape: 'independent' }, 'Report', targets, 'parent');
  expect(measureSpecialistRouting()).toMatchObject({cases:5,correct:5,fallbackCorrect:1,forbidden:0,fallbackForbidden:4});
  expect(ranked).toMatchObject({ id: 'parent', reason: expect.stringContaining('Equal fit: parent, a, z') });
  expect(rankSpecialists({ shape: 'independent' }, 'Report', targets.reverse(), 'absent').id).toBe('a');
  state.agents[0].subagentMaxChildren = 1;
  const request = { task: 'Calculate', assignment: { shape: 'independent' as const } };
  const attempts = await Promise.all([spawnSubagent(request, parent), spawnSubagent(request, parent)]);
  expect(attempts.map(result => result.status).sort()).toEqual(['accepted','forbidden']);
  const child = state.runs.at(-1)!;
  state.agents.find(profile => profile.id === child.childAgentId)!.subagentMaxDepth = 5;
  // Keep the original root's ceiling at one, even across a profile boundary.
  state.agents[0].subagentMaxDepth = 1;
  state.tasks.push({ ...state.tasks[0], id: child.childTaskId, agentId: 'writer', parentTaskId: 'parent' });
  state.agents[1].subagentMaxDepth = 5;
  expect((await spawnSubagent(request, { parentTaskId: child.childTaskId, parentAgentId: 'writer' })).status).toBe('forbidden');
  expect(state.start).toHaveBeenCalledOnce();
});

it.each(['auto','unlimited','warn'])('lets eligible helpers use the parent %s policy at zero remaining', async mode => {
  state.tasks[0].buildMode = true;
  state.mode = mode;
  state.budget = 0;
  const result = await spawnSubagent({ task: 'Review code', assignment: { shape: 'independent', requiredToolsets: ['coding'] } }, parent);
  expect(result.status).toBe('accepted');
  expect(state.start).toHaveBeenCalledOnce();
});
