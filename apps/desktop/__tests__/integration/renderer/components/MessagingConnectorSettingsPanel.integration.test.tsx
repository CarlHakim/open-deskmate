/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, screen, fireEvent, within } from '@testing-library/react';
import type {
  GatewayConnectorExtensionState as Entry,
  GatewayConnectorExtensionId as Provider,
} from '@accomplish/shared';
import MessagingConnectorSettingsPanel from '@/components/layout/MessagingConnectorSettingsPanel';
import { buildConfig, editSettings, guides } from '@/components/layout/messaging-settings';
const api = {
  setGatewayConnectorExtensionConfig: vi.fn(async (config) => ({ config })),
  createGatewayConnectorExtensionInstance: vi.fn(),
  listMessagingSchedules: vi.fn(async () => [
    {
      id: 'private',
      connectorId: 'slack',
      instanceId: 'other',
      targetId: 'other-conversation',
      status: 'pending',
    },
    {
      id: 'mine',
      connectorId: 'slack',
      instanceId: 'office',
      targetId: 'my-conversation',
      status: 'pending',
    },
  ]),
  cancelMessagingSchedule: vi.fn(async () => true),
  listConnectorDeliveries: vi.fn(async () => ({
    deliveries: [
      {
        id: 'my',
        connectorId: 'slack',
        connectorInstanceId: 'office',
        targetId: 'my-team',
        textPreview: 'Private content',
        status: 'sent',
      },
      {
        id: 'their',
        connectorId: 'slack',
        connectorInstanceId: 'other',
        targetId: 'other-team',
        status: 'sent',
      },
    ],
  })),
  discoverGatewayConnectorRuntimeTargets: vi.fn(async () => [
    { id: 'D1', name: 'Private chat', kind: 'dm' },
    { id: 'C1', name: 'Sales', kind: 'channel' },
    { id: 'G1', name: 'Group', kind: 'group' },
  ]),
};
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));
const entry = (id: Provider = 'slack'): Entry => ({
  definition: { id, name: id, description: id, channel: id, requiresExternalBridge: false },
  config: {
    id,
    instanceId: 'office',
    name: 'Work',
    enabled: true,
    accountId: 'work',
    agentId: 'dev',
    autoBindRouting: true,
    allowedChannelIds: ['original'],
    bridgeUrl: '',
    notes: 'Old',
    updatedAt: '2026-01-01',
  },
  secretSet: true,
  runtimeKey: id + '::office',
  bindingId: 'example',
  actions: [
    {
      action: 'send',
      risk: 'send',
      description: 'Send a message',
      targetRequired: true,
      inputSchema: { required: ['text'], properties: { text: { type: 'string' } } },
    },
    {
      action: 'list_contacts',
      risk: 'read',
      description: 'Find contacts',
      targetRequired: false,
      inputSchema: {},
    },
  ],
});
const gesture = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const open = (account = entry()) =>
  render(
    <MessagingConnectorSettingsPanel
      entries={[account]}
      observations={[
        {
          connectorId: account.definition.id,
          instanceId: 'office',
          accountIds: [],
          groupIds: [],
          channelIds: [],
          userIds: [{ id: '42', count: 1, lastSeenAt: '2026-01-01' }],
        },
      ]}
      statuses={new Map()}
      agents={[
        { id: 'main', name: 'Main' },
        { id: 'dev', name: 'Developer' },
      ]}
      defaultAgentId="main"
      recordObservations
      icon={() => null}
      loading={false}
      gatewayUrl=""
      error={null}
      refresh={async () => {}}
      refreshBindings={async () => {}}
    />,
  );
