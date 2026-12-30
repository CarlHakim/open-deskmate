// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GatewayRuntimeStatus } from '@accomplish/shared';
import { GatewaySettingsPanel, WebhookEndpoints } from '@/components/layout/GatewaySettingsPanel';

const local = 'http://127.0.0.1:18888';
const remote = 'https://workstation.example.ts.net';
const status: GatewayRuntimeStatus = {
  localUrl: local,
  bindHost: '127.0.0.1',
  listening: true,
  tailscaleUrl: null,
  tailscaleMode: 'off',
  allowTailscale: false,
  authMode: 'token',
  tokenSet: true,
  passwordSet: false,
};

type Props = ComponentProps<typeof GatewaySettingsPanel>;
function gateway(extra: Partial<Props> = {}) {
  const props: Props = {
    status,
    loading: false,
    error: null,
    onRefresh: vi.fn(async () => {}),
    onOpenWeb: vi.fn(),
    onSavePort: vi.fn(async () => {}),
    network: <input aria-label="Network draft" />,
    access: <p>Access settings</p>,
    routes: <p>Route bindings</p>,
    sessions: <p>Active sessions</p>,
    runs: <p>Gateway runs</p>,
    consolePanel: <p>RPC methods</p>,
    ...extra,
  };
  const { rerender } = render(<GatewaySettingsPanel {...props} />);
  const update = (patch: Partial<Props>) => rerender(<GatewaySettingsPanel {...props} {...patch} />);
  return { props, update };
}
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const port = () => screen.getByRole('spinbutton', { name: 'Gateway port' });
const enterPort = (value: string) => fireEvent.change(port(), { target: { value } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('rejects invalid ports and permits both bounds without saving unchanged values', () => {
  const { props } = gateway();
  expect(port()).toHaveValue(18888);
  expect(button('Save port')).toBeDisabled();
  for (const invalid of ['', '1023', '18888.5', '65536']) {
    enterPort(invalid);
    expect(port()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('1024 to 65535');
    click('Save port');
  }
  for (const valid of ['1024', '65535']) {
    enterPort(valid);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Save port')).toBeEnabled();
  }
  expect(props.onSavePort).not.toHaveBeenCalled();
});

it.each(['serve', 'funnel'] as const)('locks port editing while Tailscale %s is sharing', tailscaleMode => {
  const { props, update } = gateway();
  enterPort('19999');
  update({ status: { ...status, tailscaleMode, tailscaleUrl: remote } });
  expect(port()).toBeDisabled();
  expect(screen.getByText(/Turn off Tailscale sharing/)).toBeVisible();
  expect(button('Save port')).toBeDisabled();
  click('Save port');
  expect(props.onSavePort).not.toHaveBeenCalled();
  update({ status });
  expect(port()).toBeEnabled();
  expect(port()).toHaveValue(19999);
  expect(button('Save port')).toBeEnabled();
});

it('keeps a failed port draft, distinguishes the live and saved ports, and clears the notice after restart', async () => {
  const onSavePort = vi.fn(async (_port: number) => {}).mockRejectedValueOnce(new Error('Port in use'));
  const { update } = gateway({ onSavePort });
  enterPort('23456');
  click('Save port');
  expect(await screen.findByRole('alert')).toHaveTextContent('Port in use');
  expect(port()).toHaveValue(23456);
  expect(screen.queryByText(/Restart OpenDeskMate/)).toBeNull();
  click('Save port');
  await waitFor(() => expect(port()).toBeEnabled());
  expect(onSavePort.mock.calls).toEqual([[23456], [23456]]);
  update({ status: { ...status, configuredPort: 23456 } });
  expect(button('Save port')).toBeDisabled();
  expect(screen.getByText(/Restart OpenDeskMate/)).toHaveTextContent(/23456.*18888/);
  update({ status: { ...status, configuredPort: 23456, localUrl: 'http://127.0.0.1:23456' } });
  expect(screen.queryByText(/Restart OpenDeskMate/)).toBeNull();
  expect(port()).toHaveValue(23456);
});

it('keeps status refresh and Web navigation separate from editing and survives missing or malformed status', () => {
  const { props, update } = gateway({ status: null, loading: true });
  expect(button('Refresh status')).toBeDisabled();
  expect(screen.getByLabelText('Network draft')).toBeDisabled();
  update({ loading: false, error: 'Could not load gateway settings' });
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load gateway settings');
  click('Refresh status');
  click('OpenDeskMate Web');
  expect(props.onRefresh).toHaveBeenCalledOnce();
  expect(props.onOpenWeb).toHaveBeenCalledOnce();
  update({ loading: false, status, configReady: false });
  expect(port()).toBeDisabled();
  update({ loading: false, status: { ...status, localUrl: 'unavailable' } });
  expect(screen.getByText(/Gateway port unavailable/)).toBeVisible();
  expect(screen.queryByRole('spinbutton')).toBeNull();
  click('Diagnostics');
  expect(screen.getByRole('heading', { name: 'Connection diagnostics' })).toBeVisible();
  expect(props.onSavePort).not.toHaveBeenCalled();
});

it('switches gateway panels without losing drafts and surfaces listener, authentication and sharing problems', () => {
  gateway({ status: {
    ...status, listening: false, listenerError: 'Address in use', bindHost: '0.0.0.0',
    authMode: 'none', tailscaleMode: 'serve', tailscaleError: 'Private address unavailable',
  } });
  expect(screen.getByRole('status')).toHaveTextContent('Gateway unavailable');
  expect(screen.getByRole('alert')).toHaveTextContent('Address in use');
  fireEvent.change(screen.getByLabelText('Network draft'), { target: { value: 'Keep my changes' } });
  for (const [tab, content] of [
    ['Routing', 'Route bindings'], ['Sessions', 'Active sessions'], ['RPC console', 'RPC methods'],
    ['Diagnostics', 'Gateway runs'],
  ]) {
    click(tab);
    expect(button(tab)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(content)).toBeVisible();
    expect(screen.getByText('Access settings')).not.toBeVisible();
  }
  expect(screen.getByText(/Network access has no API credential/)).toBeVisible();
  expect(screen.getByText('Private address unavailable')).toBeVisible();
  click('Network & access');
  expect(screen.getByLabelText('Network draft')).toHaveValue('Keep my changes');
});

it('distinguishes unavailable and empty audit logs, lists event timestamps and links to device activity', () => {
  const { props, update } = gateway();
  click('Security log');
  expect(screen.getByText('Security log unavailable.')).toBeVisible();
  update({ status: { ...status, securityEvents: [] } });
  expect(screen.getByText('No gateway events recorded yet.')).toBeVisible();
  const timestamp = '2026-03-20T14:22:13Z';
  update({ status: { ...status, securityEvents: [
    { id: 'one', title: 'Denied API access', status: 'denied', timestamp },
  ] } });
  expect(screen.getByRole('listitem')).toHaveTextContent('Denied API access');
  expect(screen.getByRole('listitem').querySelector('time')).toHaveAttribute('datetime', timestamp);
  click('Device activity');
  expect(props.onOpenWeb).toHaveBeenCalledOnce();
});

it('copies each task endpoint separately from its base address and never sends an example request', async () => {
  const writeText = vi.fn(async (_value: string) => {});
  const fetch = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('fetch', fetch);
  const onOpen = vi.fn();
  const onConfigure = vi.fn();
  const lan = 'http://192.168.1.5:18888';
  render(<WebhookEndpoints local={local} lan={[lan]} remote={remote}
    status={{ ...status, tailscaleMode: 'serve', tailscaleUrl: remote }}
    onOpen={onOpen} onConfigure={onConfigure} />);
  expect(screen.getByText(/Bearer/)).toBeVisible();
  for (const [index, origin] of [local, lan, remote].entries()) {
    expect(screen.getByText(origin + '/tasks')).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy endpoint' })[index]);
    expect(await screen.findByText('Endpoint copied.')).toBeVisible();
    expect(writeText).toHaveBeenLastCalledWith(origin + '/tasks');
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy base URL' })[index]);
    expect(await screen.findByText('Base URL copied.')).toBeVisible();
    expect(writeText).toHaveBeenLastCalledWith(origin);
    fireEvent.click(screen.getAllByRole('button', { name: 'Open base URL' })[index]);
    expect(onOpen).toHaveBeenLastCalledWith(origin);
  }
  click('Gateway & Security');
  expect(onConfigure).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it('handles clipboard failure and hides endpoints when the listener is down', async () => {
  const writeText = vi.fn().mockRejectedValue(new Error('Unavailable'));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const props = { local, remote: null, lan: [], onOpen: vi.fn(), onConfigure: vi.fn() };
  const { rerender } = render(<WebhookEndpoints {...props} status={{ ...status, authMode: 'password' }} />);
  expect(screen.getByText(/X-OpenDeskmate-Password/)).toBeVisible();
  click('Copy endpoint');
  expect(await screen.findByText(/Unable to copy/)).toBeVisible();
  rerender(<WebhookEndpoints {...props} status={{ ...status, listening: false }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Gateway unavailable');
  expect(screen.queryByRole('button', { name: 'Copy endpoint' })).toBeNull();
  expect(screen.queryByText(local + '/tasks')).toBeNull();
});
