// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WebDevicesPanel } from '@/components/layout/WebDevicesPanel';
import {
  webPermissions,
  webProfiles,
  type WebAdmin,
  type WebAdminRequest,
  type WebDevice,
} from '@shared/types/desk-web';

const admin = vi.hoisted(() => vi.fn<(input: WebAdminRequest) => Promise<WebAdmin>>());
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => ({ webAdmin: admin }) }));

afterEach(() => {
  cleanup();
  admin.mockReset();
});

const phone: WebDevice = {
  name: 'Test phone',
  deviceId: 'phone',
  profile: 'Build',
  projects: ['project'],
  grants: [...webProfiles.Build],
  lastSeen: 100,
  expires: 200,
};
const state: WebAdmin = {
  enabled: true,
  devices: [],
  projects: [
    { agentId: 'main', name: 'Example', id: 'project' },
    { agentId: 'main', name: 'Other', id: 'another' },
  ],
  audit: [],
};
const pending = { id: 'fresh', name: 'New browser', check: '421583' };
const button = (name: string) => screen.getByRole('button', { name });
const toggle = (name: string | RegExp) => screen.getByRole('checkbox', { name });
const all = () => toggle(/All projects, including new ones/);
const folder = () => toggle('main / Example');
const trust = () => toggle(/I trust this browser/);
const save = () => button('Save permissions');
const approve = () => button('Approve device');

async function setup(device?: WebDevice) {
  const before = device ? { ...state, devices: [device] } : { ...state, pending };
  admin.mockImplementation(async ({ op }) => (op === 'status' ? before : state));
  render(<WebDevicesPanel localUrl="http://localhost:12345" onOpen={vi.fn()} />);
  if (device) fireEvent.click(await screen.findByRole('button', { name: 'Access' }));
  await screen.findByRole('group', { name: 'Device access' });
}

it('explains initial access and requires an explicit approval after choosing a scoped Build', async () => {
  await setup();
  expect(screen.getByText(pending.check)).toBeVisible();
  expect(button('Monitor')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(/Read-only. Follow chats/)).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('No project shared');
  fireEvent.click(folder());
  expect(screen.getByText('Files · Locked')).toBeVisible();
  fireEvent.click(button('Build'));
  expect(folder()).toBeChecked();
  expect(all()).not.toBeChecked();
  expect(screen.getByRole('status')).toHaveTextContent('Full desktop tools are restricted');
  for (const tool of ['Files', 'Git', 'Checks', 'Terminal', 'Preview'])
    expect(screen.getByText(tool + ' · Project')).toBeVisible();
  expect(screen.getByText('Harness Lab · Locked')).toBeVisible();
  expect(screen.getByText(/No shell access/)).toBeVisible();
  expect(admin.mock.calls).toEqual([[{ op: 'status' }]]);
  fireEvent.click(approve());
  expect(await screen.findByText('Device approved.')).toBeVisible();
  expect(admin).toHaveBeenLastCalledWith({
    op: 'approve',
    id: pending.id,
    profile: 'Build',
    grants: webProfiles.Build,
    projects: ['project'],
  });
});

it('preserves selected folders across every profile and custom grant, including when leaving Trusted', async () => {
  await setup(phone);
  for (const profile of ['Build', 'Trusted', 'Chat', 'Monitor', 'Build']) {
    fireEvent.click(button(profile));
    expect(folder()).toBeChecked();
    expect(toggle('main / Other')).not.toBeChecked();
    expect(all()).not.toBeChecked();
  }
  fireEvent.click(toggle(webPermissions.lab));
  expect(folder()).toBeChecked();
  expect(screen.getByText('Harness Lab · Project')).toBeVisible();
  fireEvent.click(button('Cancel'));
  expect(admin.mock.calls).toEqual([[{ op: 'status' }]]);
  fireEvent.click(button('Access'));
  expect(toggle(webPermissions.lab)).not.toBeChecked();
  expect(folder()).toBeChecked();
});

