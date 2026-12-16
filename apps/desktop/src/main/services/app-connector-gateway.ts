import { dialog } from 'electron';
import { getAgent, getDefaultAgentId } from '../store/agents';
import { listAppConnectorExtensionConfigs, getAppConnectorRuntimeKey } from '../store/appConnectorExtensions';
import { executeAppConnectorAction, listAppConnectorRuntimeStatuses } from './app-connector-runtimes';
import { connectorAccess, connectorDecision, resolveAgentConnector } from './app-connector-policy';
import {
  listAppConnectorActions,
  getAppConnectorAction,
  validateAppConnectorArgs,
} from './app-connector-catalog';
import { recordAction, credentialVersion, withConnectionHealth } from './app-connector-activity';
import type { AppConnectorActivity, AppConnectorExtensionConfig as Config } from '@accomplish/shared';
import { recordedBuilds } from './harness-lab/recorded-builds';

type Scope = {
  agentId: string;
  taskId: string;
  build: boolean;
  incognito?: boolean;
  allowUserQuestions?: boolean;
};
type Input = Record<string, unknown>;
type Route = 'list' | 'discover' | 'execute';
function field(value: unknown, length: number, optional = false) {
  if (optional && value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > length || !value.trim())
    throw Error('Provide valid connector, account and action identifiers. Check app_connector_list.');
  return value.trim();
}

function assertActive(scope: Scope, signal: AbortSignal) {
  if (signal.aborted || !scope.taskId || !scope.agentId || getAgent(scope.agentId)?.id !== scope.agentId) {
    throw Error('This agent task is no longer authorized.');
  }
}

