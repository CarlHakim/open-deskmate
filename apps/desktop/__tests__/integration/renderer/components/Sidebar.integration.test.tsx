/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Folder, PermissionRequest, Task } from '@accomplish/shared';
import Sidebar from '@/components/layout/Sidebar';
import { BuildAgentSlot, BuildFooterSlot } from '@/components/layout/BuildNavigation';
import { useAgentQuestionStore } from '@/stores/agentQuestionStore';
import { useAgentStore } from '@/stores/agentStore';
import { useFolderStore } from '@/stores/folderStore';
import { useTaskStore } from '@/stores/taskStore';
import { render } from '../render-with-theme';
import { createMockAccomplish } from '../../../test-utils/mock-accomplish';

vi.mock('@/lib/analytics', () => ({
  analytics: { trackNewTask: vi.fn(), trackOpenSettings: vi.fn() },
}));

const unsubscribeStatus = vi.fn();
const unsubscribeUpdate = vi.fn();
const unsubscribeFolders = vi.fn();
const api = createMockAccomplish({
  listTasks: vi.fn<(agentId?: string) => Promise<Task[]>>(),
  getTask: vi.fn().mockResolvedValue(null),
  listFolders: vi.fn<() => Promise<Folder[]>>(),
  onFoldersChanged: vi.fn<(_callback: () => void) => () => void>().mockReturnValue(unsubscribeFolders),
  getTaskFolderAssignments: vi.fn().mockResolvedValue({}),
  assignTaskToFolder: vi.fn().mockResolvedValue({}),
  updateFolder: vi.fn().mockResolvedValue({}),
  listAgents: vi.fn().mockResolvedValue({
    activeAgentId: 'main',
    defaultAgentId: 'main',
    agents: [
      { id: 'main', name: 'Atlas', roleName: 'Workspace assistant' },
      { id: 'other', name: 'Nova', roleName: 'Research assistant' },
    ],
  }),
  setActiveAgent: vi.fn(async (id: string) => id),
  listUsageProjects: vi.fn().mockResolvedValue([]),
  listUsageProjectBudgetWindows: vi.fn().mockResolvedValue([]),
  getUsageProjectBudgetStatus: vi.fn().mockResolvedValue([]),
  listUsageAssignees: vi.fn().mockResolvedValue([]),
  onTaskStatusChange: vi.fn().mockReturnValue(unsubscribeStatus),
  onTaskUpdate: vi.fn().mockReturnValue(unsubscribeUpdate),
  getVersion: vi.fn().mockResolvedValue('0.6.18'),
  getSelectedModel: vi.fn().mockResolvedValue({ provider: 'openai', model: 'openai/gpt-4o' }),
  listModelProviders: vi.fn().mockResolvedValue([]),
  getAllApiKeys: vi.fn().mockResolvedValue({}),
});

vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));

// Exercise the real deferred dialog boundary without loading every settings panel.
vi.mock('@/components/layout/SettingsDialog', () => ({
  default: ({
    open,
    onOpenChange,
    initialSectionQuery,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    initialSectionQuery: string;
  }) =>
    open ? (
      <div role="dialog" aria-label="Settings">
        <span>{initialSectionQuery}</span>
        <button onClick={() => onOpenChange(false)}>Close Settings</button>
      </div>
    ) : null,
}));

