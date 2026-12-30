// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { History } from '@/desk-web/Navigation';
import type { Chat, Folders } from '@/desk-web/web-state';

const chat: Chat = {
  id: 'chat-1',
  title: 'Rail fares',
  prompt: 'Private question about a trip',
  status: 'completed',
  agentId: 'ada',
  createdAt: '2026-04-04',
  messages: [],
};
const work = { id: 'work', version: 'v3', name: 'Research', icon: 'Book', color: '#4db6ac' };
const trips = { id: 'trips', version: 'v7', name: 'Trips', icon: 'Plane' };
const folders: Folders = { folders: [work, trips], assignments: { [chat.id]: work.id } };
const call = vi.fn();
const select = vi.fn();

it('matches desktop channel and status icons and dates, sorting by latest activity without downloading messages', () => {
  const recent = new Date(Date.now() - 3 * 60_000).toISOString();
  const { container } = render(
    <History
      mode="chat"
      current=""
      folders={folders}
      manage
      build={false}
      close={vi.fn()}
      select={select}
      agentId="ada"
      call={call}
      update={vi.fn()}
      entries={[
        {
          ...chat,
          id: 'plain',
          title: 'Personal notes',
          createdAt: new Date(Date.now() - 80 * 60_000).toISOString(),
        },
        { ...chat, id: 'telegram_123', title: 'Telegram report', createdAt: '2020-01-01', completedAt: recent },
        { ...chat, id: 'discord_456', title: 'Discord news', createdAt: '2020-01-02' },
        { ...chat, id: 'queued', title: 'On hold', status: 'queued', createdAt: '2020-01-01' },
        { ...chat, id: 'telegram_456', title: 'Budget', status: 'failed', createdAt: '2019-12-30' },
      ]}
    />
  );
  const rows = container.querySelectorAll('.od-recent');
  expect(rows[0]).toHaveTextContent('Telegram report');
  expect(rows[0].querySelector('.lucide-send')).toBeInTheDocument();
  expect(rows[0].querySelector('small')).toHaveTextContent('Telegram');
  expect(rows[0].querySelector('time')).toHaveAttribute('datetime', recent);
  expect(rows[0].querySelector('time')).toHaveTextContent('3m');
  expect(rows[1].querySelector('time')).toHaveTextContent('1h');
  expect(rows[1].querySelector('.lucide-message-square')).toBeInTheDocument();
  expect(rows[2].querySelector('.lucide-messages-square')).toBeInTheDocument();
  expect(rows[2].querySelector('small')).toHaveTextContent('Discord');
  expect(rows[3].querySelector('.lucide-clock')).toBeInTheDocument();
  expect(rows[4].querySelector('small')).toHaveTextContent('Telegram · failed');
  expect(rows[4].querySelector('.lucide-send')).toBeNull();
});

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // Organising a summary must never open the chat, fetch messages or run a task.
  expect(call).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});

function history(overrides: Partial<ComponentProps<typeof History>> = {}) {
  const update = vi.fn().mockResolvedValue(true);
  const props: ComponentProps<typeof History> = {
    mode: 'chat',
    entries: [chat],
    current: '',
    agentId: 'ada',
    folders,
    manage: true,
    build: false,
    close: vi.fn(),
    select,
    call,
    update,
    ...overrides,
  };
  const view = render(<History {...props} />);
  const change = (next: Partial<typeof props>) => view.rerender(<History {...props} {...next} />);
  return { update, change };
}

const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const edit = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const manage = () => click('Manage Rail fares');

it('creates a chat project with the chosen icon and colour, without creating a Build workspace', async () => {
  const { update } = history({ folders: { folders: [], assignments: {} } });
  click('Create a project');
  expect(button('Create project')).toBeDisabled();
  edit('Project name', '  Reports  ');
  edit('Icon', 'Star');
  edit('Colour', '#5c9eff');
  click('Create project');
  await closed();
  expect(update.mock.calls).toEqual([['folder.create', { name: 'Reports', icon: 'Star', color: '#5c9eff' }]]);
});

it('edits the selected project version and confirms deletion without deleting chats', async () => {
  const { update } = history();
  click('Edit project Research');
  expect(screen.getByLabelText('Project name')).toHaveValue(work.name);
  expect(screen.getByLabelText('Icon')).toHaveValue(work.icon);
  expect(screen.getByLabelText('Colour')).toHaveValue(work.color);
  edit('Project name', 'Library');
  edit('Colour', '');
  click('Save changes');
  await closed();
  expect(update).toHaveBeenCalledWith('folder.update', {
    folderId: 'work',
    version: 'v3',
    name: 'Library',
    icon: 'Book',
    color: null,
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  click('Edit project Trips');
  click('Delete project');
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('conversations will stay in history'));
  expect(update).toHaveBeenCalledTimes(1);
  click('Delete project');
  await closed();
  expect(update).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenLastCalledWith('folder.delete', { folderId: 'trips', version: 'v7', confirm: true });
});

it('creates a project and moves the intended chat in a single request, preserving input on denial', async () => {
  const { update } = history();
  update.mockResolvedValueOnce(false);
  manage();
  click('Move to project');
  click('New project');
  edit('Project name', 'Travelling');
  click('Create and move chat');
  expect(await screen.findByRole('alert')).toHaveTextContent(/access/i);
  expect(screen.getByLabelText('Project name')).toHaveValue('Travelling');
  expect(update.mock.calls).toEqual([
    ['folder.create', { taskId: chat.id, name: 'Travelling', icon: 'Folder', color: null }],
  ]);
  click('Create and move chat');
  await closed();
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0]);
});

