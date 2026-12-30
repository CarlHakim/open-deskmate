import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TaskConfig, PermissionRequest } from '@accomplish/shared';
import type { StoredTask } from '@main/store/taskHistory';
import type { WebContext } from '@main/services/desk-web/context';

const state = vi.hoisted(() => ({
  root: '',
  active: true,
  task: undefined as StoredTask | undefined,
  run: undefined as TaskConfig | undefined,
  questions: [] as PermissionRequest[],
  start: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  send: vi.fn(),
  selected: vi.fn(),
  subscriptions: vi.fn(() => [] as { id: string; models: { fullId: string; displayName: string }[] }[]),
  model: 'vendor/model',
  saveScope: vi.fn(),
  amend: vi.fn(),
  review: vi.fn(),
  ledger: undefined as any,
  stopChild: vi.fn(),
  sendChild: vi.fn(),
  steer: vi.fn(),
}));

vi.mock('@main/runtime/desktop-agent-engine', () => ({
  createDesktopTaskId: () => 'new',
  ensureDesktopRuntimeServices: vi.fn(),
  maybeStartDesktopMockTask: () => null,
  startDesktopTaskRequest: ({ validatedConfig }: { validatedConfig: TaskConfig }) => state.start(validatedConfig),
  resumeDesktopSessionRequest: (params: any) =>
    state.resume(
      params.applyAgentContext({
        ...params.resumeOptions,
        taskId: params.validatedExistingTaskId,
        prompt: params.validatedPrompt,
        sessionId: params.validatedSessionId,
        agentId: 'john',
      })
    ),
}));
vi.mock('@main/runtime/agent-engine', () => ({
  isAgentEngineTaskQueued: () => false,
  hasActiveAgentEngineTask: () => !!state.run,
  getAgentEngineTaskConfig: () => state.run,
  stopAgentEngineTask: state.stop,
  sendAgentEngineTaskResponse: state.send,
  injectAgentEngineTaskMessage: vi.fn(),
}));
vi.mock('@main/store/taskHistory', () => ({ getTask: () => state.task, updateTaskStatus: vi.fn() }));
vi.mock('@main/store/buildTaskHistory', () => ({ findBuildSessionForTask: () => null }));
vi.mock('@main/services/build-mode/task-review', () => ({ decideBuildReview: state.review }));
vi.mock('@main/services/desk-web/tasks-history', () => ({
  withBuildSession: (task: StoredTask) => task,
  trackWebBuild: vi.fn(),
  checkBuildSession: vi.fn(),
}));
vi.mock('@main/store/usageProjects', () => ({ listUsageProjects: () => [] }));
vi.mock('@main/store/agents', () => ({ getAgent: (id: string) => (id === 'john' ? { id } : undefined) }));
vi.mock('@main/services/agent-context', () => ({
  resolveSelectedModelForTask: () => ({ provider: 'vendor', model: state.model }),
  getAgentContext: (agentId: string) => ({ agentId, agent: { id: agentId } }),
  composeAgentSystemPromptAppend: (value: any) => value.requestSystemPromptAppend,
}));
vi.mock('@main/services/model-providers', () => ({
  listModelProviders: () => [
    { id: 'vendor', models: [{ id: 'model', fullId: 'vendor/model' }] },
    { id: 'chatgpt-plan', baseUrl: 'https://other.invalid', models: [{ fullId: 'chatgpt-plan/gpt-test' }] },
  ],
}));
vi.mock('@main/opencode/subscriptions', () => ({ connectedSubscriptions: state.subscriptions }));
vi.mock('@main/store/taskModelOverrides', () => ({
  setTaskModelOverride: state.selected,
  clearTaskModelOverride: vi.fn(),
}));
vi.mock('@main/services/desk-web/workspaces', () => ({
  visibleTask: (ctx: WebContext, id: string) => {
    if (!state.task || !ctx.visible(state.task) || state.task.id !== id) throw Error('unavailable');
    return state.task;
  },
}));
vi.mock('@main/services/build-mode/token-budget', () => ({
  getBuildTokenBudget: (scope: string) => {
    state.ledger.initialize(scope, 500000);
    return state.ledger.snapshot(scope);
  },
  setBuildTokenBudget: (scope: string, value: unknown) => {
    state.ledger.initialize(scope, 500000);
    return state.ledger.setLimit(scope, value);
  },
}));
vi.mock('@main/services/build-mode/file-service', () => ({
  resolveAgentWorkspaceRoot: () => state.root,
  captureWorkspaceBaseline: async () => ({ baselineId: 'checkpoint' }),
}));
vi.mock('@main/services/build-mode/steering', () => ({
  steeringDirectory: () => 'safe',
  queueBuildCorrection: state.steer,
}));
vi.mock('@main/services/build-mode/task-scope', () => ({
  unavailableBuildInputs: () => [],
  saveBuildScope: state.saveScope,
  recordBuildScopeAmendment: state.amend,
}));
vi.mock('@main/services/subagents/subagent-control', () => ({
  listSubagentRunsForParentTask: () => [{ runId: 'child', childAgentId: 'reader', status: 'running' }],
  stopSubagentRun: state.stopChild,
  sendSubagentPrompt: state.sendChild,
}));
vi.mock('@main/agent-question-api', () => ({ isAgentQuestionRequest: () => false }));
vi.mock('@main/permission-api', () => ({
  listPendingPermissionRequests: () => state.questions,
  isFilePermissionRequest: () => false,
}));
vi.mock('@main/services/webhook-permissions', () => ({
  listWebPermissionRequests: () => [],
  forgetWebPermissionRequest: vi.fn(),
  resolveWebPermissionResponse: () => ({ ok: false }),
}));

