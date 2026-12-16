import path from 'node:path';
import type { TaskConfig, TaskResult } from '@accomplish/shared';
import { getWorkspaceVersions, harnessModelKey } from './workspace-versions';
import { resolveSelectedModelForTask } from '../agent-context';
import { getOllamaConfig } from '../../store/appSettings';
import { localSolver, solverDigest } from './ollama';
import { getBuildTokenBudget } from '../build-mode/token-budget';
import { recordedBuilds } from './recorded-builds';
import { capabilityProfile, deliverableFamily } from './playbook-route';

/** Called on admission and dispatch. The persisted pin survives queues, retries and app restarts. */
function taskScope(taskId: string, config: TaskConfig) {
  if (!config.buildMode || config.privacyMode === 'incognito' || !config.workingDirectory || !path.isAbsolute(config.workingDirectory)) return;
  const selected = resolveSelectedModelForTask(taskId, config.agentId);
  if (!selected) return;
  return { selected, scope: {
    workspace: config.workingDirectory,
    agentId: config.agentId || 'main',
    model: harnessModelKey(selected),
  } };
}

export async function resolveBuildHarnessForTask(taskId: string, config: TaskConfig, pinOnly = false) {
  try { return await readBuildHarness(taskId, config, pinOnly); }
  catch {
    // The factory harness remains available if an optional experiment database
    // is corrupt or locked. Never reconstruct an approval from the task prompt.
    console.warn('[Harness lab] The workspace version could not be verified. Using the installed harness.');
    return undefined;
  }
}

async function readBuildHarness(taskId: string, config: TaskConfig, pinOnly: boolean) {
  const context = taskScope(taskId, config);
  if (!context) return;
  const store = getWorkspaceVersions();
  const family = (config.buildDeliverables ?? []).map(output => output.operation + '/' + (output.format ?? 'file')).sort().join(',');
  const routed = store.hasPlaybookRoutes(context.scope);
  const routeProfile = routed ? capabilityProfile(context.scope.agentId,context.selected.provider,config) : undefined;
  const bundle = store.forTask(taskId, context.scope, config.parentTaskId,routed ? deliverableFamily(config.buildDeliverables) : family,routeProfile);
  if (pinOnly) return;
  let recording;
  try { const store = recordedBuilds(); if (store?.interested(config)) recording = store; } catch { /* Optional local metrics. */ }
  if (!Object.keys(bundle).length && !recording) return;
  const solver = localSolver(context.selected, context.selected.provider === 'ollama' ? getOllamaConfig()?.baseUrl : undefined);
  const actual = solver && await solverDigest(solver, AbortSignal.timeout(3000)).catch(() => undefined);
  try { recording?.begin(taskId, config, context.scope.model, actual || undefined); } catch { /* Recording cannot interrupt a Build. */ }
  if (!Object.keys(bundle).length) return;
  if (actual && actual === store.pinnedRevision(taskId)) return bundle;
  store.invalidatePin(taskId, context.scope, Boolean(actual));
}

export async function observeAppVisit(taskId: string, config: TaskConfig, input: unknown) {
  if (!config.buildMode || config.privacyMode === 'incognito') return;
  try {
    const store = recordedBuilds();
    if (!store?.interested(config)) return;
    const { enabledBrowserApp } = await import('../app-connector-awareness');
    if (enabledBrowserApp(config.agentId || 'main',input)) store.connectorAttempt(taskId,'browser');
  } catch { /* Optional local metrics never affect tool execution. */ }
}

export function watchBuildCanary(taskId: string, config: TaskConfig) {
  const context = taskScope(taskId, config);
  if (!context) return;
  try {
    const store = getWorkspaceVersions();
    if (!store.samplingTask(taskId)) return;
    const budget = config.buildBudgetScopeId || taskId;
    const initial = getBuildTokenBudget(budget);
    const sample = store.startMeasurement(taskId, initial.reserved ? null : initial.used);
    if (!sample) return;
    return (result: TaskResult) => {
      if (!result.buildDeliverableChecks?.length || result.buildNoRequestsDispatched || result.buildReview?.status === 'pending') return;
      try {
        const final = getBuildTokenBudget(budget);
        const tokens = sample.before !== undefined && !final.reserved && final.used >= sample.before ? final.used - sample.before : undefined;
        store.recordOutcome(taskId, context.scope, {
          passed: result.status === 'success' && result.buildDeliverableChecks.every(check => check.passed),
          elapsedMs: Date.now() - sample.began, tokens,
        });
      } catch { console.warn('[Harness rollout] Build finished with an unscored outcome.'); }
    };
  } catch { console.warn('[Harness rollout] The optional Build measurement is unavailable.'); }
}
