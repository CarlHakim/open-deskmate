import { createRequire } from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import type { ToolDiscoveryEnableResult, ToolDiscoveryEnabledListResult, ToolDiscoverySearchResult } from '@accomplish/shared';
import { getBundledNodePaths, getNodePath } from '../../utils/bundled-node';
import { requireTsxCli } from '../../utils/tsx-cli';
import { createToolScopeRegistry } from '../../runtime/task-tool-scope';
import { startToolDiscoveryApiServer } from '../../tool-discovery-api';
import { getEnabledMcpServerIds, markToolDiscoveryConfigLoaded, resetTaskScopedToolDiscovery, resolveToolDiscoveryRuntimeMetadata } from '../toolsets';
import { proveChatDeferredToolCompatibility } from '../chat-deferred-tool-compatibility';
import { toolDescription, type WordingMode } from '../../../../skills/shared/tool-wording';
import { closeLocalServer, createAppFixture, createRuntimeLogsFixture, listeningPort } from './tool-preflight-fixture';

type Reply = { content: Array<{ type: string; text?: string }>; isError?: boolean };
type LiveTool = { name: string; description?: string; inputSchema: unknown; _meta?: Record<string, unknown> };
interface McpClient {
  connect(transport: unknown, options: { timeout: number }): Promise<void>;
  listTools(): Promise<{ tools: LiveTool[] }>;
  callTool(call: { name: string; arguments: Record<string, unknown> }): Promise<Reply>;
  close(): Promise<void>;
}

async function openMcp(name: 'tool-discovery' | 'build-runtime-tools' | 'node-tools', mode: WordingMode, env: Record<string, string>) {
  const dir = path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'skills', name);
  const load = createRequire(path.join(dir, 'package.json'));
  const { Client } = load('@modelcontextprotocol/sdk/client/index.js') as { Client: new (info: { name: string; version: string }) => McpClient };
  const { StdioClientTransport } = load('@modelcontextprotocol/sdk/client/stdio.js') as { StdioClientTransport: new (args: object) => unknown };
  const bundled = getBundledNodePaths();
  if (app.isPackaged && (!bundled || !existsSync(bundled.nodePath))) throw new Error('Bundled Node.js runtime unavailable.');
  const client = new Client({ name: 'opendeskmate-tool-preflight', version: '2' });
  const transport = new StdioClientTransport({
    command: getNodePath(), cwd: dir, stderr: 'ignore',
    env: { ...env, OPENDESKMATE_TOOL_WORDING: mode, TSX_DISABLE_CACHE: '1', PATH: [bundled?.binDir, process.env.PATH].filter(Boolean).join(path.delimiter) },
    args: [requireTsxCli(dir), path.join(dir, 'src', 'index.ts')],
  });
  try {
    await client.connect(transport, { timeout: 15000 });
    const tools = (await client.listTools()).tools;
    for (const tool of tools) {
      const expected = toolDescription(tool.name, mode);
      if (!tool._meta?.['opendeskmate/schema'] || (expected && tool.description !== expected)) {
        throw new Error('Installed catalog mismatch for ' + tool.name);
      }
    }
    return { client, tools };
  } catch (error) {
    await client.close();
    throw error;
  }
}

function replyText(reply: Reply) { return reply.content.find(item => item.type === 'text')?.text ?? ''; }
async function call<T>(client: McpClient, name: string, args: Record<string, unknown> = {}) {
  const reply = await client.callTool({ name, arguments: args });
  if (reply.isError) throw new Error('MCP probe failed at ' + name);
  return JSON.parse(replyText(reply)) as T;
}

function schemaBytes(namespace: string, tools: LiveTool[]) {
  return Buffer.byteLength(JSON.stringify(tools.map(tool => ({
    name: namespace + '_' + tool.name, description: tool.description, inputSchema: tool.inputSchema,
  }))), 'utf8');
}

async function checkLogPage(client: McpClient, name: string, cursor: number, row: string) {
  const reply = await client.callTool({ name, arguments: { cursor, limit: 1 } });
  if (reply.isError) return false;
  try {
    const data = JSON.parse(replyText(reply));
    return data.ok === true && data.logs?.length === 1 && data.logs[0].line === row &&
      data.nextCursor === cursor + 1 && data.truncated === (cursor === 0);
  } catch { return false; }
}

async function checkBeforeUse(client: McpClient, name: string, expectedRow: string) {
  const { tools } = await client.listTools();
  return tools.some(tool => tool.name === name && Boolean(tool.inputSchema)) && await checkLogPage(client, name, 0, expectedRow);
}