async function saved() {
  gesture('Save changes');
  await waitFor(() => expect(api.setGatewayConnectorExtensionConfig).toHaveBeenCalledTimes(1));
  return api.setGatewayConnectorExtensionConfig.mock.calls[0][0];
}
describe('Messaging connector editor', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());
  it('saves explicit resets and custom tool permissions on the selected instance', async () => {
    open();
    change('Account scope', '');
    change('Receiving agent', '');
    gesture('Access');
    change('Allowed channel IDs', '');
    gesture('Agent access');
    change('Access for Developer', 'custom');
    fireEvent.click(screen.getByRole('checkbox', { name: /Send a message/ }));
    change('Access for Main', 'disabled');
    expect(await saved()).toMatchObject({
      instanceId: 'office',
      accountId: '',
      agentId: '',
      allowedChannelIds: [],
      accessByAgent: { dev: 'custom', main: 'disabled' },
      allowedActionsByAgent: { dev: ['send'] },
    });
  });
  it('keeps discovery opt-in and separates DM conversation IDs from allowed users', async () => {
    open();
    gesture('Discover');
    const name = await screen.findByText('Private chat');
    expect(within(name.parentElement!.parentElement!).queryByRole('button', { name: /allow/i })).toBeNull();
    gesture('Allow group');
    gesture('Allow channel');
    expect(screen.getByLabelText('Allowed user IDs')).toHaveValue('');
    expect(await saved()).toMatchObject({
      allowedChannelIds: ['original', 'C1'],
      allowedGroupIds: ['G1'],
      allowedUserIds: [],
    });
  });
  it('requires an explicit, unique default contact and keeps notifications separate', async () => {
    open();
    gesture('Contacts');
    gesture('Add contact');
    change('Contact name', 'Engineering');
    change('Recipient ID', 'C101');
    change('Recipient type', 'channel');
    fireEvent.change(screen.getByLabelText(/Default recipient/), { target: { value: 'Engineering' } });
    fireEvent.change(screen.getByLabelText(/Proactive notifications/), { target: { value: 'off' } });
    expect(await saved()).toMatchObject({
      contacts: [{ name: 'Engineering', id: 'C101', kind: 'channel' }],
      defaultRecipient: 'Engineering',
      notifications: 'off',
    });
  });
  it('refuses duplicate contact names before changing account settings', async () => {
    const account = entry();
    account.config.contacts = [
      { name: 'Team', id: 'A', kind: 'channel' },
      { name: 'B', id: 'B', kind: 'channel' },
    ];
    open(account);
    gesture('Contacts');
    fireEvent.change(screen.getAllByLabelText('Contact name')[1], { target: { value: ' team ' } });
    gesture('Save changes');
    expect(await screen.findByRole('alert')).toHaveTextContent(/unique name/);
    expect(api.setGatewayConnectorExtensionConfig).not.toHaveBeenCalled();
  });
  it('persists native pairing and attachment rules and removes conflicting legacy lists', async () => {
    const account = entry('telegram');
    account.config.metadata = { dm_allowlist: '11', dm_policy: 'open', channel_allowlist: 'old' };
    open(account);
    expect(screen.queryByText('Discover')).toBeNull();
    gesture('Access');
    change('Direct message policy', 'pairing');
    change('Allowed DM user IDs', '');
    fireEvent.click(screen.getByText('users (1)'));
    gesture('Allow user');
    gesture('Advanced');
    fireEvent.click(screen.getByRole('switch', { name: 'Receive attachments' }));
    const config = await saved();
    expect(config.allowedUserIds).toEqual(['42']);
    expect(config.allowedChannelIds).toEqual(['original']);
    expect(config.metadata.channel_allowlist).toBeUndefined();
    expect(config.metadata).toMatchObject({
      receive_attachments: 'true',
      dm_policy: 'pairing',
      command_prefix: '/desk',
    });
    expect(config.metadata.dm_allowlist).toBeUndefined();
  });
  it('filters actions and displays actual inputs without offering random provider credentials', () => {
    open();
    expect(screen.queryByText(/Generate bridge secret/)).toBeNull();
    gesture('Actions (2)');
    change('Search actions', 'send');
    fireEvent.click(screen.getByText('Send a message'));
    expect(screen.getByText('text')).toBeVisible();
    expect(screen.queryByText('Find contacts')).toBeNull();
    expect(screen.getByText(/Use slack \(instance office\)/)).toBeVisible();
  });
  it('only presents matching activity, protects message contents and cancels by schedule ID', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    open();
    gesture('Activity');
    await screen.findByText('my-team');
    expect(screen.queryByText('Private content')).toBeNull();
    expect(screen.queryByText('other-team')).toBeNull();
    expect(screen.queryByText('other-conversation')).toBeNull();
    gesture('Cancel scheduled message');
    await waitFor(() => expect(api.cancelMessagingSchedule).toHaveBeenCalledWith('mine'));
  });
  it('protects stored bridge secrets from templates and correctly clears fields', () => {
    const account = entry('whatsapp');
    account.config.metadata = { whatsapp_app_secret: '••••••••', whatsapp_verify_token: '••••••••' };
    const form = editSettings(account);
    expect(form.extra).not.toContain('whatsapp_app_secret');
    form.options.whatsapp_app_secret = '';
    const config = buildConfig(account, form);
    expect(config.metadata?.whatsapp_app_secret).toBeUndefined();
    expect(config.metadata?.whatsapp_verify_token).toBe('••••••••');
    expect(() => buildConfig(account, { ...form, extra: 'provider_token=unsafe' })).toThrow(/private field/);
  });
  it('preserves disabled native DMs and masked credentials with custom casing on unrelated edits', () => {
    const account = entry('discord');
    account.config.accessPolicyMode = 'disabled';
    account.config.metadata = { dm_policy: 'open', dm_allowlist: '42', Work_API_Token: '•'.repeat(8) };
    const form = editSettings(account);
    expect(form.dmPolicy).toBe('disabled');
    const config = buildConfig(account, form);
    expect(config.allowedUserIds).toEqual(['42']);
    expect(config.metadata?.Work_API_Token).toBe('•'.repeat(8));
    expect(config.accessPolicyMode).toBe('disabled');
  });
  it('does not rotate provider credentials for the built-in bridge or an unsaved server', async () => {
    const account = entry('signal');
    account.config.bridgeUrl = 'http://127.0.0.1:9231';
    open(account);
    expect(screen.queryByText('Generate bridge secret')).toBeNull();
    fireEvent.change(screen.getByLabelText(/External bridge URL/), {
      target: { value: 'https://example.test' },
    });
    expect(screen.queryByText('Generate bridge secret')).toBeNull();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    gesture('Save changes');
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining('trusted server')));
    expect(api.setGatewayConnectorExtensionConfig).not.toHaveBeenCalled();
  });
  it('has a setup guide for every connector, and native bots default to mention triggers', () => {
    expect(Object.keys(guides)).toHaveLength(17);
    expect(editSettings(entry('telegram')).mention).toBe(true);
    expect(editSettings(entry('discord')).mention).toBe(true);
    expect(editSettings(entry('slack')).mention).toBe(true);
  });
});