// A native dialog keeps the decision outside the model's tool arguments.
// Include the operation, account and data, never the stored authentication headers.
async function confirmChange(scope: Scope, config: Config, action: string, args: Input, signal: AbortSignal) {
  if (!scope.allowUserQuestions)
    throw Error('A user decision is required. Ask the user to run this action in the main interactive task.');
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 90_000);
  const preview = JSON.stringify(
    args,
    (k, v) => (/authorization|secret|password|token|webhookurl|api[-_]?key/i.test(k) ? '[hidden]' : v),
    2,
  ).replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
  try {
    const result = await dialog.showMessageBox({
      type: 'question',
      title: 'OpenDeskMate · App connector',
      message: 'Allow ' + scope.agentId + ' to run ' + action + ' on ' + config.id + '?',
      detail: [
        'Instance  ' + config.instanceId,
        config.accountId && 'Account  ' + config.accountId,
        config.name && 'Name  ' + config.name,
        '',
        'Requested data',
        preview.slice(0, 1200),
        preview.length > 1200 && '… Preview shortened. Only continue if you trust the full request.',
      ]
        .filter(Boolean)
        .join('\n'),
      buttons: ['Cancel', 'Allow once'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
      signal: cancel.signal,
    });
    if (cancel.signal.aborted || result.response !== 1)
      throw Error('Action declined or timed out. Do not retry or use another tool to bypass the decision.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function observe(
  scope: Scope,
  outcome: AppConnectorActivity['outcome'],
  started: number,
  bytes: number,
  retried: boolean,
) {
  if (!scope.build || scope.incognito) return;
  try {
    recordedBuilds()?.connectorAttempt(scope.taskId, outcome, Date.now() - started, bytes, retried);
  } catch {
    /* Optional experiments must not affect connector results. */
  }
}

export async function agentConnector(route: Route, input: Input, scope: Scope, signal: AbortSignal) {
  assertActive(scope, signal);
  const agent = scope.agentId;
  const defaultAgent = getDefaultAgentId();
  const configs = listAppConnectorExtensionConfigs();
  if (route === 'list') {
    const permitted = configs.filter(
      (c) => c.autoBindTools && connectorAccess(c, agent, defaultAgent) !== 'disabled',
    );
    const byKey = new Map(
      (await listAppConnectorRuntimeStatuses(permitted)).map((s) => [s.runtimeKey, withConnectionHealth(s)]),
    );
    assertActive(scope, signal);
    const currentDefault = getDefaultAgentId();
    const current = new Map(
      listAppConnectorExtensionConfigs().map((c) => [getAppConnectorRuntimeKey(c.id, c.instanceId), c]),
    );
    const connectors = permitted.flatMap((config) => {
      const key = getAppConnectorRuntimeKey(config.id, config.instanceId);
      const access = connectorAccess(config, agent, currentDefault);
      if (access === 'disabled' || current.get(key)?.updatedAt !== config.updatedAt) return [];
      const status = byKey.get(key);
      return [
        {
          connectorId: config.id,
          instanceId: config.instanceId,
          instanceName: config.name,
          accountId: config.accountId,
          health: status?.health,
          configured: !!status?.configured,
          running: !!status?.running,
          mode: status?.mode,
          access,
        },
      ];
    });
    return { connectors };
  }

  const selector = {
    connector: field(input.connector, 64)!.toLowerCase(),
    connectorInstanceId: field(input.connectorInstanceId, 64, true),
    accountId: field(input.accountId, 128, true),
  };
  const config = resolveAgentConnector(configs, agent, defaultAgent, selector);
  const access = connectorAccess(config, agent, defaultAgent);
  const key = getAppConnectorRuntimeKey(config.id, config.instanceId);
  const version = credentialVersion(key);
  const action = field(input.action, 96, route === 'discover')?.toLowerCase();
  if (route === 'discover') {
    const actions = listAppConnectorActions(config.id).flatMap((spec) => {
      const decision = connectorDecision(config, agent, access, spec);
      return decision === 'deny' ||
        (decision === 'confirm' && !scope.allowUserQuestions) ||
        (action && action !== spec.action)
        ? []
        : [{ ...spec, requiresApproval: decision === 'confirm' }];
    });
    if (!actions.length)
      throw Error('No matching permitted action. Check the connection and agent access in Settings.');
    return { connector: config.id, connectorInstanceId: config.instanceId, access, actions };
  }

  const spec = action && getAppConnectorAction(config.id, action);
  if (!spec) throw Error('Unknown action. Use app_connector_discover to check the permitted actions.');
  const start = Date.now();
  let outcome: AppConnectorActivity['outcome'] = 'denied';
  let dispatched = false;
  let retried = false;
  let bytes = 0;
  try {
    const decision = connectorDecision(config, agent, access, spec);
    if (decision === 'deny')
      throw Error('This action is outside the agent’s permission. Do not bypass this decision.');
    outcome = 'failed';
    const args = validateAppConnectorArgs(config.id, spec.action, input.args ?? {});
    if (
      decision === 'confirm' &&
      config.id === 'gmail' &&
      spec.action === 'send_message' &&
      args.raw !== undefined
    ) {
      throw Error('Use readable recipients, subject and message fields so the user can review the email.');
    }
    if (decision === 'confirm') {
      outcome = 'denied';
      await confirmChange(scope, config, spec.action, args, signal);
    }
    const dispatch = async () => {
      assertActive(scope, signal);
      const currentDefault = getDefaultAgentId();
      const current = resolveAgentConnector(
        listAppConnectorExtensionConfigs(),
        agent,
        currentDefault,
        selector,
      );
      if (
        connectorDecision(current, agent, connectorAccess(current, agent, currentDefault), spec) !== decision
      ) {
        throw Error('The agent’s access changed. Check permissions again.');
      }
      if (
        current.instanceId !== config.instanceId ||
        current.updatedAt !== config.updatedAt ||
        credentialVersion(key) !== version
      ) {
        throw Error('The connection changed. Check the account and permissions again.');
      }
      dispatched = true;
      return executeAppConnectorAction({
        connectorId: config.id,
        connectorInstanceId: config.instanceId,
        expectedConfigUpdatedAt: config.updatedAt,
        signal,
        action: spec.action,
        args,
      });
    };
    outcome = 'failed';
    const result = await dispatch().catch(async (err) => {
      // Only a named read can be replayed automatically. Never repeat a send or uncertain mutation.
      if (
        spec.risk !== 'read' ||
        !/fetch failed|Connector request failed|timed? ?out|\b(502|503|504)\b/i.test(String(err))
      )
        throw err;
      retried = true;
      return dispatch();
    });
    bytes = Buffer.byteLength(JSON.stringify(result));
    outcome = 'success';
    return { ...result, connector: result.connectorId, retried };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Connector action failed.';
    const recovery = dispatched
      ? spec.recovery
      : outcome === 'denied'
        ? 'Respect the decision. Do not retry or use another tool to bypass it.'
        : 'Check the permitted account, action and arguments with app_connector_discover before correcting the request.';
    throw Object.assign(Error((dispatched ? '' : 'Not executed. ') + reason.slice(0, 650)), { recovery });
  } finally {
    if (!scope.incognito)
      recordAction(key, {
        agentId: agent,
        at: new Date().toISOString(),
        action: spec.action,
        outcome,
        durationMs: Date.now() - start,
      });
    observe(scope, outcome, start, bytes, retried);
  }
}
