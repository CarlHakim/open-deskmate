// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsSectionActive } from '@/components/layout/settings-section-activity';
import { afterEach, expect, it, vi } from 'vitest';
import type { WebAdmin, WebAdminRequest } from '@shared/types/desk-web';
import type { GatewayRuntimeStatus } from '@shared/types/gateway';
import { WebDevicesPanel } from '@/components/layout/WebDevicesPanel';

const admin = vi.hoisted(() => vi.fn<(input: WebAdminRequest) => Promise<WebAdmin>>());
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => ({ webAdmin: admin }) }));

const state: WebAdmin = { enabled: true, devices: [], projects: [], audit: [] };
const local = 'http://127.0.0.1:18888';
const remote = 'https://workstation.example.ts.net';
const gateway: GatewayRuntimeStatus = {
  localUrl: local,
  tailscaleUrl: remote,
  tailscaleMode: 'serve',
  authMode: 'token',
  allowTailscale: false,
  tokenSet: true,
  passwordSet: false,
};
const button = (name: string) => screen.getByRole('button', { name });
const props = { localUrl: local, remoteUrl: remote, gatewayStatus: gateway, onOpen: vi.fn() };
const qr = () => screen.getByRole('img', { name: /QR code for the OpenDeskMate Web address/ });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  admin.mockReset();
  props.onOpen.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('pauses device status checks in other settings categories and refreshes on return', async () => {
  vi.useFakeTimers();
  admin.mockResolvedValue(state);
  const panel = (active: boolean) => (
    <SettingsSectionActive.Provider value={active}>
      <WebDevicesPanel {...props} />
    </SettingsSectionActive.Provider>
  );
  const { rerender } = render(panel(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(admin).toHaveBeenCalledTimes(1);
  rerender(panel(false));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(admin).toHaveBeenCalledTimes(1);
  await act(async () => { rerender(panel(true)); });
  expect(admin).toHaveBeenCalledTimes(2);
  expect(admin).toHaveBeenLastCalledWith({ op: 'status' });
});

it('opens and copies separate Web addresses and generates the QR locally without creating a pairing', async () => {
  const writeText = vi.fn(async () => {});
  const fetch = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('fetch', fetch);
  admin.mockResolvedValue(state);
  render(<WebDevicesPanel {...props} />);
  expect(await screen.findByText(remote + '/web/')).toBeVisible();
  expect(screen.getByText(local + '/web/')).toBeVisible();
  fireEvent.click(button('Open This PC address'));
  fireEvent.click(button('Copy Private Tailscale network address'));
  expect(await screen.findByText('Address copied.')).toBeVisible();
  expect(props.onOpen).toHaveBeenCalledWith(local + '/web/');
  expect(writeText).toHaveBeenCalledWith(remote + '/web/');
  fireEvent.click(button('Show QR code'));
  expect(qr().tagName).toBe('svg');
  expect(qr().querySelectorAll('path').length).toBeGreaterThan(0);
  expect(qr().querySelector('image')).toBeNull();
  expect(screen.getByText(/same Tailscale network/)).toBeVisible();
  fireEvent.click(button('Hide QR code'));
  expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull();
  expect(admin.mock.calls).toEqual([[{ op: 'status' }]]);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps the QR unchanged during pairing and still requires explicit approval on the PC', async () => {
  const code = '00421578';
  admin.mockImplementation(async ({ op }) =>
    op === 'code' ? { ...state, code, until: Date.now() + 180_000 } : state
  );
  render(<WebDevicesPanel {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Show QR code' }));
  const original = qr().outerHTML;
  fireEvent.click(button('Hide QR code'));
  fireEvent.click(button('Pair a device'));
  expect(await screen.findByText(code)).toBeVisible();
  expect(qr().outerHTML).toBe(original);
  expect(qr().outerHTML).not.toContain(code);
  fireEvent.click(button('Open Private Tailscale network address'));
  expect(props.onOpen).toHaveBeenCalledWith(remote + '/web/');
  fireEvent.click(button('Cancel'));
  await waitFor(() => expect(screen.queryByText(code)).toBeNull());
  expect(admin.mock.calls).toEqual([[{ op: 'status' }], [{ op: 'code' }], [{ op: 'cancel' }]]);
});

it('distinguishes Web enabled from a listening gateway and never offers a stale pairing route', async () => {
  admin.mockResolvedValue(state);
  const { rerender } = render(<WebDevicesPanel {...props} gatewayStatus={{ ...gateway, listening: false }} />);
  expect(await screen.findByText('Enabled')).toBeVisible();
  expect(screen.getByText(/gateway is offline/)).toBeVisible();
  expect(button('Pair a device')).toBeDisabled();
  expect(screen.queryByText(local + '/web/')).toBeNull();
  expect(screen.queryByText(remote + '/web/')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Show QR code' })).toBeNull();
  expect(button('Disable and revoke all')).toBeEnabled();
  rerender(<WebDevicesPanel {...props} gatewayStatus={{ ...gateway, listening: true }} />);
  expect(screen.getByText(/Gateway listening/)).toBeVisible();
  expect(button('Pair a device')).toBeEnabled();
  expect(button('Show QR code')).toBeEnabled();
});

it('never offers a loopback, credential-bearing, stale or insecure link as the phone QR', async () => {
  admin.mockResolvedValue(state);
  const onOpenGateway = vi.fn();
  const onRefreshGateway = vi.fn(async () => {});
  const renderPanel = (status: Partial<GatewayRuntimeStatus>) => (
    <WebDevicesPanel
      {...props}
      gatewayStatus={{ ...gateway, ...status }}
      onOpenGateway={onOpenGateway}
      onRefreshGateway={onRefreshGateway}
    />
  );
  const { rerender } = render(renderPanel({ tailscaleMode: 'off' }));
  await screen.findByText(local + '/web/');
  for (const status of [
    { tailscaleMode: 'off' as const },
    { tailscaleError: 'Unavailable' },
    { tailscaleUrl: null },
    { tailscaleUrl: 'https://127.0.0.1:18888' },
    { tailscaleUrl: 'http://workstation.example.ts.net' },
    { tailscaleUrl: 'https://user:secret@workstation.example.ts.net' },
    { tailscaleUrl: remote + '/?token=secret' },
    { tailscaleUrl: remote + '/#secret' },
    { tailscaleUrl: remote + '/secret' },
  ]) {
    rerender(renderPanel(status));
    expect(screen.queryByRole('button', { name: 'Show QR code' })).toBeNull();
    expect(screen.queryByText(/secret|workstation\.example/)).toBeNull();
  }
  fireEvent.click(button('Gateway & Security'));
  expect(onOpenGateway).toHaveBeenCalledOnce();
  fireEvent.click(button('Refresh Web status'));
  await waitFor(() => expect(onRefreshGateway).toHaveBeenCalledOnce());
  rerender(renderPanel({ tailscaleMode: 'funnel' }));
  expect(screen.getByText(/makes the sign-in page public/)).toBeVisible();
  expect(button('Show QR code')).toBeVisible();
});

it('keeps access history available and filterable after disabling and revoking devices', async () => {
  const audit = [
    { time: 600, device: 'PC', action: 'disable' },
    { time: 500, device: 'Phone', action: 'task.start' },
    { time: 400, device: 'Phone', action: 'approve' },
  ];
  admin.mockImplementation(async ({ op }) => (op === 'disable' ? { ...state, enabled: false, audit } : state));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<WebDevicesPanel {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Disable and revoke all' }));
  expect(admin).toHaveBeenCalledOnce();
  fireEvent.click(button('Disable and revoke all'));
  await screen.findByRole('button', { name: 'Enable preview' });
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(remote + '/web/')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pair a device' })).toBeNull();
  fireEvent.click(screen.getByText('Access history'));
  const recent = within(screen.getByRole('list', { name: 'Recent device activity' }));
  expect(recent.getAllByRole('listitem')).toHaveLength(3);
  fireEvent.change(screen.getByLabelText('Filter access history'), { target: { value: 'access' } });
  expect(recent.getByText('Approve device')).toBeVisible();
  expect(recent.queryByText('task.start')).toBeNull();
  fireEvent.change(screen.getByLabelText('Filter access history'), { target: { value: 'actions' } });
  expect(recent.getAllByRole('listitem')).toHaveLength(1);
  expect(recent.getByText('task.start')).toBeVisible();
});