import { BuildTokenBudgetLedger } from '@main/services/build-mode/token-budget-ledger';
import { tasks, setWebTaskWindow } from '@main/services/desk-web/tasks';
import { taskRequestAlerts } from '@main/services/desk-web/tasks-control';
import { webModelCatalog } from '@main/services/desk-web/models';
import { scopeAction, desktopPlans } from '@main/services/desk-web/scope-reviews';
import { invalidateDevice } from '@main/services/desk-web/events';
import { webConfig, getWebRun } from '@main/services/desk-web/tasks-policy';
import { checkWebTool, webToolEnabled } from '@main/opencode/web-tools';
import { rememberDesktopRequest, clearDesktopRequests } from '@main/runtime/desktop-pending';
import { webProfiles } from '@shared/types/desk-web';

function device(grants: string[]): WebContext {
  return {
    grants,
    deviceId: 'device',
    active: () => state.active,
    require: (...all) => {
      if (!state.active || !all.every((g) => grants.includes(g))) throw Error('denied');
    },
    projects: () => [{ id: 'project', name: 'project', agentId: 'john' }],
    project(id) {
      if (id !== 'project') throw Error('project');
      return { root: state.root, agentId: 'john' };
    },
    visible: (task) => task.privacyMode !== 'incognito',
    privateTask: vi.fn(),
    upload(id) {
      if (id !== 'file') throw Error('missing');
      return 'local.txt';
    },
  };
}
const build = { agentId: 'john', buildMode: true, projectId: 'project', prompt: 'Check the title' };
const ctx = device([...webProfiles.Build, 'increase', 'approve']);
async function target() {
  const taskId = state.task!.id;
  const { revision } = (await tasks(ctx, 'pending', { taskId })) as { revision: string };
  return { taskId, revision, projectId: 'project' };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-web-'));
  state.ledger = new BuildTokenBudgetLedger(':memory:');
  state.active = true;
  state.model = 'vendor/model';
  state.subscriptions.mockReturnValue([]);
  state.run = undefined;
  state.task = {
    id: 't',
    status: 'completed',
    createdAt: '2026',
    messages: [],
    sessionId: 'session',
    ...build,
    buildBudgetScopeId: 'scope',
  };
  setWebTaskWindow(
    () => ({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn() } }) as any
  );
});
afterEach(() => {
  invalidateDevice('device');
  clearDesktopRequests('t');
  state.ledger.close();
  fs.rmSync(state.root, { recursive: true, force: true });
});

