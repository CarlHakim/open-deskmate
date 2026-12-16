import { describe, expect, it, vi } from 'vitest';
import { APP_CONNECTOR_EXTENSION_CATALOG } from '@shared/types/app-connectors';
import {
  getAppConnectorAction,
  listAppConnectorActions,
  validateAppConnectorArgs,
} from '@main/services/app-connector-catalog';
import { appConnectorTools, callAppConnector } from '../../../../skills/node-tools/src/app-connectors';
import { toolDescription } from '../../../../skills/shared/tool-wording';

const all = APP_CONNECTOR_EXTENSION_CATALOG.flatMap((c) => listAppConnectorActions(c.id));

describe('Connector action definitions', () => {
  it('covers every provider, describes complete actions, and never enables raw requests on vaults or webhooks', () => {
    expect(new Set(all.map((a) => a.connector))).toEqual(new Set(APP_CONNECTOR_EXTENSION_CATALOG.map((c) => c.id)));
    expect(all.filter((a) => a.action !== 'request').length).toBeGreaterThanOrEqual(131);
    for (const spec of all) {
      expect(getAppConnectorAction(spec.connector, spec.action)).toBe(spec);
      expect(spec.description).toBeTruthy();
      expect(spec.recovery).toBeTruthy();
      expect(spec.result).toBeTruthy();
      expect(spec.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      for (const required of spec.inputSchema.required ?? [])
        expect(spec.inputSchema.properties).toHaveProperty(required);
      if (spec.action === 'request') expect(spec.risk).toBe('write');
    }
    for (const source of ['obsidian', 'email-triggers', '__proto__', 'unlisted'])
      expect(getAppConnectorAction(source, 'request')).toBeUndefined();
    expect(getAppConnectorAction('gmail', 'constructor')).toBeUndefined();
  });

  it.each([
    ['gmail', 'send_message', 'send'],
    ['gmail', 'create_draft', 'write'],
    ['google-drive', 'share_file', 'send'],
    ['google-drive', 'delete_file', 'delete'],
    ['google-drive', 'download_file', 'read'],
    ['github', 'review_pull_request', 'send'],
    ['google-calendar', 'free_busy', 'read'],
    ['supabase', 'update_rows', 'write'],
  ])('classifies %s %s as %s', (connector, action, risk) => {
    expect(getAppConnectorAction(connector, action)?.risk).toBe(risk);
  });

  it('keeps compatible alternatives in the schema and rejects incomplete or malformed requests', () => {
    const validate = (args: unknown) => validateAppConnectorArgs('gmail', 'send_message', args);
    const email = { to: ['someone@example.invalid'], subject: 'Test', text: 'Body' };
    expect(validate(email)).toEqual(email);
    expect(validate({ raw: 'YWJj' })).toEqual({ raw: 'YWJj' });
    expect(() => validate({ to: email.to })).toThrow(/to \+ subject \+ text/);
    expect(() => validate({ ...email, subject: 'Test\r\nBcc: other@example.invalid' })).toThrow('subject');
    expect(getAppConnectorAction('gmail', 'send_message')?.inputSchema.anyOf).toContainEqual({
      required: ['to', 'subject', 'text'],
    });
    expect(() => validateAppConnectorArgs('google-calendar', 'create_event', { summary: 'Test' })).toThrow(
      'startDateTime',
    );
    expect(() =>
      validateAppConnectorArgs('supabase', 'update_rows', { table: 'items', changes: { visible: true }, filters: {} }),
    ).toThrow('filters');
    expect(() =>
      validateAppConnectorArgs('github', 'get_pull_request', { owner: 'me', repo: 'example', number: '1' }),
    ).toThrow('number');
    expect(() => validateAppConnectorArgs('github', 'request', { path: 'https://example.invalid' })).toThrow('path');
    expect(() =>
      validateAppConnectorArgs('google-sheets', 'append_values', { spreadsheetId: 'x', range: 'A1', values: ['bad'] }),
    ).toThrow('values');
    expect(() => validateAppConnectorArgs('gmail', 'list_labels', { agentId: 'untrusted' })).toThrow();
    expect(() => validateAppConnectorArgs('github', 'missing', {})).toThrow('app_connector_discover');
  });
});

describe('On-demand connector discovery', () => {
  const respond = (body: object, status = 200) => vi.fn(async () => Response.json(body, { status }));
  const read = async (...args: Parameters<typeof callAppConnector>) => {
    const result = await callAppConnector(...args);
    const item = result.content[0];
    if (item.type !== 'text') throw Error('Expected JSON text.');
    return { failed: !!result.isError, value: JSON.parse(item.text) };
  };

  it('keeps the initial MCP surface small and supports both harness wording variants', () => {
    expect(appConnectorTools.map((t) => t.name)).toEqual([
      'app_connector_list',
      'app_connector_discover',
      'app_connector_execute',
    ]);
    for (const tool of appConnectorTools) {
      expect(toolDescription(tool.name, 'standard')).toBeTruthy();
      expect(toolDescription(tool.name, 'examples')).toContain(toolDescription(tool.name, 'standard'));
    }
  });

  it('forwards account selection and returns compact permitted actions, with schemas only on demand', async () => {
    const list = respond({ connectors: [{ connectorId: 'github', instanceId: 'work' }] });
    const connections = await read('app_connector_list', {}, list);
    expect(connections.value).toEqual([{ connectorId: 'github', instanceId: 'work' }]);
    const args = { connector: 'github', accountId: 'company' };
    const action = { ...getAppConnectorAction('github', 'create_branch'), requiresApproval: true };
    const request = respond({ connectorInstanceId: 'work', actions: [action] });
    const result = await read('app_connector_discover', args, request);
    expect(request).toHaveBeenCalledWith(
      '/app-connectors/discover',
      expect.objectContaining({ body: JSON.stringify(args) }),
    );
    expect(result.value.actions[0]).toMatchObject({
      action: 'create_branch',
      risk: 'write',
      requiresApproval: true,
      required: ['owner', 'repo', 'branch', 'sha'],
    });
    expect(result.value.actions[0]).not.toHaveProperty('inputSchema');
    const exact = await read('app_connector_discover', { ...args, action: 'create_branch' }, request);
    expect(exact.value.actions).toEqual([action]);
  });

  it('keeps account selection intact and never retries a failed or uncertain send', async () => {
    const target = { connector: 'gmail', connectorInstanceId: 'selected', action: 'send_message' };
    const success = await read(
      'app_connector_execute',
      target,
      respond({ ...target, ok: true, data: { id: 'saved' } }),
    );
    expect(success.failed).toBe(false);
    expect(success.value.data).toEqual({ id: 'saved' });
    const failure = respond({ ...target, connectorInstanceId: 'other', ok: true });
    expect((await read('app_connector_execute', target, failure)).failed).toBe(true);
    expect(failure).toHaveBeenCalledTimes(1);
    const deny = respond({ error: 'denied', detail: 'No access', recovery: 'Do not repeat.' }, 403);
    const denied = await read('app_connector_execute', target, deny);
    expect(denied).toMatchObject({ failed: true, value: { detail: 'No access', recovery: 'Do not repeat.' } });
    expect(deny).toHaveBeenCalledTimes(1);
    const unavailable = vi.fn(async () => {
      throw Error('sensitive connection information');
    });
    const unknown = await read('app_connector_execute', target, unavailable);
    expect(unavailable).toHaveBeenCalledTimes(1);
    expect(unknown.failed).toBe(true);
    expect(unknown.value.recovery).toContain('already took effect');
    expect(JSON.stringify(unknown.value)).not.toContain('sensitive');
  });
});
