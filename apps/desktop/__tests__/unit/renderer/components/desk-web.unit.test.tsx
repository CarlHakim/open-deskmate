// @vitest-environment jsdom
import { afterEach, beforeEach, beforeAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useAlerts } from '@/desk-web/sync';
import { useInstall } from '@/desk-web/browser-install';
import { WebError } from '@/desk-web/api';
import type { Alert, Pending } from '@/desk-web/web-state';
import { Desk } from '@/desk-web/Desk';
import { conversationWindowUrl } from '@/desk-web/conversation-window';
import { Schedules } from '@/desk-web/Panels';
import { webPermissions } from '@shared/types/desk-web';
import { editedPaths, mergePage, promptTransfer, restoreChat, type Chat, type Page } from '@/desk-web/web-state';
import type { WebCall, WebSession } from '@/desk-web/api';

vi.mock('@/desk-web/Tools', () => ({ Tools: () => <div>Project tools</div> }));
vi.mock('@/lib/accomplish', () => import('@/desk-web/answer-adapter'));
// Transform the rich renderer outside Testing Library's short DOM deadline.
// The browser smoke test still exercises the cold, lazy-loaded bundle.
beforeAll(async () => {
  await import('@/desk-web/Conversation');
});
const task: Chat = {
  id: 'public',
  prompt: 'Earlier question',
  createdAt: '2026-04-04',
  status: 'completed',
  agentId: 'desk',
  messages: [
    { id: 'question', type: 'user', content: 'Earlier question', timestamp: '2026-04-04' },
    { id: 'answer', type: 'assistant', content: 'Earlier **answer**', timestamp: '2026-04-04' },
  ],
};
const owner: WebSession = {
  deviceId: 'owner',
  name: 'Tablet',
  profile: 'Build',
  grants: ['history', 'chat', 'upload', 'build', 'edit', 'files', 'approve', 'increase'],
};
const catalog = {
  agents: [{ id: 'desk', name: 'Web agent' }],
  models: [],
  prompts: [],
  connectors: [],
  boards: [],
  schedules: [],
  projects: [{ id: 'calc', name: 'Calculator', agentId: 'desk' }],
  diskFree: 1e9,
  uptime: 60,
};
const base = {
  catalog,
  'scope.list': [],
  history: [task],
  folders: { folders: [], assignments: {} },
  draft: { text: '', version: 0 },
  read: { task, offset: 0 },
  'task.pending': { running: false, revision: 'v1', budget: null, subagents: [], requests: [] },
};
function app(extra: Record<string, unknown> = {}, session = owner) {
  const values: Record<string, unknown> = { ...base, ...extra };
  const request = vi.fn(async (op: string, _input?: Record<string, unknown>) => {
    if (op === 'saveDraft') {
      values.draft = { text: _input?.text, version: Number(_input?.version) + 1 };
      return values.draft;
    }
    const value = values[op];
    if (value instanceof Error) throw value;
    return value;
  });
  const element = (revision: number, online = true, agentRevision = 0) => (
    <Desk
      session={session}
      call={request as WebCall}
      revision={revision}
      agentRevision={agentRevision}
      online={online}
      logout={vi.fn()}
    />
  );
  const { rerender } = render(element(0));
  return {
    request,
    values,
    refresh: (rev: number, online = true, agents = 0) => rerender(element(rev, online, agents)),
  };
}
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
const initialUrl = window.location.href;
afterEach(() => {
  cleanup();
  if (window.location.href !== initialUrl) window.history.replaceState(null, '', initialUrl);
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const scenicCatalog = {
  ...catalog,
  agents: [
    { ...catalog.agents[0], chatBackgroundId: 'cloud-automation-sky' },
    { id: 'second', name: 'Designer', chatBackgroundId: 'graphite-workspace' },
  ],
};
const chatImage = () => document.querySelector<HTMLElement>('.od-chat')?.style.getPropertyValue('--od-chat-image');

async function selectDesigner() {
  const selector = screen.getByRole('combobox', { name: 'Select agent' });
  await waitFor(() => expect(selector).toHaveTextContent('Web agent'));
  fireEvent.click(selector);
  fireEvent.click(await screen.findByRole('option', { name: 'Designer' }));
  expect(selector).toHaveTextContent('Designer');
}

async function openBuildChat(title: string) {
  fireEvent.click(within(screen.getByLabelText('Workspace mode')).getByText('Build'));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  const picker = within(screen.getByRole('dialog', { name: 'Build history' }));
  fireEvent.click(await picker.findByText(title));
}

it('follows the selected desktop background in Chat and leaves the Build operator plain', async () => {
  app({ catalog: scenicCatalog });
  await waitFor(() => expect(chatImage()).toContain('cloud-automation-sky'));
  await selectDesigner();
  await waitFor(() => expect(chatImage()).toContain('graphite-workspace'));
  const modes = within(screen.getByLabelText('Workspace mode'));
  fireEvent.click(modes.getByRole('button', { name: /Build/ }));
  expect(screen.getByRole('region', { name: 'AI Build Operator' })).toBeInTheDocument();
  expect(chatImage()).toBe('');
  fireEvent.click(modes.getByRole('button', { name: /Chat/ }));
  expect(chatImage()).toContain('graphite-workspace');
});

it('remembers hiding backgrounds for this paired device only, across agents and reloads', async () => {
  const options = { catalog: scenicCatalog };
  app(options);
  await waitFor(() => expect(chatImage()).toContain('cloud-automation-sky'));
  fireEvent.click(document.querySelector('.od-header-prefs')!);
  const toggle = await screen.findByRole('checkbox', { name: /Show chat background/ });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(chatImage()).toBe('');
  expect(localStorage.getItem('odm.web.owner.chat-background')).toBe('false');
  cleanup();
  app(options);
  await selectDesigner();
  expect(chatImage()).toBe('');
  cleanup();
  app(options);
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Select agent' })).toHaveTextContent('Designer')
  );
  expect(chatImage()).toBe('');
  cleanup();
  app(options, { ...owner, deviceId: 'other' });
  await waitFor(() => expect(chatImage()).toContain('cloud-automation-sky'));
});

it('refreshes agent appearance on desktop changes, skips task-only updates and ignores unknown image URLs', async () => {
  const { values, request, refresh } = app();
  await screen.findByText('Earlier question');
  const catalogReads = () => request.mock.calls.filter(([op]) => op === 'catalog').length;
  const reads = catalogReads();
  refresh(1);
  expect(catalogReads()).toBe(reads);
  values.catalog = scenicCatalog;
  refresh(2, true, 1);
  await waitFor(() => expect(chatImage()).toContain('cloud-automation-sky'));
  values.catalog = {
    ...catalog,
    agents: [{ ...catalog.agents[0], chatBackgroundId: 'https://example.org/bg.jpg' }],
  };
  refresh(3, true, 2);
  await waitFor(() => expect(chatImage()).toBe(''));
  expect(screen.getByText('Earlier question')).toBeInTheDocument();
});

it('previews the Chat starter, fills all variables and appends it to the existing draft without sending', async () => {
  const { request } = app();
  await screen.findByText('Earlier question');
  const composer = screen.getByLabelText('Chat prompt');
  fireEvent.change(composer, { target: { value: 'Compare two plans.' } });
  fireEvent.click(screen.getByLabelText('All actions'));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.queryByText('Run tests')).toBeNull();
  fireEvent.click(modal.getByText('Compare costs'));
  const insert = modal.getByText('Add to prompt');
  expect(insert).toBeDisabled();
  for (const [label, value] of [
    ['Items or services', 'Hosting'],
    ['Currency', 'GBP'],
    ['Budget', '40'],
  ]) {
    fireEvent.change(modal.getByLabelText(label), { target: { value } });
  }
  expect(modal.getByText(/Compare costs for Hosting in GBP/)).toBeInTheDocument();
  fireEvent.click(insert);
  expect((composer as HTMLTextAreaElement).value).toContain(
    'Compare two plans.\n\nCompare costs for Hosting in GBP. My budget is 40.'
  );
  expect(request.mock.calls.some(([op]) => op === 'task.start')).toBe(false);
});