it.each([
  ['Trips', 'trips'],
  ['Move out of project', null],
] as const)(
  'assigns the chat through %s and prevents assigning the current project again',
  async (action, folderId) => {
    const { update } = history();
    manage();
    click('Move to project');
    const menu = within(screen.getByRole('dialog', { name: 'Move to project' }));
    expect(menu.getByRole('button', { name: /Research.*Current/ })).toBeDisabled();
    fireEvent.click(menu.getByRole('button', { name: action }));
    await closed();
    expect(update.mock.calls).toEqual([['folder.assign', { taskId: chat.id, folderId }]]);
  }
);

it.each([
  ['Pin chat', 'pinned', true],
  ['Unpin chat', 'pinned', false],
  ['Archive', 'archived', true],
  ['Restore', 'archived', false],
] as const)('sends only the requested change for %s', async (name, field, value) => {
  const { update } = history({ entries: [{ ...chat, [field]: !value }] });
  if (name === 'Restore') edit('Filter conversations', 'archived');
  manage();
  click(name);
  await closed();
  expect(update.mock.calls).toEqual([['organize', { taskId: chat.id, [field]: value }]]);
});

it('rejects blank and unchanged names, then saves only the trimmed title', async () => {
  const { update } = history();
  manage();
  click('Rename');
  expect(button('Rename')).toBeDisabled();
  edit('Conversation name', '   ');
  expect(button('Rename')).toBeDisabled();
  edit('Conversation name', '  Train tickets  ');
  click('Rename');
  await closed();
  expect(update.mock.calls).toEqual([['organize', { taskId: chat.id, title: 'Train tickets' }]]);
});

it('links to an isolated window using only encoded identifiers in the fragment', () => {
  const { update } = history({ entries: [{ ...chat, id: 'chat&other=1' }] });
  manage();
  const link = screen.getByRole('link', { name: 'Open in window' });
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(link).toHaveAttribute('href', '/web/#chat?agent=ada&task=chat%26other%3D1');
  expect(update).not.toHaveBeenCalled();
});

it('requires confirmation before deletion and disables deletion on running chats', async () => {
  const { update, change } = history();
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  manage();
  click('Delete');
  expect(update).not.toHaveBeenCalled();
  click('Delete');
  await closed();
  expect(update.mock.calls).toEqual([['delete', { taskId: chat.id, confirm: true }]]);
  change({ entries: [{ ...chat, status: 'running' }] });
  manage();
  expect(button('Delete')).toBeDisabled();
});

it('keeps project filters usable without management, excluding archived, Build and private chats from counts', () => {
  const other: Chat = { ...chat, id: 'other', title: 'Unassigned' };
  const { update } = history({
    manage: false,
    entries: [
      chat,
      other,
      { ...chat, id: 'archived', archived: true },
      { ...chat, id: 'build', buildMode: true },
      { ...chat, id: 'secret', privacyMode: 'incognito' },
    ],
    folders: {
      ...folders,
      assignments: { ...folders.assignments, archived: 'work', build: 'work', secret: 'work' },
    },
  });
  expect(screen.queryByRole('button', { name: /Manage |Edit project|New chat project/ })).toBeNull();
  expect(button('Unassigned')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /^Research\s*1$/ }));
  expect(screen.getByLabelText('Filter conversations')).toHaveValue('folder:work');
  expect(screen.queryByRole('button', { name: 'Unassigned' })).toBeNull();
  expect(button('Rail fares')).toBeVisible();
  expect(update).not.toHaveBeenCalled();
});

it('hides chat actions if history access is revoked and gates Build actions separately', () => {
  const { change, update } = history();
  manage();
  change({ manage: false });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Manage Rail fares' })).toBeNull();
  const builds = { mode: 'build' as const, entries: [{ ...chat, id: 'site', buildMode: true, title: 'Website' }] };
  change(builds);
  expect(screen.queryByRole('button', { name: 'Manage Website' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Chat projects' })).toBeNull();
  change({ ...builds, build: true });
  click('Manage Website');
  expect(screen.getByRole('dialog', { name: 'Organise conversation' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Open in window' })).toBeNull();
  expect(update).not.toHaveBeenCalled();
});
