import { describe, expect, it, vi } from 'vitest';
import type { WebContext } from '@main/services/desk-web/context';
import type { GatewayConnectorExtensionConfig } from '@accomplish/shared';
import { delivery, recipients } from '@main/services/desk-web/delivery';
import { invalidateDevice } from '@main/services/desk-web/events';
import { inspectExposure } from '@main/services/tailscale';

const fake = vi.hoisted(() => ({
  outgoing: vi.fn(),
  task: {
    id: 'task1',
    agentId: 'agent1',
    status: 'completed',
    privacyMode: 'normal',
    messages: [{ id: 'm', type: 'assistant', content: 'Reviewed result' }],
  },
  accounts: [] as GatewayConnectorExtensionConfig[],
}));
vi.mock('@main/services/connector-outbound', () => ({ sendConnectorOutboundMessage: fake.outgoing }));
vi.mock('@main/store/agents', () => ({ getDefaultAgentId: () => 'agent1' }));
vi.mock('@main/store/gatewayConnectorExtensions', () => ({
  listGatewayConnectorExtensionConfigs: () => fake.accounts,
}));
vi.mock('@main/services/desk-web/workspaces', () => ({ visibleTask: () => fake.task }));

const account: GatewayConnectorExtensionConfig = {
  id: 'telegram',
  instanceId: 'telegram-a',
  accessPolicyMode: 'allowlist',
  autoBindRouting: false,
  enabled: true,
  allowedUserIds: ['42'],
  allowedChannelIds: ['684'],
  contacts: [
    { id: '42', name: 'Personal', kind: 'dm' },
    { id: '10', name: 'Excluded', kind: 'dm' },
  ],
  updatedAt: '2026-04-04T00:00:00Z',
};
const ctx = {
  deviceId: 'phone',
  require(...keys: string[]) {
    if (keys.some((k) => k !== 'send' && k !== 'chat')) throw Error('Denied');
  },
} as WebContext;
const input = { messageId: 'm', taskId: 'task1', text: 'Reviewed result', confirm: true };
describe('web delivery confirmation', () => {
  it('only suggests permitted recipients and honours per-agent connector policy', () => {
    const targets = recipients(account, 'agent1', 'agent1');
    expect(targets.map((t) => t.targetId)).toEqual(['42', '684']);
    expect(targets[0].label).toContain('Personal');
    expect(recipients(account, 'agent2', 'agent1')).toHaveLength(0);
    expect(recipients({ ...account, accessByAgent: { agent1: 'read' } }, 'agent1', 'agent1')).toHaveLength(0);
  });
  it('binds confirmation to the exact content, account and destination', async () => {
    fake.accounts = [account];
    const key = recipients(account, 'agent1', 'agent1')[0].key;
    await expect(delivery(ctx, 'delivery.send', { ...input, key, confirm: false })).rejects.toThrow();
    await expect(delivery(ctx, 'delivery.send', { ...input, key, text: 'altered' })).rejects.toThrow();
    fake.accounts = [{ ...account, updatedAt: 'later' }];
    await expect(delivery(ctx, 'delivery.send', { ...input, key })).rejects.toThrow();
    fake.task.privacyMode = 'incognito';
    await expect(delivery(ctx, 'delivery.targets', input)).rejects.toThrow();
    expect(fake.outgoing).not.toHaveBeenCalled();
  });
  it('passes the approved destination to a fake delivery and aborts on revocation', async () => {
    fake.accounts = [account];
    fake.task.privacyMode = 'normal';
    const key = recipients(account, 'agent1', 'agent1')[0].key;
    fake.outgoing.mockImplementationOnce(async ({ signal }) => {
      invalidateDevice('phone');
      expect(signal.aborted).toBe(true);
      throw new Error('Revoked');
    });
    await expect(delivery(ctx, 'delivery.send', { ...input, key })).rejects.toThrow('Revoked');
    expect(fake.outgoing).toHaveBeenCalledWith(
      expect.objectContaining({
        targetKind: 'dm',
        targetId: '42',
        agentId: 'agent1',
        taskId: 'task1',
        text: input.text,
        proactive: false,
      })
    );
  });
});

it('preserves unrelated Tailscale services, including other handlers on the same HTTPS port', () => {
  const handler = { Proxy: 'http://127.0.0.1:18888' };
  const web = (handlers: object) => ({ Web: { 'pc.ts.net:443': { Handlers: handlers } } });
  expect(inspectExposure({}, 18888)).toBe('free');
  expect(inspectExposure(web({ '/': handler }), 18888)).toBe('ours');
  expect(inspectExposure(web({ '/': handler, '/other': { Proxy: 'http://localhost:9000' } }), 18888)).toBe('other');
  expect(inspectExposure(web({ '/': { Proxy: 'http://localhost:9000' } }), 18888)).toBe('other');
  expect(inspectExposure({ TCP: { 443: { HTTPS: true } } }, 18888)).toBe('other');
  expect(inspectExposure({ TCP: { 8443: { HTTPS: true } } }, 18888)).toBe('free');
});