describe('Windows Web task admission', () => {
  const share = {
    ...build,
    sharePlan: true,
    prompt: 'Improve this app',
    approved: { change: 'Adjust title', check: 'Verify heading', files: ['index.html'] },
  };
  const automatic = { mode: 'auto', limit: 100, increment: 25, maximum: 160, notify: true, warnings: false };
  it('initialises the shared PC ledger with bounded increases, cached usage and an enforced maximum', async () => {
    await tasks(ctx, 'start', { ...build, limit: automatic });
    const id = state.start.mock.calls[0][0].buildBudgetScopeId;
    const ledger: BuildTokenBudgetLedger = state.ledger;
    expect(ledger.snapshot(id).policy).toEqual(automatic);
    ledger.reserve(id, 'main', 80);
    ledger.settle(id, 'main', 70, 53);
    expect(ledger.reserve(id, 'child', 60)).toMatchObject({
      limit: 150,
      used: 70,
      cachedInput: 53,
      reserved: 60,
      increases: [{ from: 100, to: 150 }],
    });
    expect(ledger.reserve(id, 'check', 30).limit).toBe(160);
    expect(() => ledger.reserve(id, 'over', 1)).toThrow('Build paused');
    expect(ledger.snapshot(id).remaining).toBe(0);
  });
  it('shows the reviewed automatic ceiling, snapshots the policy and requires an authorised approver', async () => {
    const limit = { ...automatic };
    const { reviewId: id } = (await tasks(ctx, 'start', { ...share, limit })) as { reviewId: string };
    limit.maximum = 9999;
    expect(desktopPlans()[0].allowance).toContain('maximum of 160 tokens');
    const other = { ...device([...webProfiles.Build, 'approve']), deviceId: 'other' };
    await expect(scopeAction(other, 'scope.run', { id, confirm: true })).rejects.toThrow('no longer available');
    expect(state.start).not.toHaveBeenCalled();
    await scopeAction(undefined, 'scope.run', { id, confirm: true });
    expect(state.ledger.snapshot(state.start.mock.calls[0][0].buildBudgetScopeId).policy).toEqual(automatic);
  });
  it.each(['warn', 'unlimited'])(
    'requires both grants for uncapped %s policies on start, review and continuation',
    async (mode) => {
      const limit = { mode, limit: 10 };
      const uncapped = device([...ctx.grants, 'unlimited']);
      for (const restricted of [ctx, device([...webProfiles.Build, 'unlimited'])]) {
        await expect(tasks(restricted, 'start', { ...build, limit })).rejects.toThrow('denied');
        await expect(tasks(restricted, 'start', { ...share, limit })).rejects.toThrow('denied');
      }
      const { reviewId: id } = (await tasks(uncapped, 'start', { ...share, limit })) as { reviewId: string };
      const other = { ...ctx, deviceId: 'other' };
      await expect(scopeAction(other, 'scope.read', { id })).rejects.toThrow('no longer available');
      expect(desktopPlans()[0].allowance).toBe(
        mode === 'warn' ? 'Warn only at 10 tokens · No task spending cap' : 'Unlimited'
      );
      await scopeAction(undefined, 'scope.run', { id, confirm: true });
      const scope = state.start.mock.calls[0][0].buildBudgetScopeId;
      expect(state.ledger.reserve(scope, 'over', 20).policy).toEqual(limit);
      state.task!.buildBudgetScopeId = scope;
      await expect(tasks(ctx, 'continue', { ...(await target()), prompt: 'More work' })).rejects.toThrow('denied');
      expect(state.resume).not.toHaveBeenCalled();
    }
  );
  it.each([
    { ...automatic, maximum: 99 },
    { ...automatic, increment: 0 },
    { ...automatic, increment: 1.5 },
    { ...automatic, maximum: Number.MAX_SAFE_INTEGER + 1 },
    { ...automatic, notify: 'false' },
    { ...automatic, warnings: 1 },
    { mode: 'fixed', limit: 20, maximum: 500000 },
    { mode: 'warn', limit: 0 },
    { mode: 'other', limit: 100 },
  ])('rejects invalid allowance %j before scope review or ledger mutation', async (limit) => {
    await expect(tasks(ctx, 'start', { ...build, prompt: 'Improve this app', limit })).rejects.toThrow();
    await expect(tasks(ctx, 'budget', { ...(await target()), limit })).rejects.toThrow();
    expect(state.ledger.snapshot('scope')).toEqual({ limit: 500000, used: 0, reserved: 0, remaining: 500000 });
    expect(state.start).not.toHaveBeenCalled();
  });
  it('permits a lower manual initial cap without increase rights and denies automatic growth at any amount', async () => {
    const restricted = device(webProfiles.Build);
    await expect(tasks(restricted, 'start', { ...build, limit: automatic })).rejects.toThrow('denied');
    await expect(tasks(restricted, 'start', { ...build, limit: { mode: 'fixed', limit: 500001 } })).rejects.toThrow(
      'denied'
    );
    const limit = { mode: 'fixed', limit: 100, warnings: false };
    await tasks(restricted, 'start', { ...build, limit });
    expect(state.ledger.snapshot(state.start.mock.calls[0][0].buildBudgetScopeId).policy).toEqual(limit);
    await expect(tasks(restricted, 'budget', { ...(await target()), limit })).rejects.toThrow('denied');
  });
  it('uses the automatic ceiling to check a held request and protects against a stale competing resume', async () => {
    const ledger: BuildTokenBudgetLedger = state.ledger;
    ledger.initialize('scope', 100);
    ledger.reserve('scope', 'prior', 80);
    ledger.settle('scope', 'prior', 70, 40);
    ledger.reserve('scope', 'child', 10);
    state.task!.status = 'interrupted';
    state.task!.result = {
      status: 'interrupted',
      error:
        'Build paused. The next request needs up to 60 tokens, with 20 available. Raise the task limit to resume.',
    };
    const resume = { ...(await target()), resume: true };
    await expect(tasks(ctx, 'budget', { ...resume, limit: { ...automatic, maximum: 139 } })).rejects.toThrow(
      'too small'
    );
    await expect(tasks(ctx, 'budget', { ...resume, limit: { mode: 'fixed', limit: 139 } })).rejects.toThrow(
      'too small'
    );
    await expect(tasks(ctx, 'budget', { ...resume, limit: { mode: 'warn', limit: 10 } })).rejects.toThrow('denied');
    expect(ledger.snapshot('scope').policy).toBeUndefined();
    await tasks(ctx, 'budget', { ...resume, limit: { ...automatic, maximum: 140 } });
    expect(state.resume).toHaveBeenCalledOnce();
    expect(ledger.reserve('scope', 'resumed', 60).limit).toBe(140);
    await expect(tasks(ctx, 'budget', { ...resume, limit: 150 })).rejects.toThrow('changed');
    expect(state.resume).toHaveBeenCalledOnce();
  });
  it('only resumes into a warning policy with both grants and leaves reserved tokens counted', async () => {
    state.ledger.initialize('scope', 100);
    state.ledger.reserve('scope', 'child', 90);
    state.task!.status = 'interrupted';
    state.task!.result = {
      status: 'interrupted',
      error:
        'Build paused. The next request needs up to 60 tokens, with 10 available. Raise the task limit to resume.',
    };
    const input = await target();
    await expect(tasks(ctx, 'budget', { ...input, limit: 89 })).rejects.toThrow('reserved');
    const limit = { mode: 'warn', limit: 25, warnings: true };
    await tasks(device([...ctx.grants, 'unlimited']), 'budget', { ...input, limit, resume: true });
    expect(state.resume).toHaveBeenCalledOnce();
    expect(state.ledger.reserve('scope', 'next', 60)).toMatchObject({ reserved: 150, policy: limit });
  });
  it('lets a second device review a scoped Build once without changing the submitting browser’s grants', async () => {
    const source = device(webProfiles.Build);
    const other = { ...device(webProfiles.Trusted), deviceId: 'other' };
    const { reviewId: id } = (await tasks(source, 'start', share)) as { reviewId: string };
    expect(state.start).not.toHaveBeenCalled();
    expect(desktopPlans()).toEqual([
      expect.objectContaining({ id, change: share.approved.change, unrestricted: false }),
    ]);
    await expect(scopeAction(device([]), 'scope.list', {})).rejects.toThrow('denied');
    await expect(scopeAction(source, 'scope.run', { id, confirm: true })).rejects.toThrow('denied');
    const limited = { ...device(webProfiles.Trusted.filter((grant) => grant !== 'inspect')), deviceId: 'limited' };
    await expect(scopeAction(limited, 'scope.run', { id, confirm: true })).rejects.toThrow('no longer available');
    await expect(scopeAction(other, 'scope.run', { id })).rejects.toThrow('confirm');
    await expect(scopeAction(other, 'scope.list', {})).resolves.toEqual([
      expect.objectContaining({ id, own: false }),
    ]);
    await expect(scopeAction(other, 'scope.read', { id })).resolves.toMatchObject({ prompt: share.prompt });
    const first = scopeAction(other, 'scope.run', { id, confirm: true, prompt: 'other' });
    await expect(scopeAction(undefined, 'scope.run', { id, confirm: true })).rejects.toThrow('handled');
    await expect(first).resolves.toEqual({ taskId: 'new' });
    expect(state.start).toHaveBeenCalledTimes(1);
    expect(state.start.mock.calls[0][0].prompt).toBe(share.prompt);
    expect(getWebRun(state.start.mock.calls[0][0])?.tools).toEqual({ root: state.root, edit: true, inspect: true });
    await expect(scopeAction(source, 'scope.result', { id })).resolves.toEqual({ state: 'started', taskId: 'new' });
    await expect(scopeAction(other, 'scope.result', { id })).resolves.toEqual({ state: 'closed' });
  });
  it('binds the effective model to a plan even when the agent inherits the PC default', async () => {
    const { reviewId: id } = (await tasks(ctx, 'start', share)) as { reviewId: string };
    expect(desktopPlans()[0].model).toBe('vendor/model');
    state.model = 'vendor/other';
    await expect(scopeAction(undefined, 'scope.run', { id, confirm: true })).rejects.toThrow('model changed');
    expect(state.start).not.toHaveBeenCalled();
  });
  it('requires the reviewer to have the same permission to approve an unlimited plan', async () => {
    const source = device([...webProfiles.Build, 'increase', 'unlimited']);
    const other = { ...ctx, deviceId: 'other' };
    const { reviewId: id } = (await tasks(source, 'start', { ...share, limit: null })) as { reviewId: string };
    await expect(scopeAction(other, 'scope.list', {})).resolves.toEqual([]);
    await expect(scopeAction(other, 'scope.run', { id, confirm: true })).rejects.toThrow('available');
    expect(state.start).not.toHaveBeenCalled();
    expect(desktopPlans()[0].allowance).toBe('Unlimited');
  });
  it('rechecks the spending policy on an existing task before accepting a shared plan', async () => {
    const { reviewId: id } = (await tasks(ctx, 'continue', { ...share, ...(await target()) })) as {
      reviewId: string;
    };
    state.ledger.setLimit('scope', 800000);
    await expect(scopeAction(undefined, 'scope.run', { id, confirm: true })).rejects.toThrow('task changed');
    expect(state.resume).not.toHaveBeenCalled();
  });
  it('rejects private sharing, stale files, expired plans and revoked or dismissed approvals', async () => {
    const source = device(webProfiles.Build);
    await expect(tasks(source, 'start', { ...share, privacyMode: 'incognito' })).rejects.toThrow('regular Build');
    await expect(tasks(source, 'start', { ...share, limit: null })).rejects.toThrow('denied');
    const request = async () => ({
      id: ((await tasks(source, 'start', share)) as { reviewId: string }).reviewId,
      confirm: true,
    });
    const input = await request();
    await expect(request()).rejects.toThrow('already');
    fs.writeFileSync(path.join(state.root, 'index.html'), 'intervening edit');
    await expect(scopeAction(undefined, 'scope.run', input)).rejects.toThrow('file');
    const revoked = await request();
    invalidateDevice(source.deviceId);
    await expect(scopeAction(undefined, 'scope.run', revoked)).rejects.toThrow('handled');
    const withdrawn = await request();
    await expect(scopeAction(source, 'scope.dismiss', withdrawn)).resolves.toEqual({ dismissed: true });
    await expect(scopeAction(undefined, 'scope.run', withdrawn)).rejects.toThrow('handled');
    const expired = await request();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60000);
    try {
      await expect(scopeAction(undefined, 'scope.run', expired)).rejects.toThrow('expired');
    } finally {
      clock.mockRestore();
    }
    expect(state.start).not.toHaveBeenCalled();
  });
  it('cancels a pending decision if the reviewing device loses its rights during preparation', async () => {
    const source = device(webProfiles.Build);
    const other = { ...device(webProfiles.Trusted), deviceId: 'other' };
    const { reviewId: id } = (await tasks(source, 'start', share)) as { reviewId: string };
    const operation = scopeAction(other, 'scope.run', { id, confirm: true });
    other.require = () => {
      throw Error('revoked');
    };
    await expect(operation).rejects.toThrow('no longer');
    expect(state.start).not.toHaveBeenCalled();
  });
  it.each([
    ['chatgpt-plan', 'gpt-test', false],
    ['google-ai-plan', 'gemini-test', true],
  ] as const)('uses the connected %s catalog for display and task selection', async (provider, id, buildMode) => {
    const model = provider + '/' + id;
    const name = id + ' (subscription)';
    state.subscriptions.mockReturnValue([{ id: provider, models: [{ fullId: model, displayName: name }] }]);
    expect(webModelCatalog()).toEqual([
      { provider: 'vendor', model: 'vendor/model', name: 'model' },
      { provider, model, name },
    ]);
    const request = {
      ...(buildMode ? build : { agentId: 'john', prompt: 'Hello' }),
      model: { provider, model, baseUrl: 'https://other.invalid' },
    };
    await tasks(ctx, 'start', request);
    expect(state.selected).toHaveBeenCalledWith('new', { provider, model, baseUrl: undefined });
    state.subscriptions.mockReturnValue([]);
    expect(webModelCatalog().map((entry) => entry.provider)).toEqual(['vendor']);
    await expect(tasks(ctx, 'start', request)).rejects.toThrow('configured on the PC');
    expect(state.start).toHaveBeenCalledTimes(1);
  });
  it('accepts only scoped uploads and the configured model, ignoring privileged raw fields', async () => {
    const request = {
      agentId: 'john',
      prompt: 'hi',
      privacyMode: 'normal',
      attachmentIds: ['file'],
      model: { provider: 'vendor', model: 'vendor/model', baseUrl: 'https://other.invalid' },
      workingDirectory: 'outside',
      systemPromptAppend: 'extra',
      taskId: 'spoof',
      hiddenFromHistory: true,
    };
    await expect(tasks(device([]), 'start', request)).rejects.toThrow('denied');
    await expect(tasks(ctx, 'start', { ...request, attachmentIds: ['outside'] })).rejects.toThrow('missing');
    await expect(
      tasks(ctx, 'start', { ...request, model: { provider: 'vendor', model: 'other' } })
    ).rejects.toThrow('configured');
    await expect(tasks(ctx, 'start', { ...request, privacyMode: 'incognito' })).rejects.toThrow('regular chat');
    expect(state.start).not.toHaveBeenCalled();
    await tasks(ctx, 'start', request);
    expect(ctx.privateTask).not.toHaveBeenCalled();
    expect(state.selected).toHaveBeenCalledWith('new', {
      provider: 'vendor',
      model: 'vendor/model',
      baseUrl: undefined,
    });
    const cfg = state.start.mock.calls[0][0];
    expect(cfg.attachedFiles).toEqual(['local.txt']);
    expect(cfg.workingDirectory).toBeUndefined();
    expect(cfg.systemPromptAppend).not.toContain('extra');
    expect(getWebRun({ ...cfg })?.tools).toEqual({ root: undefined, edit: false });
    expect(JSON.stringify(cfg)).not.toContain('deviceId');
  });
  it('keeps a fresh Incognito task on the requesting device without uploading anything', async () => {
    await tasks(ctx, 'start', { agentId: 'john', prompt: 'hi', privacyMode: 'incognito' });
    expect(ctx.privateTask).toHaveBeenCalledWith('new');
    expect(state.start.mock.calls[0][0]).toMatchObject({ privacyMode: 'incognito', attachedFiles: undefined });
  });
  it('inspects broad requests before starting and binds approved file scope to a new checkpoint', async () => {
    fs.writeFileSync(path.join(state.root, 'index.html'), '<html><head></head></html>');
    const result = (await tasks(ctx, 'start', { ...build, prompt: 'Improve this app' })) as any;
    expect(result.plan.files).toEqual(['index.html']);
    expect(state.start).not.toHaveBeenCalled();
    await expect(tasks(device(webProfiles.Build), 'start', { ...build, approved: result.plan })).rejects.toThrow(
      'denied'
    );
    await tasks(ctx, 'start', { ...build, approved: result.plan });
    expect(state.saveScope).toHaveBeenCalledWith(
      'checkpoint',
      expect.any(String),
      state.root,
      expect.objectContaining({ editPaths: ['index.html'], criteria: result.plan.check })
    );
    expect(state.start.mock.calls[0][0].buildBaselineId).toBe('checkpoint');
  });
  it('preserves the prior task, session, project and budget across follow-ups while reapplying grants', async () => {
    const input = {
      ...(await target()),
      prompt: 'Check the title',
      buildMode: false,
      workingDirectory: 'outside',
      sessionId: 'spoof',
    };
    await expect(tasks(device(webProfiles.Chat), 'continue', input)).rejects.toThrow('denied');
    await tasks(ctx, 'continue', input);
    const cfg = state.resume.mock.calls[0][0];
    expect(cfg).toMatchObject({
      taskId: 't',
      sessionId: 'session',
      buildMode: true,
      workingDirectory: state.root,
      buildBudgetScopeId: 'scope',
    });
    expect(getWebRun(cfg)?.tools).toEqual({ root: state.root, edit: true, inspect: true });
    state.active = false;
    expect(() => getWebRun(cfg)?.check()).toThrow();
  });
  it('rejects concurrent continuations and actions for a stale turn or another device’s private task', async () => {
    const input = { ...(await target()), prompt: 'Check the title' };
    const run = tasks(ctx, 'continue', input);
    await expect(tasks(ctx, 'continue', input)).rejects.toThrow('progress');
    await run;
    state.task!.messages.push({ id: 'another', timestamp: 'later', type: 'user', content: 'newer' });
    await expect(tasks(ctx, 'stop', input)).rejects.toThrow('changed');
    state.task!.privacyMode = 'incognito';
    await expect(tasks(ctx, 'pending', input)).rejects.toThrow('unavailable');
    expect(state.stop).not.toHaveBeenCalled();
  });
  it('uses the real ledger including reservations and cached history, restoring only a held prompt', async () => {
    const ledger: BuildTokenBudgetLedger = state.ledger;
    ledger.initialize('scope', 100);
    ledger.reserve('scope', 'first', 80);
    ledger.settle('scope', 'first', 70, 50);
    ledger.reserve('scope', 'second', 10);
    state.task!.status = 'interrupted';
    state.task!.result = {
      status: 'interrupted',
      buildNoRequestsDispatched: true,
      error:
        'Build paused. The next request needs up to 60 tokens, with 20 available. Raise the task limit to resume.',
    };
    state.task!.messages.push({ id: 'current', type: 'user', content: 'Current task', timestamp: 'now' });
    const input = { ...(await target()), resume: true, limit: 139 };
    await expect(tasks(ctx, 'pending', input)).resolves.toMatchObject({
      budget: { paused: true, remaining: 20, reserved: 10, cachedInput: 50, used: 70 },
    });
    await expect(tasks(ctx, 'budget', input)).rejects.toThrow('too small');
    await expect(tasks(ctx, 'budget', { ...input, limit: null })).rejects.toThrow('denied');
    await tasks(ctx, 'budget', { ...input, limit: 140 });
    expect(state.resume.mock.calls[0][0].prompt).toBe('Current task');
    expect(ledger.snapshot('scope').remaining).toBe(60);
    await expect(tasks(ctx, 'budget', { ...input, limit: 200 })).rejects.toThrow('changed');
  });
  it('only dispatches once when two devices raise the same preflight allowance before a session exists', async () => {
    state.task!.sessionId = undefined;
    state.task!.status = 'interrupted';
    state.task!.buildBaselineId = 'prior';
    state.task!.result = {
      status: 'interrupted',
      buildNoRequestsDispatched: true,
      error:
        'Build paused. The next request needs up to 600,000 tokens, with 500,000 available. Raise the task limit to resume.',
    };
    const input = { ...(await target()), resume: true, limit: 600000 };
    const outcomes = await Promise.allSettled([
      tasks(ctx, 'budget', input),
      tasks(device(ctx.grants), 'budget', input),
    ]);
    expect(outcomes.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(state.start).toHaveBeenCalledOnce();
    expect(state.start.mock.calls[0][0]).toMatchObject({
      taskId: 't',
      buildBaselineId: 'prior',
      buildBudgetScopeId: 'scope',
      prompt: build.prompt,
    });
    expect(state.resume).not.toHaveBeenCalled();
  });
  it('requires explicit spending grants on new requests and continuations of uncapped budgets', async () => {
    await expect(tasks(device(webProfiles.Build), 'start', { ...build, limit: 750000 })).rejects.toThrow('denied');
    await expect(tasks(ctx, 'start', { ...build, limit: null })).rejects.toThrow('denied');
    state.ledger.initialize('scope', 500000);
    state.ledger.setLimit('scope', { mode: 'unlimited', limit: 500000 });
    await expect(tasks(ctx, 'continue', { ...(await target()), prompt: 'Check the title' })).rejects.toThrow(
      'denied'
    );
    expect(state.start).not.toHaveBeenCalled();
    expect(state.resume).not.toHaveBeenCalled();
  });
  it('prevents a restricted device steering or approving a more powerful live worker', async () => {
    state.run = { ...build, workingDirectory: state.root };
    const input = await target();
    await expect(tasks(ctx, 'correct', { ...input, prompt: 'Edit it' })).rejects.toThrow('trusted');
    rememberDesktopRequest('t', { taskId: 't', type: 'tool', id: 'r' });
    await expect(tasks(ctx, 'approval', { ...input, requestId: 'r', decision: 'allow' })).rejects.toThrow(
      'trusted'
    );
    expect(state.send).not.toHaveBeenCalled();
    await tasks(ctx, 'stop', input);
    expect(state.stop).toHaveBeenCalledOnce();
  });
  it('lets the operator steer the existing task without silently expanding an approved scope', async () => {
    const limited = device(webProfiles.Build);
    state.run = webConfig(limited, { ...build, workingDirectory: state.root }, 'project');
    const input = { ...(await target()), prompt: 'Allow edit: another.txt' };
    await expect(tasks(limited, 'correct', input)).rejects.toThrow('denied');
    await expect(tasks(ctx, 'correct', { ...input, prompt: 'Allow edit: .env' })).rejects.toThrow();
    expect(state.steer).not.toHaveBeenCalled();
    await tasks(limited, 'correct', { ...input, prompt: 'Keep the original colours' });
    expect(state.steer).toHaveBeenCalledExactlyOnceWith('safe', 'Keep the original colours');
  });
  it('binds child controls to the parent and requires the complete grant set for unconfined prompts', async () => {
    const scoped = device([...webProfiles.Build, 'subagents']);
    const input = { ...(await target()), runId: 'child', action: 'send', prompt: 'Finish the check' };
    await expect(tasks(ctx, 'subagent', { ...input, action: 'stop' })).rejects.toThrow('denied');
    await expect(tasks(scoped, 'subagent', { ...input, runId: 'another' })).rejects.toThrow('unavailable');
    await expect(tasks(device(webProfiles.Trusted.filter((g) => g !== 'send')), 'subagent', input)).rejects.toThrow(
      'full desktop'
    );
    expect(state.sendChild).not.toHaveBeenCalled();
    await tasks(device(webProfiles.Trusted), 'subagent', input);
    expect(state.sendChild).toHaveBeenCalledExactlyOnceWith({ runId: 'child', prompt: 'Finish the check' });
    await tasks(scoped, 'subagent', { ...input, action: 'stop' });
    expect(state.stopChild).toHaveBeenCalledWith('child');
  });
  it('only accepts the current output review from a device still allowed to approve it', async () => {
    state.task!.status = 'interrupted';
    state.task!.result = {
      status: 'interrupted',
      buildReview: { id: 'output', checkpoint: 'original', status: 'pending', criterion: 'Title is visible' },
    };
    const request = { ...(await target()), reviewId: 'output', accept: true };
    await expect(tasks(device(webProfiles.Build), 'review', request)).rejects.toThrow('denied');
    await expect(tasks(ctx, 'review', { ...request, reviewId: 'stale' })).rejects.toThrow('pending');
    expect(state.review).not.toHaveBeenCalled();
    state.review.mockImplementationOnce(async (_a, _t, _id, _accept, _feedback, reauthorize) => {
      state.active = false;
      reauthorize();
    });
    await expect(tasks(ctx, 'review', request)).rejects.toThrow('denied');
    state.active = true;
    state.review.mockResolvedValueOnce(state.task);
    await tasks(ctx, 'review', { ...request, accept: false, feedback: 'Align the heading' });
    expect(state.review).toHaveBeenLastCalledWith(
      'john',
      't',
      'output',
      false,
      'Align the heading',
      expect.any(Function)
    );
  });
  it('reports only opaque request tags and kinds for live, ordinary tasks', async () => {
    state.run = webConfig(ctx, { ...build, workingDirectory: state.root }, 'project');
    const waiting: StoredTask = { ...state.task!, status: 'waiting_permission' };
    rememberDesktopRequest('t', {
      taskId: 't',
      type: 'question',
      id: 'secret-id',
      question: 'secret question',
      options: [{ label: 'secret answer' }],
    });
    rememberDesktopRequest('t', {
      taskId: 't',
      type: 'tool',
      id: 'secret-approval',
      toolName: 'secret tool',
      toolInput: { path: 'secret file' },
    });
    const alerts = taskRequestAlerts(waiting);
    expect(alerts).toEqual([
      { kind: 'question', key: expect.stringMatching(/^[a-f0-9]{32}$/) },
      { kind: 'approval', key: expect.stringMatching(/^[a-f0-9]{32}$/) },
    ]);
    expect(alerts[0].key).not.toBe(alerts[1].key);
    const detail = (await tasks(ctx, 'pending', { taskId: 't' })) as { requests: { alertKey: string }[] };
    expect(detail.requests.map((request) => request.alertKey)).toEqual(alerts.map((alert) => alert.key));
    expect(taskRequestAlerts({ ...waiting, privacyMode: 'incognito' })).toEqual([]);
    expect(taskRequestAlerts({ ...waiting, hiddenFromHistory: true })).toEqual([]);
    expect(taskRequestAlerts({ ...waiting, parentTaskId: 'parent' })).toEqual([]);
    expect(taskRequestAlerts({ ...waiting, status: 'completed' })).toEqual([]);
    state.run = undefined;
    expect(taskRequestAlerts(waiting)).toEqual([]);
  });
  it('one desktop question allows one response, with exact labels and no blanket approval', async () => {
    state.run = webConfig(ctx, { ...build, workingDirectory: state.root }, 'project');
    rememberDesktopRequest('t', { taskId: 't', type: 'question', id: 'r', options: [{ label: 'Keep' }] });
    const input = { ...(await target()), requestId: 'r', decision: 'allow', selectedOptions: ['Keep'] };
    await expect(tasks(ctx, 'approval', { ...input, decision: 'allow_all' })).rejects.toThrow('single');
    await expect(tasks(ctx, 'approval', { ...input, selectedOptions: ['Other'] })).rejects.toThrow('options');
    const answering = tasks(ctx, 'approval', input);
    await expect(tasks(device(ctx.grants), 'approval', input)).rejects.toThrow('progress');
    await answering;
    await expect(tasks(ctx, 'approval', input)).rejects.toThrow('expired');
    expect(state.send).toHaveBeenCalledExactlyOnceWith('t', 'Keep');
  });
});