it('requires explicit all-project access and fresh PC trust even for a custom profile', async () => {
  await setup(phone);
  fireEvent.click(toggle(webPermissions.trusted));
  expect(save()).toBeDisabled();
  expect(trust()).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('requires selecting all projects');
  fireEvent.click(all());
  expect(save()).toBeDisabled();
  fireEvent.click(trust());
  expect(save()).toBeEnabled();
  fireEvent.click(toggle(webPermissions.execute));
  expect(trust()).not.toBeChecked();
  expect(save()).toBeDisabled();
  fireEvent.click(all());
  expect(folder()).toBeChecked();
  fireEvent.click(button('Trusted'));
  expect(save()).toBeDisabled();
  fireEvent.click(all());
  expect(screen.getByText('Terminal · Full')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('require confirmation');
  fireEvent.click(trust());
  expect(admin).toHaveBeenCalledOnce();
  fireEvent.click(save());
  expect(await screen.findByText(/Permissions saved/)).toBeVisible();
  expect(admin).toHaveBeenLastCalledWith({
    op: 'update',
    id: phone.deviceId,
    profile: 'Trusted',
    grants: webProfiles.Trusted,
    projects: ['*'],
  });
});

it('can enable safe project tools on an older device without changing custom grants or scope', async () => {
  const grants = [...webProfiles.Build.filter((key) => key !== 'inspect'), 'increase'];
  await setup({ ...phone, grants });
  expect(screen.getByText('Git · Locked')).toBeVisible();
  fireEvent.click(button('Add project tools'));
  expect(screen.getByText('Git · Project')).toBeVisible();
  expect(toggle(webPermissions.increase)).toBeChecked();
  expect(toggle(webPermissions.trusted)).not.toBeChecked();
  expect(admin).toHaveBeenCalledOnce();
  fireEvent.click(save());
  expect(await screen.findByText(/Permissions saved/)).toBeVisible();
  expect(admin).toHaveBeenLastCalledWith({
    op: 'update',
    id: phone.deviceId,
    profile: 'Build',
    grants: [...grants, 'inspect'],
    projects: ['project'],
  });
});

it('distinguishes full terminal control from full agent access and identifies the missing permission', async () => {
  await setup({ ...phone, grants: webProfiles.Trusted.filter((key) => key !== 'push'), projects: ['*'] });
  expect(all()).toBeChecked();
  expect(trust()).not.toBeChecked();
  expect(save()).toBeDisabled();
  expect(screen.getByText('Terminal · Full')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Full desktop tools are restricted');
  fireEvent.click(screen.getByText(/Why are full desktop/));
  const missing = screen.getByRole('list', { name: 'Missing desktop permissions' });
  expect(within(missing).getAllByRole('listitem')).toHaveLength(1);
  expect(missing).toHaveTextContent(webPermissions.push);
  fireEvent.click(button('Monitor'));
  expect(all()).toBeChecked();
  expect(screen.getByText('Terminal · Locked')).toBeVisible();
  expect(admin).toHaveBeenCalledOnce();
});

it('does not silently replace an unavailable folder, and allows revoking the last project', async () => {
  await setup({ ...phone, projects: ['removed'] });
  expect(save()).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Some selected folders are unavailable');
  fireEvent.click(button('Remove unavailable folders (1)'));
  expect(screen.getByRole('status')).toHaveTextContent('No project shared');
  expect(all()).not.toBeChecked();
  expect(admin).toHaveBeenCalledOnce();
  fireEvent.click(save());
  expect(await screen.findByText(/Permissions saved/)).toBeVisible();
  expect(admin).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'update', projects: [] }));
});

it('keeps new Trusted requests unapproved until confirmed and requires fresh consent after a failed save', async () => {
  await setup();
  fireEvent.click(button('Trusted'));
  expect(all()).not.toBeChecked();
  expect(approve()).toBeDisabled();
  fireEvent.click(all());
  expect(trust()).not.toBeChecked();
  expect(approve()).toBeDisabled();
  fireEvent.click(trust());
  expect(admin).toHaveBeenCalledOnce();
  admin.mockRejectedValueOnce(new Error('Permission update failed.'));
  fireEvent.click(approve());
  expect(await screen.findByRole('alert')).toHaveTextContent('Permission update failed.');
  expect(approve()).toBeDisabled();
  expect(trust()).not.toBeChecked();
  expect(all()).toBeChecked();
  expect(admin).toHaveBeenCalledTimes(2);
});