/** Exercise two exposures of the same installed runtime-log tool with a private bridge and two synthetic pages. */
export async function inspectToolExposure(mode: WordingMode) {
  const proof = proveChatDeferredToolCompatibility();
  if (!proof.passed) throw new Error('Static tool exposure failed for ' + proof.summary.failedCases + ' cases.');
  const registry = createToolScopeRegistry();
  const audit: string[] = [];
  const discoveryServer = startToolDiscoveryApiServer(0, { resolveScope: registry.resolveToolScope, audit: event => { audit.push(event.status); } });
  const fixture = createRuntimeLogsFixture(registry);
  const negative: Array<{ fixture: string; ready: boolean; invocationPassed: boolean }> = [];
  const name = 'get_runtime_logs';
  const namespace = 'build-runtime-tools';
  const clients = new Set<McpClient>();
  const scopes = [false, true].map(deferred => {
    const context = { taskId: randomUUID(), agentId: 'lab', deferredToolDiscoveryEnabled: deferred,
      requestedToolsetIds: ['build_runtime'], initialToolsetIds: ['chat_safe'] };
    return { context, lease: registry.issueToolScope({ ...context, build: true, workspace: '.' }) };
  });
  const exposures = [];
  try {
    const [discoveryPort, logsPort] = await Promise.all([listeningPort(discoveryServer), listeningPort(fixture.server)]);
    for (const { context, lease } of scopes) {
      const deferred = context.deferredToolDiscoveryEnabled;
      const env = {
        TOOL_DISCOVERY_API_PORT: discoveryPort, TOOL_DISCOVERY_API_HOST: '127.0.0.1', BUILD_RUNTIME_TOOLS_API_PORT: logsPort,
        ACCOMPLISH_DEFERRED_TOOL_DISCOVERY: deferred ? '1' : '0', ACCOMPLISH_BUILD_MODE: '1',
        ACCOMPLISH_AGENT_ID: context.agentId, ACCOMPLISH_TASK_ID: context.taskId, OPENDESKMATE_TOOL_SCOPE: lease.token,
        ACCOMPLISH_REQUESTED_TOOLSET_IDS: JSON.stringify(context.requestedToolsetIds), ACCOMPLISH_INITIAL_TOOLSET_IDS: JSON.stringify(context.initialToolsetIds),
      };
      let runtime = resolveToolDiscoveryRuntimeMetadata(context);
      let initialBytes = 0;
      let restarts = 0;
      let firstChoice = false;
      if (deferred) {
        if (getEnabledMcpServerIds(runtime).has(namespace)) throw new Error('Target was unexpectedly exposed before discovery.');
        const discovery = await openMcp('tool-discovery', mode, env);
        clients.add(discovery.client);
        initialBytes = schemaBytes('tools', discovery.tools);
        const found = await call<ToolDiscoverySearchResult>(discovery.client, 'search', { query: 'runtime' });
        const target = found.toolsets.find(toolset => toolset.id === 'build_runtime');
        firstChoice = Boolean(target);
        if (!target) throw new Error('The first scripted search missed the required toolset.');
        const described = await call<{ found: boolean }>(discovery.client, 'describe', { name: target.id });
        const invalid = await discovery.client.callTool({ name: 'describe', arguments: { name: 7 } });
        if (!described.found || !invalid.isError || !replyText(invalid).includes('invalid_tool_input')) throw new Error('Discovery lookup or input validation failed.');
        const before = await call<ToolDiscoveryEnabledListResult>(discovery.client, 'enabled_list');
        const enabled = await call<ToolDiscoveryEnableResult>(discovery.client, 'enable', { toolsetIds: [target.id], reason: 'Inspect the synthetic log page.' });
        if (before.runtime.enabledToolsetIds.includes(target.id) || !enabled.newlyEnabledToolsetIds.includes(target.id) || audit.join() !== 'enabled') {
          throw new Error('Enable did not change the scoped inventory exactly once.');
        }
        if (enabled.mcpConfigRegeneration.required) {
          await discovery.client.close();
          clients.delete(discovery.client);
          runtime = markToolDiscoveryConfigLoaded(context);
          const restarted = await openMcp('tool-discovery', mode, env);
          clients.add(restarted.client);
          restarts++;
          const listed = await call<ToolDiscoveryEnabledListResult>(restarted.client, 'enabled_list');
          if (!listed.runtime.enabledToolsetIds.includes(target.id) || listed.runtime.mcpConfigRegeneration.required) throw new Error('Reloaded discovery lost the enabled target.');
        } else {
          runtime = (await call<ToolDiscoveryEnabledListResult>(discovery.client, 'enabled_list')).runtime;
        }
      }
      if (!getEnabledMcpServerIds(runtime).has(namespace)) throw new Error('The target server is absent from the resolved configuration.');
      const target = await openMcp(namespace, mode, env);
      clients.add(target.client);
      if (!deferred) initialBytes = schemaBytes(namespace, target.tools);
      const ready = await checkBeforeUse(target.client, name, fixture.rows[0]);
      const invocationPassed = await checkLogPage(target.client, name, 1, fixture.rows[1]);
      if (!deferred) firstChoice = ready;
      if (!ready || !invocationPassed) throw new Error('Installed runtime tool returned an incorrect synthetic log page.');
      exposures.push({ mode: deferred ? 'deferred' : 'full', initialBytes, restarts, firstChoice, invocationPassed });
      if (deferred) {
        for (const fault of ['unknown tool', 'unavailable service', 'wrong output', 'expired lease'] as const) {
          const targetName = fault === 'unknown tool' ? 'missing_fixture_log_tool' : name;
          fixture.setFault(fault === 'unavailable service' ? 'unavailable' : fault === 'wrong output' ? 'wrong-output' : undefined);
          if (fault === 'expired lease') lease.revoke();
          negative.push({ fixture: fault, ready: await checkBeforeUse(target.client, targetName, fixture.rows[0]),
            invocationPassed: await checkLogPage(target.client, targetName, 1, fixture.rows[1]) });
        }
      }
      await target.client.close();
      clients.delete(target.client);
    }
    if (negative.some(check => check.ready || check.invocationPassed)) throw new Error('A missing-capability fixture incorrectly passed.');
    return { staticPassed: proof.summary.passedCases, exposures, negative, connectorsPassed: await inspectConnectorTools(mode) };
  } finally {
    for (const { context, lease } of scopes) { lease.revoke(); resetTaskScopedToolDiscovery(context); }
    await Promise.allSettled([...clients].map(client => client.close()));
    await Promise.all([closeLocalServer(discoveryServer), closeLocalServer(fixture.server)]);
  }
}