describe('OpenCode Web tool boundary', () => {
  it('requires all powerful grants even if trusted was supplied', () => {
    for (const grant of [
      'trusted',
      'send',
      'push',
      'execute',
      'terminal',
      'subagents',
      'approve',
      'edit',
      'files',
    ]) {
      const current = device(webProfiles.Trusted.filter((g) => g !== grant));
      expect(getWebRun(webConfig(current, { prompt: 'x' }))?.tools).toBeDefined();
    }
    expect(getWebRun(webConfig(device(webProfiles.Trusted), { prompt: 'x' }))?.tools).toBeUndefined();
  });
  it('checks call arguments, including links, at execution time in addition to filtering tools', () => {
    const root = state.root;
    const policy = { root, edit: true };
    const file = path.join(root, 'file.txt');
    fs.writeFileSync(file, 'data');
    expect(() => checkWebTool(policy, 'read', { path: file }, root)).not.toThrow();
    expect(() => checkWebTool(policy, 'write', { filePath: 'new.txt' }, root)).not.toThrow();
    for (const name of [
      'shell',
      'bash',
      'subagent',
      'node-tools_execute',
      'git',
      'glob',
      'grep',
      'apply_patch',
      'unknown',
    ]) {
      expect(webToolEnabled(policy, name)).toBe(false);
      expect(() => checkWebTool(policy, name, { path: file }, root)).toThrow();
    }
    expect(webToolEnabled({ edit: false }, 'ask-user-question_ask')).toBe(true);
    expect(webToolEnabled({ root, edit: false }, 'edit')).toBe(false);
    for (const target of ['.', '../other', '.env', '.git/config', 'file.txt:secret', 'COM1', 'CON.txt'])
      expect(() => checkWebTool(policy, 'write', { path: target }, root)).toThrow();
    fs.linkSync(file, path.join(root, 'alias.txt'));
    expect(() => checkWebTool(policy, 'read', { path: file }, root)).toThrow();
  });
});