it('navigates slash suggestions with the keyboard, lets Escape preserve literal text and expands saved fields once', async () => {
  const { request } = app({
    catalog: {
      ...catalog,
      prompts: [
        {
          id: 'todo',
          title: 'Weekly recap',
          text: 'Write {{Topic}} and tag {{Topic}} in <title>. Keep {{constructor}}.',
        },
      ],
    },
  });
  await screen.findByText('Earlier question');
  const input = screen.getByLabelText('Chat prompt');
  fireEvent.change(input, { target: { value: '/' } });
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(within(screen.getByRole('listbox')).getByRole('option', { selected: true })).toHaveTextContent('/recipe');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(input).toHaveValue('/');
  fireEvent.change(input, { target: { value: '/prompt weekly' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  fireEvent.keyDown(input, { key: 'Enter' });
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getAllByLabelText('Topic')).toHaveLength(1);
  fireEvent.change(modal.getByLabelText('Topic'), { target: { value: 'bugs' } });
  fireEvent.change(modal.getByLabelText('constructor'), { target: { value: 'HTML' } });
  fireEvent.click(modal.getByText('Add to prompt'));
  expect(input).toHaveValue('Write bugs and tag bugs in <title>. Keep HTML.');
  expect(request.mock.calls.some(([op]) => op === 'task.start' || op === 'savePrompt')).toBe(false);
});

it('searches and filters the desktop recipe collection, then inserts without altering the PC library', async () => {
  const { request } = app();
  await screen.findByText('Earlier question');
  fireEvent.click(screen.getByLabelText('Prompts and recipes'));
  const modal = within(screen.getByRole('dialog'));
  fireEvent.click(modal.getByText('Recipes'));
  expect(modal.getByText('Fix failing checks')).toBeInTheDocument();
  fireEvent.change(modal.getByLabelText('Recipe category'), { target: { value: 'Research' } });
  expect(modal.queryByText('Fix failing checks')).toBeNull();
  fireEvent.change(modal.getByLabelText('Search recipes'), { target: { value: 'sources' } });
  fireEvent.click(modal.getByText('Research and answer'));
  fireEvent.change(modal.getByLabelText('question'), { target: { value: 'Which trains run on Sunday?' } });
  fireEvent.click(modal.getByText('Add to prompt'));
  expect((screen.getByLabelText('Chat prompt') as HTMLTextAreaElement).value).toContain(
    'Which trains run on Sunday?'
  );
  expect(request.mock.calls.some(([op]) => op === 'task.start' || op === 'savePrompt')).toBe(false);
});

it('offers local Build shortcuts without requiring Chat or exposing saved prompts to a Build-only device', async () => {
  const build = { ...task, buildMode: true, projectId: 'calc' };
  const { request } = app(
    {
      history: [build],
      read: { task: build, offset: 0, projectId: 'calc' },
      catalog: { ...catalog, prompts: [{ id: 'saved', title: 'Private template', text: 'Private data' }] },
    },
    { ...owner, grants: ['build', 'files'] }
  );
  await openBuildChat('Earlier question');
  await screen.findByText('answer');
  const input = screen.getByLabelText('Build prompt');
  fireEvent.change(input, { target: { value: '/' } });
  const picker = within(screen.getByRole('listbox'));
  expect(picker.queryByText('/prompt')).toBeNull();
  expect(picker.queryByText('/compare')).toBeNull();
  fireEvent.click(picker.getByText('/tests'));
  fireEvent.click(screen.getByText('Add to prompt'));
  expect((input as HTMLTextAreaElement).value).toMatch(/^Run the relevant existing tests/);
  fireEvent.click(screen.getByLabelText('Prompts and recipes'));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getByText('Find a bug')).toBeInTheDocument();
  expect(modal.queryByText('Private template')).toBeNull();
  expect(modal.queryByText('Saved prompts')).toBeNull();
  expect(request.mock.calls.some(([op]) => ['task.start', 'task.continue', 'saveDraft'].includes(op))).toBe(false);
});

it('does not expose quick actions to monitors or offer personal shortcuts in an Incognito draft', async () => {
  const { request } = app({
    catalog: { ...catalog, prompts: [{ id: 'saved', title: 'Personal', text: 'Private data' }] },
  });
  await screen.findByText('Earlier question');
  fireEvent.click(screen.getByLabelText('Incognito'));
  const input = screen.getByLabelText('Chat prompt');
  fireEvent.change(input, { target: { value: '/prompt' } });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(request.mock.calls.some(([op]) => op === 'saveDraft')).toBe(false);
  cleanup();
  app({}, { ...owner, profile: 'Monitor', grants: [] });
  await screen.findByText('Earlier question');
  expect(screen.queryByLabelText('All actions')).toBeNull();
});

it('preserves the visible task and an editable draft across a transient failed read but clears denied content', async () => {
  const { values, request, refresh } = app();
  fireEvent.click(await screen.findByText('Earlier question'));
  await screen.findByText('answer');
  const prompt = screen.getByLabelText('Chat prompt');
  fireEvent.change(prompt, { target: { value: 'Before moving' } });
  values.read = new WebError(0, 'Phone disconnected');
  refresh(1);
  await screen.findByText('Phone disconnected');
  refresh(2, false);
  expect(prompt).not.toHaveAttribute('readonly');
  expect(screen.getByText('answer')).toBeInTheDocument();
  fireEvent.change(prompt, { target: { value: 'Offline edit' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  values.read = base.read;
  refresh(3);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
  expect(prompt).toHaveValue('Offline edit');
  expect(request.mock.calls.some(([op]) => op === 'task.continue')).toBe(false);
  values.read = new WebError(403, 'Access removed');
  refresh(4);
  await waitFor(() => expect(screen.queryByText('answer')).toBeNull());
  expect(prompt).toHaveAttribute('readonly');
});

it('offers a saved photo after camera cancellation and blocks a late file selection when disconnected', async () => {
  const { request, refresh } = app();
  await screen.findByText('Earlier question');
  const prompt = screen.getByLabelText('Chat prompt');
  fireEvent.change(prompt, { target: { value: 'My draft' } });
  fireEvent.click(screen.getByLabelText('Add attachments and prompts'));
  fireEvent.click(screen.getByText('Photo'));
  const camera = screen.getByLabelText('Take a photo');
  fireEvent.change(camera, { target: { files: [] } });
  expect(screen.getByText(/No camera access/)).toBeInTheDocument();
  expect(screen.getByText('Upload files')).toBeEnabled();
  refresh(1, false);
  fireEvent.change(camera, { target: { files: [new File(['test'], 'photo.png')] } });
  expect(screen.getByText(/This file was not attached/)).toBeInTheDocument();
  expect(prompt).toHaveValue('My draft');
  expect(request.mock.calls.some(([op]) => op === 'upload')).toBe(false);
});

it('filters stopped tasks separately from completed work and omits archived and private attention badges', async () => {
  app({
    history: [
      task,
      { ...task, id: 'cancelled', prompt: 'Stopped task', status: 'cancelled' },
      { ...task, id: 'paused', prompt: 'Paused task', status: 'interrupted' },
      { ...task, id: 'archived', prompt: 'Archived task', status: 'failed', archived: true },
      { ...task, id: 'private', prompt: 'Private task', status: 'failed', privacyMode: 'incognito' },
    ],
  });
  await screen.findByText('Stopped task');
  expect(screen.getByText('Inbox').querySelector('.od-count')).toBeNull();
  const filter = screen.getByLabelText('Filter conversations');
  fireEvent.change(filter, { target: { value: 'stopped' } });
  expect(screen.getByText('Stopped task')).toBeInTheDocument();
  expect(screen.getByText('Paused task')).toBeInTheDocument();
  expect(screen.queryByText('Earlier question')).toBeNull();
  fireEvent.change(filter, { target: { value: 'done' } });
  expect(screen.getByText('Earlier question')).toBeInTheDocument();
  expect(screen.queryByText('Paused task')).toBeNull();
  fireEvent.change(filter, { target: { value: 'issues' } });
  expect(screen.getByText('Paused task')).toBeInTheDocument();
  expect(screen.queryByText('Private task')).toBeNull();
  expect(screen.queryByText('Archived task')).toBeNull();
});

it('counts one pending item per live chat across both modes and offers historical failures separately', async () => {
  const approval = { ...task, id: 'approval', status: 'waiting_permission', prompt: 'Approve changes' };
  const question = {
    ...task,
    id: 'question',
    prompt: 'Pick a colour',
    buildMode: true,
    status: 'running',
    pendingAlerts: [{ kind: 'question', key: 'one' }, { kind: 'question', key: 'two' }],
  };
  const { request } = app({
    history: [
      task,
      question,
      approval,
      { ...question, id: 'old', status: 'interrupted', prompt: 'Old request' },
      { ...question, id: 'failed', status: 'failed', prompt: 'Failed request' },
      { ...approval, id: 'resolved', pendingAlerts: [], prompt: 'Resolved request' },
      { ...approval, id: 'private', privacyMode: 'incognito' },
      { ...approval, id: 'foreign', agentId: 'other' },
      { ...approval, id: 'archived', archived: true },
    ],
  });
  await screen.findByText('Approve changes');
  const button = screen.getByRole('button', { name: /Inbox · 2 waiting/ });
  expect(button.querySelector('.od-count')).toHaveTextContent('2');
  fireEvent.click(button);
  const inbox = within(screen.getByRole('dialog', { name: 'Inbox' }));
  const filter = inbox.getByLabelText('Filter conversations');
  expect(filter).toHaveValue('pending');
  expect(inbox.getByText('Pick a colour')).toBeInTheDocument();
  expect(inbox.getByText(/Question from agent/)).toBeInTheDocument();
  expect(inbox.getByText(/Approval requested/)).toBeInTheDocument();
  expect(inbox.queryByText('Earlier question')).toBeNull();
  expect(inbox.queryByText('Failed request')).toBeNull();
  expect(inbox.queryByText('Old request')).toBeNull();
  expect(inbox.queryByText('Resolved request')).toBeNull();
  fireEvent.change(filter, { target: { value: 'issues' } });
  expect(inbox.getByText('Failed request')).toBeInTheDocument();
  expect(inbox.getByText('Old request')).toBeInTheDocument();
  expect(inbox.queryByText('Approve changes')).toBeNull();
  fireEvent.change(filter, { target: { value: 'all' } });
  expect(inbox.getByText('Earlier question')).toBeInTheDocument();
  expect(request.mock.calls.some(([op]) => ['read', 'task.pending'].includes(op))).toBe(false);
});

it('clears a stale waiting badge when the open chat confirms no requests remain', async () => {
  const waiting = { ...task, status: 'waiting_permission' };
  app({ history: [waiting], read: { task: waiting, offset: 0 } });
  const row = await screen.findByText('Earlier question');
  expect(screen.getByText('Inbox').querySelector('.od-count')).toHaveTextContent('1');
  fireEvent.click(row);
  await screen.findByText('answer');
  expect(screen.getByText('Inbox').querySelector('.od-count')).toBeNull();
});

it('keeps Build rows out of Chat recents, folders, status filters and message results for the current agent', async () => {
  const projectChat = { ...task, projectId: 'calc', pinned: true };
  const build = { ...projectChat, id: 'build', prompt: 'Build buttons', buildMode: true };
  const other = { ...task, id: 'designer', agentId: 'second', prompt: 'Designer notes' };
  localStorage.setItem('odm.web.owner.last', other.id);
  const { request } = app({
    catalog: scenicCatalog,
    history: [
      projectChat,
      build,
      other,
      { ...build, id: 'old', archived: true, prompt: 'Archived build' },
      { ...task, id: 'old-chat', archived: true, prompt: 'Archived chat' },
    ],
    folders: {
      folders: [{ id: 'work', name: 'Work', icon: 'Folder', version: '1' }],
      assignments: { public: 'work', build: 'work' },
    },
    // Older hosts may still return snippets from both modes.
    search: {
      results: [
        { taskId: build.id, snippet: 'Found in Build' },
        { taskId: projectChat.id, snippet: 'Found in Chat' },
      ],
    },
  });
  await screen.findByText('Earlier question');
  expect(screen.queryByText('Designer notes')).toBeNull();
  const filter = screen.getByLabelText('Filter conversations');
  expect(within(filter).queryByRole('option', { name: 'Build Mode' })).toBeNull();
  for (const value of ['all', 'pinned', 'done', 'folder:work']) {
    fireEvent.change(filter, { target: { value } });
    expect(screen.getByText('Earlier question')).toBeInTheDocument();
    expect(screen.queryByText('Build buttons')).toBeNull();
  }
  fireEvent.change(filter, { target: { value: 'archived' } });
  expect(screen.getByText('Archived chat')).toBeInTheDocument();
  expect(screen.queryByText('Archived build')).toBeNull();
  fireEvent.change(filter, { target: { value: 'all' } });
  fireEvent.change(screen.getByLabelText('Search conversations'), { target: { value: 'Found' } });
  fireEvent.click(screen.getByText('Search inside messages'));
  await screen.findByText('Found in Chat');
  expect(screen.queryByText('Found in Build')).toBeNull();
  expect(request).toHaveBeenCalledWith('search', expect.objectContaining({ mode: 'chat', agentId: 'desk' }));
  await selectDesigner();
  await screen.findByText('Designer notes');
  expect(screen.queryByText('Earlier question')).toBeNull();
  expect(screen.getByLabelText('Search conversations')).toHaveValue('');
  expect(request.mock.calls.some(([op]) => op === 'read')).toBe(false);
});

it('keeps Inbox shared while the conversation picker follows the active mode without fetching messages', async () => {
  const build = { ...task, id: 'build', prompt: 'Check the totals', buildMode: true, status: 'failed' };
  const { request } = app({ history: [task, build] });
  await screen.findByText('Earlier question');
  expect(screen.getByText('Inbox').querySelector('.od-count')).toBeNull();
  fireEvent.click(screen.getByText('Inbox'));
  const inbox = within(screen.getByRole('dialog', { name: 'Inbox' }));
  expect(inbox.getByText('No pending questions or approvals.')).toBeInTheDocument();
  expect(inbox.getByText('Earlier question')).toBeInTheDocument();
  expect(inbox.getByText('Check the totals')).toBeInTheDocument();
  fireEvent.change(inbox.getByLabelText('Filter conversations'), { target: { value: 'build' } });
  expect(inbox.queryByText('Earlier question')).toBeNull();
  expect(inbox.getByText('Check the totals')).toBeInTheDocument();
  fireEvent.click(inbox.getByRole('button', { name: 'Close dialog' }));
  for (const mode of ['Build', 'Chat']) {
    fireEvent.click(within(screen.getByLabelText('Workspace mode')).getByText(mode));
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const picker = within(screen.getByRole('dialog', { name: 'Conversations' }));
    expect(picker.getByText(mode === 'Chat' ? 'Earlier question' : 'Check the totals')).toBeInTheDocument();
    expect(picker.queryByText(mode === 'Chat' ? 'Check the totals' : 'Earlier question')).toBeNull();
    fireEvent.click(picker.getByRole('button', { name: 'Close dialog' }));
  }
  expect(request.mock.calls.some(([op]) => ['search', 'read'].includes(op))).toBe(false);
});

it('opens an authorized Chat link only after resolving its agent, leaving the original window’s selection intact', async () => {
  const linked = { ...task, agentId: 'second', id: 'chat / A?x&y=+#' };
  const href = conversationWindowUrl(linked.agentId, linked.id);
  const url = new URL(href, window.location.origin);
  expect(url.origin).toBe(window.location.origin);
  expect(url.pathname).toBe('/web/');
  expect(url.search).toBe('');
  expect(new URLSearchParams(url.hash.slice('#chat?'.length)).get('task')).toBe(linked.id);
  window.history.replaceState(null, '', href);
  localStorage.setItem('odm.web.owner.agent', 'desk');
  localStorage.setItem('odm.web.owner.last', task.id);
  const { request } = app({
    catalog: scenicCatalog,
    history: [task, { ...linked, messages: [] }],
    read: { task: linked, offset: 0 },
  });
  await screen.findByText('answer');
  expect(screen.getByRole('combobox', { name: 'Select agent' })).toHaveTextContent('Designer');
  expect(request.mock.calls.filter(([op]) => op === 'history' || op === 'read')).toEqual([
    ['history', { agentId: linked.agentId }],
    ['read', { taskId: linked.id }],
  ]);
  expect(request.mock.calls.some(([op]) => ['task.start', 'task.continue', 'saveDraft'].includes(op))).toBe(false);
  expect(window.location.hash).toBe(url.hash);
  fireEvent.click(screen.getByText('New chat'));
  expect(window.location.hash).toBe('');
  expect(localStorage.getItem('odm.web.owner.last')).toBe(task.id);
  expect(localStorage.getItem('odm.web.owner.agent')).toBe('desk');
});

it.each([
  ['unknown agent', conversationWindowUrl('missing', task.id)],
  ['missing task', conversationWindowUrl('desk', 'missing')],
  ['foreign task', conversationWindowUrl('desk', 'foreign')],
  ['Build chat', conversationWindowUrl('desk', 'build')],
  ['private chat', conversationWindowUrl('desk', 'private')],
  ['hidden chat', conversationWindowUrl('desk', 'hidden')],
  ['child task', conversationWindowUrl('desk', 'child')],
  ['malformed link', '/web/#chat?agent=desk&task=public&task=another'],
])('does not open a linked %s or fall back to saved history', async (_, href) => {
  window.history.replaceState(null, '', href);
  localStorage.setItem('odm.web.owner.last', task.id);
  const { request } = app({
    history: [
      task,
      { ...task, id: 'foreign', agentId: 'another' },
      { ...task, id: 'build', buildMode: true },
      { ...task, id: 'private', privacyMode: 'incognito' },
      { ...task, id: 'hidden', hiddenFromHistory: true },
      { ...task, id: 'child', parentTaskId: task.id },
    ],
  });
  await screen.findByText(/This conversation is unavailable/);
  expect(window.location.hash).toBe('');
  expect(request.mock.calls.some(([op]) => ['read', 'task.pending', 'draft', 'task.start'].includes(op))).toBe(false);
  if (href.includes('agent=missing') || href.includes('&task=another'))
    expect(request.mock.calls.some(([op]) => op === 'history')).toBe(false);
  expect(localStorage.getItem('odm.web.owner.last')).toBe(task.id);
});

it('restores a Build workspace without downloading the last chat, then continues only the chosen task', async () => {
  const build = { ...task, id: 'old', buildMode: true, projectId: 'calc', title: 'Update buttons', messages: [] };
  const other = { ...build, id: 'other', projectId: 'site', title: 'Add a sitemap' };
  localStorage.setItem('odm.web.owner.last', build.id);
  const { request } = app({
    catalog: { ...catalog, projects: [...catalog.projects, { id: 'site', agentId: 'desk', name: 'Website' }] },
    history: [
      task,
      build,
      other,
      { ...build, id: 'hidden', privacyMode: 'incognito', title: 'Private work' },
      { ...build, id: 'another', agentId: 'another', title: 'Other agent' },
      { ...build, id: 'archive', archived: true, title: 'Old buttons' },
    ],
    read: { task: { ...other, messages: task.messages }, offset: 0, projectId: 'site' },
    'task.continue': { taskId: other.id },
  });
  // Wait for the catalog and history responses to switch the initial Chat
  // screen to Build before computing accessible names across the whole desk.
  await screen.findByLabelText('Build prompt', {}, { timeout: 5000 });
  const opener = screen.getByRole('button', { name: 'Build history' });
  expect(opener).toHaveTextContent('Build history');
  fireEvent.click(opener);
  const picker = within(screen.getByRole('dialog', { name: 'Build history' }));
  expect(picker.getByText('Update buttons')).toBeInTheDocument();
  expect(picker.queryByText('Earlier question')).toBeNull();
  expect(picker.queryByText('Private work')).toBeNull();
  expect(picker.queryByText('Other agent')).toBeNull();
  expect(picker.queryByText('Old buttons')).toBeNull();
  fireEvent.click(picker.getByLabelText('Include archived'));
  expect(picker.getByText('Old buttons')).toBeInTheDocument();
  fireEvent.change(picker.getByLabelText('Filter Build chats by project'), { target: { value: 'site' } });
  expect(picker.queryByText('Update buttons')).toBeNull();
  fireEvent.change(picker.getByRole('searchbox'), { target: { value: 'website' } });
  expect(request.mock.calls.filter(([op]) => op === 'history')).toHaveLength(1);
  expect(request.mock.calls.some(([op]) => ['search', 'read', 'task.pending', 'draft', 'media'].includes(op))).toBe(
    false
  );
  fireEvent.click(picker.getByText('Add a sitemap'));
  await screen.findByText('answer');
  expect(request.mock.calls.filter(([op]) => op === 'read')).toEqual([['read', { taskId: other.id }]]);
  expect(request.mock.calls.some(([op]) => ['task.start', 'task.continue'].includes(op))).toBe(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.change(screen.getByLabelText('Build prompt'), { target: { value: 'Check the links' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
  expect(request).toHaveBeenCalledWith(
    'task.continue',
    expect.objectContaining({ taskId: other.id, projectId: 'site', prompt: 'Check the links', revision: 'v1' })
  );
});

it('opens a selected Build chat on a phone even if the last visit to that project ended in Preview', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: ['(max-width: 760px)', '(max-width: 1040px)'].includes(query),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  localStorage.setItem('odm.web.owner.studio.phone.calc', 'preview');
  const build = { ...task, buildMode: true, projectId: 'calc', title: 'Fix totals' };
  const { request } = app(
    { history: [{ ...build, messages: [] }], read: { task: build, offset: 0, projectId: 'calc' } },
    { ...owner, profile: 'Monitor', grants: ['preview'] }
  );
  await waitFor(() => expect(request).toHaveBeenCalledWith('history', { agentId: 'desk' }));
  expect(screen.queryByText('Fix totals')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Build\s*Mode/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Build history' }));
  const modal = within(screen.getByRole('dialog', { name: 'Build history' }));
  expect(request.mock.calls.some(([op]) => op === 'read')).toBe(false);
  fireEvent.click(await modal.findByText('Fix totals'));
  await screen.findByText('answer');
  expect(screen.getByRole('region', { name: 'AI Build Operator' })).not.toHaveAttribute('inert');
  expect(screen.getByLabelText('Build prompt')).toHaveAttribute('readonly');
  expect(request.mock.calls.some(([op]) => ['draft', 'task.start', 'task.continue'].includes(op))).toBe(false);
});

it('retains the browser install prompt during pairing and cannot consume the same offer twice', async () => {
  const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => {}),
  });
  window.dispatchEvent(offer);
  expect(offer.defaultPrevented).toBe(true);
  const { result } = renderHook(() => useInstall());
  const install = result.current!;
  await act(async () => {
    await install();
    await install();
  });
  expect(offer.prompt).toHaveBeenCalledOnce();
  expect(result.current).toBeUndefined();
});

it('sends opt-in, generic alerts without exposing private task details or repeating request IDs', async () => {
  const showNotification = vi.fn(async () => {});
  vi.stubGlobal(
    'Notification',
    class {
      static permission = 'granted';
    }
  );
  const old = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => ({ showNotification }) },
  });
  const pending: Pending = {
    ...base['task.pending'],
    requests: [
      { id: 'question', taskId: task.id, type: 'question', question: 'Personal detail', createdAt: task.createdAt },
    ],
  };
  try {
    const { rerender } = renderHook(
      ({ record, enabled }: { record: Chat; enabled: Alert[] }) => useAlerts([record], record, pending, enabled),
      { initialProps: { record: { ...task, privacyMode: 'incognito' } as Chat, enabled: ['question'] as Alert[] } }
    );
    expect(showNotification).not.toHaveBeenCalled();
    rerender({ record: task, enabled: ['question'] });
    await waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
    rerender({ record: { ...task }, enabled: ['question'] });
    rerender({ record: { ...task, status: 'failed' }, enabled: [] });
    await act(async () => {});
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(showNotification.mock.calls)).not.toMatch(/Personal detail|Earlier question|public/);
  } finally {
    if (old) Object.defineProperty(navigator, 'serviceWorker', old);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  }
});

it('requests compact pages and only downloads the selected message attachments on demand', async () => {
  localStorage.setItem('odm.web.owner.low', 'true');
  const answer = { ...task.messages[1], attachments: [{ type: 'json', data: '' }] };
  const { request, values } = app({
    read: { task: { ...task, messages: [task.messages[0], answer] }, offset: 1 },
    media: Error('Download interrupted'),
  });
  fireEvent.click(await screen.findByText('Earlier question'));
  const show = await screen.findByRole('button', { name: /Show attachments/ });
  expect(request).toHaveBeenCalledWith('read', { taskId: task.id, lowData: true });
  values.read = {
    task: { ...task, messages: [{ ...task.messages[0], id: 'first', content: 'Start of conversation' }] },
    offset: 0,
  };
  fireEvent.click(screen.getByText('Load earlier messages'));
  await screen.findByText('Start of conversation');
  expect(request).toHaveBeenCalledWith('read', { taskId: task.id, before: 1, lowData: true });
  expect(request.mock.calls.some(([op]) => op === 'media')).toBe(false);
  fireEvent.click(show);
  await screen.findByText('Download interrupted');
  values.media = [{ type: 'json', data: '{"deferred":true}' }];
  fireEvent.click(show);
  await screen.findByText('{"deferred":true}');
  expect(request).toHaveBeenCalledWith('media', { taskId: task.id, messageId: answer.id });
  expect(screen.queryByText('Download interrupted')).toBeNull();
  expect(JSON.stringify(localStorage)).not.toContain('deferred');
});

it('shows existing attachment bytes immediately in normal mode without an extra download', async () => {
  const answer = { ...task.messages[1], attachments: [{ type: 'json', data: '{"inline":true}' }] };
  const { request } = app({ read: { task: { ...task, messages: [task.messages[0], answer] }, offset: 0 } });
  fireEvent.click(await screen.findByText('Earlier question'));
  await screen.findByText('{"inline":true}');
  expect(request).toHaveBeenCalledWith('read', { taskId: task.id });
  expect(request.mock.calls.some(([op]) => op === 'media')).toBe(false);
});

it('restores authorised WebChat state without treating browser secrets as permission', () => {
  localStorage.setItem('odm_gateway_token', 'old');
  localStorage.setItem('odm_webchat_last_chat_state', JSON.stringify({ taskId: task.id, timestamp: 500 }));
  expect(restoreChat([task], '', 550)).toBe(task);
  expect(restoreChat([task], '', 61000)).toBeUndefined();
  expect(restoreChat([{ ...task, privacyMode: 'incognito' }], task.id, 550)).toBeUndefined();
  expect(restoreChat([], task.id, 550)).toBeUndefined();
  const saved = [{ id: 'a', title: 'Title', text: 'Desktop' }];
  expect(
    promptTransfer(JSON.stringify([...saved, { id: 'a', title: 'Title', content: 'Local edit' }]), saved)
  ).toEqual([{ id: 'a', title: 'Title', text: 'Local edit' }]);
});

it('preserves preceding pages and discards a stale tail on a reconnect gap', () => {
  const first: Page = { task, offset: 0 };
  const newer = {
    task: { ...task, messages: [task.messages[1], { ...task.messages[1], id: 'fresh' }] },
    offset: 1,
  };
  expect(mergePage(first, newer).task.messages.map((m) => m.id)).toEqual(['question', 'answer', 'fresh']);
  expect(mergePage(first, { ...newer, offset: 9 }).offset).toBe(9);
});

it('renders ordinary answers for a monitor without loading private history, sending messages or reading shared drafts', async () => {
  const { request } = app(
    { history: [task, { ...task, id: 'hidden', privacyMode: 'incognito', prompt: 'Private prompt' }] },
    { ...owner, profile: 'Monitor', grants: [] }
  );
  fireEvent.click(await screen.findByText('Earlier question'));
  expect(await screen.findByText('answer')).toBeInTheDocument();
  expect(screen.queryByText('Private prompt')).toBeNull();
  expect(screen.getByLabelText('Chat prompt')).toHaveAttribute('readonly');
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  expect(request.mock.calls.map(([op]) => op)).not.toContain('draft');
  expect(request.mock.calls.map(([op]) => op)).not.toContain('task.start');
});

it('keeps the complete prompt after a conflict and never resends it after reconnecting', async () => {
  const { request, refresh } = app({ 'task.continue': Error('Changed on a second screen') });
  fireEvent.click(await screen.findByText('Earlier question'));
  await screen.findByText('answer');
  const prompt = 'a'.repeat(9010) + '\nEnd of the request';
  const input = screen.getByLabelText('Chat prompt');
  fireEvent.change(input, { target: { value: prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText('Changed on a second screen');
  expect(input).toHaveValue(prompt);
  expect(request).toHaveBeenCalledWith(
    'task.continue',
    expect.objectContaining({ taskId: 'public', revision: 'v1', prompt })
  );
  refresh(1, false);
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  refresh(2);
  await waitFor(() => expect(input).toHaveValue(prompt));
  expect(request.mock.calls.filter(([op]) => op === 'task.continue')).toHaveLength(1);
});

it('switches to an empty Incognito session and makes no shared draft requests from it', async () => {
  const secret = { ...task, id: 'private-id', privacyMode: 'incognito', prompt: 'Secret phrase' };
  const { request } = app({ 'task.start': { taskId: secret.id }, read: { task: secret, offset: 0 } });
  await screen.findByText('Earlier question');
  fireEvent.click(screen.getByLabelText('Incognito'));
  fireEvent.change(screen.getByLabelText('Chat prompt'), { target: { value: secret.prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'task.start',
      expect.objectContaining({ taskId: '', privacyMode: 'incognito', prompt: secret.prompt })
    )
  );
  await screen.findByText('answer');
  expect(JSON.stringify(localStorage)).not.toContain(secret.id);
  expect(JSON.stringify(localStorage)).not.toContain(secret.prompt);
  expect(request.mock.calls.filter(([op]) => op.toLowerCase().includes('draft'))).toHaveLength(0);
});

it('keeps the draft and prompts for a choice instead of silently spending on a different model', async () => {
  localStorage.setItem('odm.web.owner.desk.model', 'retired\nretired/model');
  const { request } = app();
  await screen.findByText('Model unavailable · choose another');
  const prompt = screen.getByLabelText('Chat prompt');
  fireEvent.change(prompt, { target: { value: 'Saved prompt' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText(/Your saved model is unavailable/);
  expect(prompt).toHaveValue('Saved prompt');
  expect(request.mock.calls.some(([op]) => op === 'task.start')).toBe(false);
  fireEvent.change(screen.getByLabelText('Model for new tasks'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'task.start',
      expect.objectContaining({ prompt: 'Saved prompt', model: undefined })
    )
  );
});

it('previews native image URLs without double encoding and lets the owner decline copying answer assets', async () => {
  const photo = 'data:image/webp;base64,AAAA';
  const { request } = app({
    read: {
      task: {
        ...task,
        messages: [{ ...task.messages[1], attachments: [{ type: 'image', label: 'Photo', data: photo }] }],
      },
      offset: 0,
    },
    newProject: {
      id: 'calc',
      name: 'Calculator',
      agentId: 'desk',
      prompt: 'Build the chart.',
      staged: 'opaque',
      stagedFiles: ['answer.md'],
    },
  });
  fireEvent.click(await screen.findByText('Earlier question'));
  expect(await screen.findByAltText('Photo')).toHaveAttribute('src', photo);
  fireEvent.click(await screen.findByLabelText('More answer actions'));
  fireEvent.click(screen.getByText('Build this project'));
  const box = screen.getByLabelText(/Include this answer/);
  expect(box).toBeChecked();
  fireEvent.click(box);
  fireEvent.change(screen.getByLabelText('New folder name'), { target: { value: 'Calculator' } });
  fireEvent.click(screen.getByText('Create and review'));
  await screen.findByText('Answer files · 1');
  expect(request).toHaveBeenCalledWith('newProject', expect.objectContaining({ includeAssets: false }));
  fireEvent.click(screen.getByLabelText('Remove answer files from this request'));
  expect(screen.queryByText('Answer files · 1')).toBeNull();
  expect(request.mock.calls.some(([op]) => op === 'task.start')).toBe(false);
});

it('stages an answer under the selected agent and waits for Run before submitting the editable Build draft', async () => {
  const { request } = app({
    newProject: { id: 'calc', name: 'Calculator', agentId: 'desk', prompt: 'Build the chart from source.' },
  });
  fireEvent.click(await screen.findByText('Earlier question'));
  fireEvent.click(await screen.findByLabelText('More answer actions'));
  fireEvent.click(screen.getByText('Build this project'));
  const modal = screen.getByRole('dialog');
  fireEvent.change(within(modal).getByLabelText('New folder name'), { target: { value: 'Calculator' } });
  fireEvent.click(within(modal).getByText('Create and review'));
  await waitFor(() => expect(screen.getByLabelText('Build prompt')).toHaveValue('Build the chart from source.'));
  expect(request).toHaveBeenCalledWith('newProject', {
    name: 'Calculator',
    agentId: 'desk',
    taskId: 'public',
    messageId: 'answer',
  });
  expect(request.mock.calls.some(([op]) => op === 'task.start')).toBe(false);
});

it('offers a single scoped answer to a running agent without allowing duplicate clicks', async () => {
  const { request } = app({
    'task.pending': {
      ...base['task.pending'],
      running: true,
      requests: [
        {
          id: 'ask',
          type: 'question',
          question: 'Choose a plan',
          options: [{ label: 'Option A' }, { label: 'Option B' }],
        },
      ],
    },
  });
  fireEvent.click(await screen.findByText('Earlier question'));
  fireEvent.click(await screen.findByText('Option A'));
  const action = screen.getByRole('button', { name: 'Answer' });
  fireEvent.click(action);
  fireEvent.click(action);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'task.approval',
      expect.objectContaining({
        taskId: 'public',
        revision: 'v1',
        requestId: 'ask',
        decision: 'allow',
        selectedOptions: ['Option A'],
      })
    )
  );
  expect(request.mock.calls.filter(([op]) => op === 'task.approval')).toHaveLength(1);
});

it('does not silently replace a divergent local draft with another device’s edit', async () => {
  const { values, refresh, request } = app();
  fireEvent.click(await screen.findByText('Earlier question'));
  await screen.findByText('answer');
  const input = screen.getByLabelText('Chat prompt');
  fireEvent.change(input, { target: { value: 'Phone draft' } });
  values.draft = { text: 'Tablet draft', version: 3 };
  refresh(1);
  fireEvent.click(await screen.findByText(/Another device edited/));
  expect(input).toHaveValue('Phone draft');
  expect(screen.getByText('Tablet draft')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  fireEvent.click(screen.getByText('Use other draft'));
  expect(input).toHaveValue('Tablet draft');
  expect(request.mock.calls.some(([op]) => op === 'task.continue')).toBe(false);
});

it('resumes a paused allowance only on explicit request with the original project and version', async () => {
  const build = { ...task, buildMode: true, projectId: 'calc', status: 'interrupted' };
  const { request } = app({
    history: [build],
    read: { task: build, offset: 0, projectId: 'calc' },
    'task.pending': {
      ...base['task.pending'],
      budget: { limit: 50000, remaining: 100, used: 49900, reserved: 0, paused: true, nextRequest: 16000 },
    },
  });
  await openBuildChat('Earlier question');
  fireEvent.click(await screen.findByText(/Build paused/));
  expect(screen.queryByLabelText('Unlimited for this task')).toBeNull();
  fireEvent.change(screen.getByLabelText('Task limit in tokens'), { target: { value: '75000' } });
  fireEvent.click(screen.getByText('Increase and resume'));
  expect(request).toHaveBeenCalledWith('task.budget', {
    taskId: 'public',
    projectId: 'calc',
    limit: 75000,
    resume: true,
    revision: 'v1',
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(request.mock.calls.filter(([op]) => ['task.start', 'task.continue'].includes(op))).toHaveLength(0);
});

it('binds a result review to its original task and stages changes without restarting work', async () => {
  const build = {
    ...task,
    buildMode: true,
    projectId: 'calc',
    status: 'interrupted',
    result: {
      status: 'interrupted',
      buildReview: { id: 'check-1', status: 'pending', criterion: 'All labels readable' },
    },
  };
  const { request } = app({ history: [build], read: { task: build, offset: 0, projectId: 'calc' } });
  await openBuildChat('Earlier question');
  fireEvent.change(await screen.findByLabelText('Review feedback'), {
    target: { value: 'Increase the legend size' },
  });
  fireEvent.click(screen.getByText('Request changes'));
  expect(request).toHaveBeenCalledWith(
    'task.review',
    expect.objectContaining({
      taskId: 'public',
      projectId: 'calc',
      revision: 'v1',
      reviewId: 'check-1',
      feedback: 'Increase the legend size',
      accept: false,
    })
  );
  await waitFor(() =>
    expect((screen.getByLabelText('Build prompt') as HTMLTextAreaElement).value).toContain(
      'Increase the legend size'
    )
  );
  expect(request.mock.calls.filter(([op]) => op === 'task.continue')).toHaveLength(0);
});

it('only counts successful edited files in the latest turn, including correlated tool results', () => {
  const edit = {
    ...task.messages[0],
    type: 'tool' as const,
    toolName: 'edit',
    toolInput: { filePath: 'work.ts' },
    toolExecution: { status: 'started' as const, callId: '1' },
  };
  const done = {
    ...edit,
    toolName: 'tool_result',
    toolInput: undefined,
    toolExecution: { status: 'completed' as const, callId: '1' },
  };
  expect(editedPaths([edit, done, done])).toEqual(['work.ts']);
  expect(editedPaths([edit, done, task.messages[0], edit])).toEqual([]);
});

it('requires full desktop permissions and confirmation before requesting scheduled work', async () => {
  const request = vi.fn(async () => true);
  const props = {
    catalog: { ...catalog, schedules: [{ id: 'one', name: 'Morning', enabled: false }] },
    session: owner,
    call: request as WebCall,
    refresh: vi.fn(),
    fail: vi.fn(),
    note: vi.fn(),
    online: true,
  };
  const ui = render(<Schedules {...props} />);
  expect(screen.queryByText('Run now')).toBeNull();
  ui.rerender(
    <Schedules {...props} session={{ ...owner, profile: 'Trusted', grants: Object.keys(webPermissions) }} />
  );
  fireEvent.click(screen.getByText(/Schedules ·/));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByText('Run now'));
  expect(request).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText('Run now'));
  expect(request).toHaveBeenCalledWith('schedule.run', expect.objectContaining({ id: 'one', confirm: true }));
  await screen.findByText('Run requested on the PC.');
});

it('retains the selected automatic ceiling through folder selection and shows it before approval', async () => {
  const proposal = { change: 'Simplify toolbar', files: ['app.ts'], check: 'Run tests', inspected: ['app.ts'] };
  const { request } = app({ 'task.start': { plan: proposal } });
  await screen.findByText('Earlier question');
  fireEvent.click(within(screen.getByLabelText('Workspace mode')).getByText('Build'));
  fireEvent.click(screen.getByLabelText('Build task token allowance'));
  fireEvent.change(screen.getByLabelText('Limit mode'), { target: { value: 'auto' } });
  fireEvent.change(screen.getByLabelText('Task limit in tokens'), { target: { value: '300' } });
  fireEvent.change(screen.getByLabelText('Increase by'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Maximum in tokens'), { target: { value: '600' } });
  fireEvent.click(screen.getByText('Save allowance'));
  fireEvent.change(screen.getByLabelText('Build prompt'), { target: { value: 'Improve this app' } });
  fireEvent.click(screen.getByLabelText('Run'));
  fireEvent.click(await screen.findByText('Open in Build'));
  await waitFor(() => expect(screen.getByLabelText('Build prompt')).toHaveValue('Improve this app'));
  expect(request.mock.calls.some(([op]) => op === 'task.start')).toBe(false);
  fireEvent.click(screen.getByLabelText('Run'));
  await screen.findByText(/maximum of 600 tokens/);
  expect(request).toHaveBeenCalledWith(
    'task.start',
    expect.objectContaining({
      limit: { mode: 'auto', limit: 300, increment: 50, maximum: 600, notify: true, warnings: true },
    })
  );
});

it('carries a typed Build prompt through folder selection and requires an explicit plan decision', async () => {
  const proposal = { change: 'Simplify toolbar', files: ['app.ts'], check: 'Run tests', inspected: ['app.ts'] };
  const { request } = app({ 'task.start': { plan: proposal } });
  await screen.findByText('Earlier question');
  fireEvent.click(within(screen.getByLabelText('Workspace mode')).getByText('Build'));
  fireEvent.change(screen.getByLabelText('Build prompt'), { target: { value: 'Improve this app' } });
  fireEvent.click(screen.getByLabelText('Run'));
  fireEvent.click(await screen.findByText('Open in Build'));
  await waitFor(() => expect(screen.getByLabelText('Build prompt')).toHaveValue('Improve this app'));
  expect(request.mock.calls.some(([op]) => op === 'task.start')).toBe(false);
  fireEvent.click(screen.getByLabelText('Run'));
  const check = await screen.findByLabelText('How to verify');
  expect(check).toHaveValue('Run tests');
  expect(request.mock.calls.filter(([op]) => op === 'task.start')).toHaveLength(1);
  fireEvent.change(check, { target: { value: 'Run tests and typecheck' } });
  fireEvent.click(screen.getByText('Approve and run'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'task.start',
      expect.objectContaining({
        projectId: 'calc',
        prompt: 'Improve this app',
        approved: { change: proposal.change, check: 'Run tests and typecheck', files: ['app.ts'] },
      })
    )
  );
});

it('opens an authorised Chat workspace without starting a Build or leaking an unrelated project', async () => {
  const { request } = app({ 'task.start': { taskId: 'public' } });
  await screen.findByText('Earlier question');
  fireEvent.click(screen.getAllByText('Projects')[0]);
  fireEvent.click(screen.getByText('Use in Chat'));
  fireEvent.change(screen.getByLabelText('Chat prompt'), { target: { value: 'Explain this code' } });
  fireEvent.click(screen.getByLabelText('Send'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'task.start',
      expect.objectContaining({
        projectId: 'calc',
        buildMode: false,
        prompt: 'Explain this code',
      })
    )
  );
  await screen.findByText('answer');
});