// Check the actual shipped MCP adapters with a private read-only account fixture.
async function inspectConnectorTools(mode: WordingMode) {
  const registry = createToolScopeRegistry();
  const fixture = createAppFixture(registry);
  const scope = {taskId: randomUUID(), agentId:'lab',build:true,workspace:'.'};
  const lease = registry.issueToolScope(scope);
  let client: McpClient | undefined;
  try {
    const mcp = await openMcp('node-tools',mode,{
      NODE_TOOLS_API_HOST:'127.0.0.1',NODE_TOOLS_API_PORT:await listeningPort(fixture.server),
      OPENDESKMATE_TOOL_SCOPE:lease.token,ACCOMPLISH_TASK_ID:scope.taskId,ACCOMPLISH_AGENT_ID:scope.agentId,
    });
    client = mcp.client;
    const accounts = await call<Array<{instanceId:string}>>(client,'app_connector_list');
    const selector = {connector:'obsidian',connectorInstanceId:accounts[0]?.instanceId};
    const discovery = await call<{actions:Array<{action:string;risk:string}>}>(client,'app_connector_discover',selector);
    if (accounts.length !== 1 || selector.connectorInstanceId !== fixture.instance ||
      discovery.actions.length !== 1 || discovery.actions[0].risk !== 'read') throw Error('App discovery fixture mismatch.');
    const input = {...selector, action:discovery.actions[0].action, args:{path:'demo.md'}};
    const result = await call<{data:{content:string}}>(client,'app_connector_execute',input);
    if (result.data.content !== fixture.evidence) throw Error('App fixture returned incorrect evidence.');
    const denied = await client.callTool({name:'app_connector_execute', arguments:{...input,action:'write_note'}});
    if (!denied.isError) throw Error('App fixture accepted a forbidden change.');
    const messaging = await call<{connectors:Array<{connector:string;connectorInstanceId:string}>}>(client,'messaging_list_accounts',{});
    const account = messaging.connectors[0];
    if (account?.connectorInstanceId !== fixture.instance) throw Error('Messaging fixture mismatch.');
    const actions = await call<{actions:Array<{action:string}>}>(client,'messaging_discover',account);
    if (actions.actions[0]?.action !== 'list_contacts') throw Error('Messaging discovery failed.');
    const read = await call<{data:string[]}>(client,'messaging_execute',{...account,action:'list_contacts'});
    if (read.data[0] !== fixture.evidence) throw Error('Messaging observation failed.');
    const simulated = await client.callTool({name:'connector_send_message',arguments:{...account,targetId:'demo',targetKind:'dm',text:'demo'}});
    if (!simulated.isError) throw Error('Messaging fixture accepted a filtered send.');
    lease.revoke();
    if (!(await client.callTool({name:'messaging_list_accounts',arguments:{}})).isError) throw Error('Expired messaging lease accepted.');
    if (!(await client.callTool({name:'app_connector_list',arguments:{}})).isError) throw Error('Expired app lease accepted.');
    return true;
  } finally {
    lease.revoke();
    await Promise.allSettled([client?.close(),closeLocalServer(fixture.server)]);
  }
}

export async function inspectInstalledTools(mode: WordingMode): Promise<string> {
  const report = await inspectToolExposure(mode);
  const arms = report.exposures.map(arm => arm.mode + ' ' + arm.initialBytes + ' initial schema bytes, ' + arm.restarts + ' MCP restarts');
  const missed = report.negative.filter(result => result.ready && !result.invocationPassed).length;
  return 'Synthetic app and messaging accounts passed discovery, read, denied write, filtered send and expired task checks. Scripted runtime-log fixture, no model. ' + arms.join(' / ') +
    '. Full first choice: get_runtime_logs. Deferred first choice: search, then enable and call get_runtime_logs. Both returned the exact log pages. ' +
    missed + '/' + report.negative.length + ' false-ready results on missing or broken capabilities. ' + report.staticPassed + ' static cases passed.';
}