function task(id: string, prompt: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    prompt,
    agentId: 'main',
    status: 'completed',
    messages: [],
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

function question(id: string): PermissionRequest {
  return {
    id: 'agent-question:' + id,
    taskId: id,
    type: 'question',
    question: 'Choose a destination',
    createdAt: new Date().toISOString(),
  };
}

function CurrentRoute() {
  return <output data-testid="route">{useLocation().pathname}</output>;
}

async function mount(tasks: Task[] = [], path = '/') {
  api.listTasks.mockResolvedValue(tasks);
  return act(async () =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Sidebar />
        {path === '/build' && <><BuildAgentSlot model="OpenAI: GPT-4o" /><BuildFooterSlot /></>}
        <CurrentRoute />
      </MemoryRouter>,
    ),
  );
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
async function openMenu(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return within(await screen.findByRole('menu'));
}

describe('Sidebar integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    api.listFolders.mockResolvedValue([]);
    vi.stubGlobal('accomplish', api);
    useTaskStore.setState(useTaskStore.getInitialState(), true);
    useAgentStore.setState(useAgentStore.getInitialState(), true);
    useFolderStore.setState(useFolderStore.getInitialState(), true);
    useAgentQuestionStore.setState({ byTask: new Map() });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('loads the current agent, version and a useful empty state', async () => {
    await mount();
    expect(api.listTasks).toHaveBeenCalledWith('main');
    expect(screen.getByRole('img', { name: /open deskmate/i })).toBeVisible();
    expect(screen.getByText('Atlas')).toBeVisible();
    expect(screen.getByText(/workspace assistant/i)).toBeVisible();
    expect(screen.getByText('v0.6.18')).toBeVisible();
    expect(screen.getByText(/no conversations yet/i)).toBeVisible();
    expect(button(/new task/i)).toBeEnabled();
    expect(button(/new project/i)).toBeEnabled();
    expect(button(/settings/i)).toBeEnabled();
  });

  it('keeps task status events live and releases subscriptions on unmount', async () => {
    const { unmount } = await mount([task('t1', 'Running report', { status: 'running' })]);
    expect(button('Running report').querySelector('.animate-spin-ccw')).toBeInTheDocument();
    act(() => api.onTaskStatusChange.mock.calls[0][0]({ taskId: 't1', status: 'completed' }));
    expect(button('Running report').querySelector('.animate-spin-ccw')).not.toBeInTheDocument();
    expect(api.onTaskUpdate).toHaveBeenCalledOnce();
    unmount();
    expect(unsubscribeStatus).toHaveBeenCalledOnce();
    expect(unsubscribeUpdate).toHaveBeenCalledOnce();
  });

  it('navigates to the selected chat and updates the active row', async () => {
    await mount([task('one', 'First chat'), task('two', 'Second chat')]);
    fireEvent.click(button('First chat'));
    expect(screen.getByTestId('route')).toHaveTextContent('/execution/one');
    expect(button('First chat')).toHaveAttribute('aria-current', 'page');
    expect(button('Second chat')).not.toHaveAttribute('aria-current');
    fireEvent.click(button('Second chat'));
    expect(screen.getByTestId('route')).toHaveTextContent('/execution/two');
    expect(button('First chat')).not.toHaveAttribute('aria-current');
    expect(button('Second chat')).toHaveAttribute('aria-current', 'page');
  });

  it('starts a new chat from an execution and clears its active task', async () => {
    const currentTask = task('one', 'First chat');
    useTaskStore.setState({ currentTask });
    await mount([currentTask], '/execution/one');
    fireEvent.click(button(/new task/i));
    expect(useTaskStore.getState().currentTask).toBeNull();
    expect(screen.getByTestId('route').textContent).toBe('/');
  });

  it('supports Ctrl+N in Chat but leaves settings dialogs undisturbed', async () => {
    await mount([task('one', 'Existing discussion')], '/execution/one');
    fireEvent.click(button('Settings'));
    expect(await screen.findByRole('dialog')).toBeVisible();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByTestId('route').textContent).toBe('/execution/one');
    fireEvent.click(button('Close Settings'));
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByTestId('route').textContent).toBe('/');
  });

  it('keeps quick model access and reloads the chat list when switching agents', async () => {
    await mount(
      [task('one', 'Main workspace'), task('two', 'Other workspace', { agentId: 'other' })],
      '/execution/one',
    );
    const menu = await openMenu(screen.getByTitle('Switch agent'));
    expect(menu.getByText('Model')).toBeVisible();
    expect(menu.getByText('Manage agents')).toBeVisible();
    fireEvent.click(menu.getByText('Nova'));
    await waitFor(() => expect(screen.getByTestId('route').textContent).toBe('/'));
    expect(api.listTasks).toHaveBeenLastCalledWith('other');
    expect(button('Other workspace')).toBeVisible();
    expect(screen.queryByText('Main workspace')).not.toBeInTheDocument();
  });

  it('opens the existing launcher from Search chats', async () => {
    await mount();
    fireEvent.click(button(/search chats/i));
    expect(useTaskStore.getState().isLauncherOpen).toBe(true);
  });

  it('opens and closes Settings, and preserves direct access to Help', async () => {
    await mount();
    fireEvent.click(button(/settings/i));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeVisible();
    fireEvent.click(button('Close Settings'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(button(/help/i));
    expect(screen.getByTestId('route')).toHaveTextContent('/help');
  });

  it.each([
    ['Automations', 'Automations'],
    ['OpenDeskMate Web', 'OpenDeskMate Web'],
    ['Prompt library', 'Saved Prompts & Recipes'],
  ])('opens %s at the correct settings destination', async (shortcut, destination) => {
    await mount();
    fireEvent.click(button(shortcut));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByText(destination)).toBeVisible();
  });

  it('keeps the original secondary tools accessible in the footer menu', async () => {
    await mount();
    const tools = await openMenu(button('More tools'));
    expect(tools.getByText('Search & Audit')).toBeVisible();
    expect(tools.getByText('Project Management')).toBeVisible();
    fireEvent.click(tools.getByText('Subagents'));
    expect(screen.getByTestId('route')).toHaveTextContent('/subagents');
  });

  it('switches the active theme from the footer', async () => {
    await mount();
    const menu = await openMenu(button('Theme'));
    fireEvent.click(menu.getByText(/^dark$/i));
    expect(document.documentElement).toHaveClass('dark');
  });

  it('opens the existing project creation dialog from an empty sidebar', async () => {
    await mount();
    fireEvent.click(button(/new project/i));
    expect(await screen.findByRole('dialog', { name: 'Create Project' })).toBeVisible();
  });

  it('refreshes project assignments from Web without opening or rewriting a conversation', async () => {
    const now = new Date().toISOString();
    const { unmount } = await mount([task('one', 'Market review')]);
    const currentTask = task('one', 'Market review', {
      status: 'running', messages: [{ id: 'm', timestamp: now, type: 'user', content: 'Keep this draft' }],
    });
    useTaskStore.setState({ currentTask });
    api.getTaskFolderAssignments.mockResolvedValueOnce({ one: 'folder' });
    api.listFolders.mockResolvedValue([{
      id: 'folder', name: 'Research', isExpanded: true, order: 0, createdAt: now, updatedAt: now,
    }]);
    const changed = api.onFoldersChanged.mock.calls[0][0];
    await act(async () => changed());
    expect(button('Research')).toBeVisible();
    expect(useTaskStore.getState().tasks[0].folderId).toBe('folder');
    await act(async () => changed());
    expect(useTaskStore.getState().tasks[0].folderId).toBeUndefined();
    expect(useTaskStore.getState().currentTask).toEqual(currentTask);
    expect(api.getTask).not.toHaveBeenCalled();
    expect(api.assignTaskToFolder).not.toHaveBeenCalled();
    unmount();
    expect(unsubscribeFolders).toHaveBeenCalledOnce();
  });

  it('preserves project expansion and drag-and-drop filing', async () => {
    const now = new Date().toISOString();
    api.listFolders.mockResolvedValue([
      {
        id: 'folder',
        name: 'Research',
        isExpanded: false,
        order: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await mount([task('one', 'Market review')]);
    const project = button('Research');
    expect(project).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(project);
    expect(project).toHaveAttribute('aria-expanded', 'true');
    expect(api.updateFolder).toHaveBeenCalledWith('folder', { isExpanded: true });
    const data = new Map<string, string>();
    const dataTransfer = { setData: data.set.bind(data), getData: data.get.bind(data) };
    fireEvent.dragStart(button('Market review'), { dataTransfer });
    fireEvent.drop(project, { dataTransfer });
    await waitFor(() => expect(api.assignTaskToFolder).toHaveBeenCalledWith('one', 'folder'));
    expect(useTaskStore.getState().tasks[0].folderId).toBe('folder');
    fireEvent.drop(button('Recent chats'), { dataTransfer });
    expect(api.assignTaskToFolder).toHaveBeenLastCalledWith('one', null);
    expect(useTaskStore.getState().tasks[0].folderId).toBeUndefined();
  });

  it('keeps projects beyond the first five accessible and opens the reorder dialog', async () => {
    const now = new Date().toISOString();
    api.listFolders.mockResolvedValue(
      Array.from({ length: 6 }, (_, order) => ({
        id: 'group-' + order,
        name: 'Group ' + order,
        isExpanded: false,
        order,
        createdAt: now,
        updatedAt: now,
      })),
    );
    await mount();
    expect(screen.queryByText('Group 5')).not.toBeInTheDocument();
    fireEvent.click(button(/see more/i));
    expect(button('Group 5')).toBeVisible();
    const menu = await openMenu(button('Project options'));
    fireEvent.click(menu.getByText('Reorder'));
    expect(await screen.findByRole('dialog', { name: 'Reorder Projects' })).toBeVisible();
  });

  it('includes project conversations in Recent chats only when requested', async () => {
    const now = new Date().toISOString();
    api.listFolders.mockResolvedValue([
      {
        id: 'folder',
        name: 'Research',
        isExpanded: false,
        order: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await mount([task('one', 'Market review', { folderId: 'folder' })]);
    expect(screen.queryByText('Market review')).not.toBeInTheDocument();
    const menu = await openMenu(button(/filter recent chats/i));
    fireEvent.click(menu.getByText('Include project chats'));
    expect(button('Market review')).toBeVisible();
    expect(button('Research')).toHaveAttribute('aria-expanded', 'false');
    expect(api.assignTaskToFolder).not.toHaveBeenCalled();
  });

  it('keeps the existing task actions and persists pinning across a remount', async () => {
    const chat = task('one', 'Daily planning');
    const { unmount } = await mount([chat]);
    const menu = await openMenu(button('Task options'));
    for (const name of ['Rename', 'Open in window', 'Move to project', 'Delete']) {
      expect(menu.getByText(name)).toBeVisible();
    }
    fireEvent.click(menu.getByText('Pin chat'));
    expect(await screen.findByText('Pinned')).toBeVisible();
    unmount();
    await mount([chat]);
    expect(screen.getByText('Pinned')).toBeVisible();
    fireEvent.click(button(/pinned/i));
    expect(screen.queryByText('Daily planning')).not.toBeInTheDocument();
    fireEvent.click(button(/pinned/i));
    const pinnedMenu = await openMenu(button('Task options'));
    fireEvent.click(pinnedMenu.getByText('Unpin chat'));
    expect(screen.queryByText('Pinned')).not.toBeInTheDocument();
    expect(screen.getByText('Daily planning')).toBeVisible();
  });

  it('remembers collapsed sections separately for each agent', async () => {
    await mount([task('one', 'Main workspace'), task('two', 'Other workspace', { agentId: 'other' })]);
    fireEvent.click(button('Recent chats'));
    expect(screen.queryByText('Main workspace')).not.toBeInTheDocument();
    await act(async () => {
      await useAgentStore.getState().setActiveAgent('other');
    });
    expect(button('Other workspace')).toBeVisible();
    await act(async () => {
      await useAgentStore.getState().setActiveAgent('main');
    });
    expect(button('Recent chats')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button('Recent chats'));
    expect(button('Main workspace')).toBeVisible();
  });

  it('filters recent chats by status and restores the list', async () => {
    await mount([task('one', 'First chat'), task('two', 'In progress', { status: 'running' })]);
    const menu = await openMenu(button(/filter recent chats/i));
    fireEvent.click(menu.getByText('Active'));
    expect(screen.queryByText('First chat')).not.toBeInTheDocument();
    expect(screen.getByText('In progress')).toBeVisible();
    const filteredMenu = await openMenu(button(/filter recent chats/i));
    fireEvent.click(filteredMenu.getByText('All chats'));
    expect(screen.getByText('First chat')).toBeVisible();
  });

  it('keeps recent chats in activity order when a previously quiet chat starts work', async () => {
    const now = Date.now();
    const older = task('older', 'An existing task', { createdAt: new Date(now - 3_600_000).toISOString() });
    const recent = task('recent', 'New discussion', { createdAt: new Date(now - 300_000).toISOString() });
    await mount([older, recent]);
    const titles = () =>
      screen.getAllByText(/^(An existing task|New discussion)$/).map((node) => node.textContent);
    expect(titles()).toEqual(['New discussion', 'An existing task']);
    act(() => useTaskStore.getState().updateTaskStatus('older', 'running'));
    expect(titles()).toEqual(['An existing task', 'New discussion']);
  });

  it('filters recent chats to messaging sessions', async () => {
    await mount([task('telegram_' + 'b'.repeat(64), 'Weekly report'), task('other', 'Regular chat')]);
    const menu = await openMenu(button(/filter recent chats/i));
    fireEvent.click(menu.getByText('Messaging'));
    expect(button('Weekly report')).toBeVisible();
    expect(screen.queryByText('Regular chat')).not.toBeInTheDocument();
  });

  it('shows only this agent’s visible Chat tasks, including messaging conversations', async () => {
    await mount([
      task('other', 'Another agent', { agentId: 'other' }),
      task('hidden', 'Hidden task', { hiddenFromHistory: true }),
      task('private', 'Private chat', { privacyMode: 'incognito' }),
      task('build', 'Build task', { buildMode: true }),
      task('telegram_' + 'a'.repeat(64), 'Morning briefing', {
        createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
      }),
    ]);
    for (const title of ['Another agent', 'Hidden task', 'Private chat', 'Build task']) {
      expect(screen.queryByText(title)).not.toBeInTheDocument();
    }
    expect(button('Morning briefing')).toBeVisible();
    expect(screen.getByText('8m')).toBeVisible();
  });

  it('shows live Inbox questions, opens their chat, and removes answered requests', async () => {
    await mount([task('one', 'Pending chat', { status: 'running' }), task('two', 'Done')]);
    act(() => {
      useAgentQuestionStore.getState().show(question('one'));
      useAgentQuestionStore.getState().show(question('other-agent'));
    });
    expect(button(/^inbox/i)).toHaveTextContent('1');
    fireEvent.click(button(/^inbox/i));
    const inbox = within(await screen.findByRole('dialog'));
    expect(inbox.queryByText('Done')).not.toBeInTheDocument();
    fireEvent.click(inbox.getByText('Pending chat'));
    expect(screen.getByTestId('route')).toHaveTextContent('/execution/one');
    act(() => useAgentQuestionStore.getState().close('agent-question:one'));
    expect(button(/^inbox/i)).not.toHaveTextContent(/\d/);
    fireEvent.click(button(/^inbox/i));
    expect(await screen.findByText(/all caught up/i)).toBeVisible();
  });

  it('counts unique pending tasks even if both a status and a permission point to the same task', async () => {
    const waiting = task('one', 'Review report', { status: 'waiting_permission' });
    useTaskStore.setState({ permissionRequest: { ...question('one'), type: 'file' } });
    await mount([waiting, task('two', 'Ordinary task')]);
    expect(button(/^inbox/i)).toHaveTextContent('1');
  });

  it('removes a permission-only Inbox badge when a decision is made', async () => {
    await mount([task('one', 'Review report', { status: 'running' })]);
    act(() => useTaskStore.getState().setPermissionRequest({ ...question('one'), type: 'file' }));
    expect(button(/^inbox/i)).toHaveTextContent('1');
    act(() => useTaskStore.getState().setPermissionRequest(null));
    expect(button(/^inbox/i)).not.toHaveTextContent(/\d/);
  });

  it('restores a collapsed sidebar and its previous width', async () => {
    localStorage.setItem('open-deskmate-chat-sidebar-width', '336');
    await mount([task('one', 'Trip planning')]);
    const sidebar = document.querySelector('.sidebar-modern');
    expect(sidebar).toHaveStyle({ width: '336px' });
    fireEvent.click(button(/collapse sidebar/i));
    expect(screen.queryByText('Trip planning')).not.toBeInTheDocument();
    fireEvent.click(button(/expand sidebar/i));
    expect(screen.getByText('Trip planning')).toBeVisible();
    expect(sidebar).toHaveStyle({ width: '336px' });
  });

  it('keeps the Build agent selector on one line and shows full details on focus', async () => {
    await mount([], '/build');
    const trigger = button('Switch agent or model');
    expect(trigger.closest('.build-agent-slot')).not.toBeNull();
    expect(trigger).toHaveClass('build-agent-trigger', 'h-7');
    expect(trigger.querySelector('.build-agent-name')).toHaveTextContent('Atlas');
    expect(trigger.querySelector('.build-agent-chevron')).not.toBeNull();
    expect(trigger).not.toHaveTextContent('OpenAI: GPT-4o');
    expect(trigger).not.toHaveAttribute('title');
    fireEvent.focus(trigger);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Atlas');
    expect(tooltip).toHaveTextContent('Workspace assistant');
    expect(tooltip).toHaveTextContent('OpenAI: GPT-4o');
    const menu = await openMenu(trigger);
    expect(menu.getByText('Model')).toBeVisible();
    expect(menu.getByText('Manage agents')).toBeVisible();
    fireEvent.click(menu.getByText('Nova'));
    await waitFor(() => expect(button('Switch agent or model')).toHaveTextContent('Nova'));
    expect(api.setActiveAgent).toHaveBeenCalledWith('other');
    expect(screen.getByTestId('route').textContent).toBe('/build');
  });

  it('puts Build controls in the operator and explorer without adding a separate rail or Chat shortcuts', async () => {
    await mount([task('one', 'Trip planning')], '/build');
    expect(document.querySelector('.sidebar-modern')).toBeNull();
    expect(button('Switch agent or model')).toHaveTextContent('Atlas');
    expect(screen.queryByText('Trip planning')).not.toBeInTheDocument();
    for (const name of [/^inbox/i, /new task/i, /search chats/i, /automations/i, /prompt library/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('sidebar-settings-button')).toBeVisible();
    expect(button('Help')).toBeVisible();
    expect(button('Theme')).toBeVisible();
    const tools = await openMenu(button('More tools'));
    for (const name of ['Subagents', 'Project Management', 'Search & Audit']) {
      expect(tools.getByRole('menuitem', { name })).toBeVisible();
    }
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(screen.getByTestId('route').textContent).toBe('/build');
  });
});
