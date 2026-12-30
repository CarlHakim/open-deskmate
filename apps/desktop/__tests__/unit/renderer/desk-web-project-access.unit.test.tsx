// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Desk } from '@/desk-web/Desk';
import { BuildAccess } from '@/desk-web/ToolAccess';
import { Tools } from '@/desk-web/Tools';
import {
  webPermissions,
  webProfiles,
  type WebBuildView,
  type WebCall,
  type WebProject,
  type WebSession,
} from '@shared/types/desk-web';

vi.mock('@/lib/accomplish', () => import('@/desk-web/answer-adapter'));

const phone: WebSession = {
  deviceId: 'phone',
  profile: 'Build',
  name: 'Test phone',
  grants: [...webProfiles.Build],
};
const monitor: WebSession = { ...phone, profile: 'Monitor', grants: [] };
const project: WebProject = { id: 'one', name: 'Example project', agentId: 'main', workspace: false };
const git = {
  repository: true,
  branch: 'review',
  commit: 'aabbccdd0011',
  files: [{ path: 'example.ts', status: 'modified' }],
  truncated: true,
};
const checks = {
  checked: 5,
  parsed: 4,
  skipped: 2,
  truncated: true,
  issues: [{ path: 'test.ts', line: 7, problem: 'Syntax error' }],
};
function remote(projects: WebProject[] = [project]) {
  const replies: Record<string, unknown> = {
    catalog: {
      agents: [{ id: 'main', name: 'Fixture agent' }],
      projects,
      models: [],
      prompts: [],
      connectors: [],
      boards: [],
      schedules: [],
      diskFree: 1e9,
      uptime: 60,
      usage: { period: 'day', totalTokens: 0, cost: null, currency: 'USD' },
    },
    'scope.list': [],
    folders: { folders: [], assignments: {} },
    history: [],
    'tools.projectGit': git,
    'tools.projectChecks': checks,
    'tools.projectSummary': {
      packageName: 'example',
      previous: { status: 'failed', startedAt: '2026-04-04', checks: [{ kind: 'lint', status: 'failed' }] },
    },
    'tools.read': { text: 'Example source' },
    'tools.search': [{ name: 'button.ts', line: '99' }],
    'tools.tree': [{ name: 'src', folder: true }],
    'tools.runtime': { status: 'stopped' },
  };
  const request = vi.fn(async (op: string, _input?: Record<string, unknown>) => replies[op]);
  return {
    request,
    call: request as WebCall,
    operations: () =>
      request.mock.calls.map(([op]) => op).filter((op) => op.startsWith('tools.') || op.startsWith('task.')),
  };
}
beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function mobile(session = phone, projects = [project]) {
  const api = remote(projects);
  render(<Desk session={session} call={api.call} revision={0} online logout={vi.fn()} />);
  await waitFor(() => expect(screen.getByLabelText('Select agent')).toHaveTextContent('Fixture agent'));
  fireEvent.click(within(screen.getByLabelText('Workspace mode')).getByText('Build'));
  return api;
}
const dialog = () => within(screen.getByRole('dialog'));
const navigation = () => within(screen.getByLabelText('Mobile navigation'));
const panel = (view: WebBuildView, call: WebCall, grants = phone.grants) => (
  <Tools view={view} call={call} grants={grants} project="one" lowData={false} />
);

async function desktopProject(session = phone) {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const api = await mobile(session);
  fireEvent.click(screen.getByRole('button', { name: 'Choose a project' }));
  fireEvent.click(dialog().getByText('Open in Build'));
  await screen.findByLabelText('Project overview');
  return api;
}

it('opens an overview with bounded reads, then shows the scan separately from the last Windows check', async () => {
  const api = await desktopProject();
  const overview = within(screen.getByLabelText('Project overview'));
  await overview.findByText('review');
  await overview.findByText('example');
  await screen.findByText('src');
  expect(new Set(api.operations())).toEqual(
    new Set(['tools.projectSummary', 'tools.projectGit', 'tools.runtime', 'tools.tree'])
  );
  const dock = within(screen.getByLabelText('Developer panel'));
  fireEvent.click(dock.getByRole('button', { name: 'Checks' }));
  fireEvent.click(dock.getByText('Check project files'));
  await dock.findByText(/Partial scan/);
  fireEvent.click(dock.getByRole('button', { name: 'Problems' }));
  expect(dock.getByText('Last Windows check failed · lint')).toBeVisible();
  expect(dock.getByText(/test.ts/)).toBeVisible();
  fireEvent.click(dock.getByRole('button', { name: 'Maximise panel' }));
  expect(screen.getByRole('main')).toHaveClass('od-max-tool');
  fireEvent.click(dock.getByRole('button', { name: 'Restore panel' }));
  expect(screen.getByRole('main')).not.toHaveClass('od-max-tool');
  expect(api.operations().filter((op) => op === 'tools.projectChecks')).toHaveLength(1);
  expect(api.operations()).not.toContain('tools.runChecks');
});

it('keeps the editor accessible with only file access and makes locked controls explain their permissions', async () => {
  const api = await desktopProject({ ...phone, grants: ['files'] });
  await screen.findByText('src');
  const dock = within(screen.getByLabelText('Developer panel'));
  fireEvent.click(dock.getByRole('button', { name: /Git.*Locked/ }));
  expect(dialog().getByText('Git').closest('.od-access-item')).toHaveTextContent(/Needs .*Review project Git/);
  expect(api.operations()).toEqual(['tools.tree']);
});

it('retains the selected project after reopening, keeps layout on this device and does not restore unshared projects', async () => {
  await desktopProject();
  fireEvent.click(screen.getByRole('button', { name: 'Compact layout' }));
  fireEvent.keyDown(screen.getByLabelText('Resize explorer'), { key: 'ArrowRight' });
  expect(screen.getByLabelText('Resize explorer')).toHaveAttribute('aria-valuenow', '280');
  cleanup();
  const again = remote();
  render(<Desk session={phone} call={again.call} revision={0} online logout={vi.fn()} />);
  expect(await screen.findByLabelText('Resize explorer')).toHaveAttribute('aria-valuenow', '280');
  expect(screen.getByRole('main')).toHaveClass('od-dense');
  cleanup();
  const removed = remote([]);
  render(<Desk session={phone} call={removed.call} revision={0} online logout={vi.fn()} />);
  await waitFor(() => expect(removed.request.mock.calls.some(([op]) => op === 'history')).toBe(true));
  expect(screen.queryByLabelText('Project overview')).toBeNull();
  expect(removed.operations()).toEqual([]);
});

it('swipes between permitted phone panels without hijacking gestures inside inputs or starting a runtime', async () => {
  const api = await mobile({ ...phone, grants: ['files', 'inspect'] });
  fireEvent.click(screen.getByText('Tools'));
  fireEvent.click(dialog().getByRole('button', { name: 'Files' }));
  fireEvent.click(dialog().getByText('Open in Build'));
  await screen.findByText('src');
  const area = screen.getByLabelText('Development tools').closest('.od-workarea')!;
  const slide = (target: Element, x: number, to: number) => {
    fireEvent.touchStart(target, { touches: [{ clientX: x, clientY: 100 }] });
    fireEvent.touchEnd(target, { touches: [], changedTouches: [{ clientX: to, clientY: 102 }] });
  };
  slide(area.querySelector('input')!, 220, 70);
  expect(screen.getByText('src')).toBeVisible();
  slide(area, 220, 70);
  expect(await screen.findByText('Check project files')).toBeVisible();
  await waitFor(() => expect(api.operations()).toContain('tools.projectSummary'));
  slide(area, 70, 220);
  await screen.findByText('src');
  slide(area, 70, 220);
  expect(screen.queryByLabelText('Development tools')).toBeNull();
  expect(new Set(api.operations())).toEqual(new Set(['tools.tree', 'tools.projectSummary']));
});

it('rechecks access when a previously available tool is selected before a permission change', async () => {
  const api = remote();
  const props = { call: api.call, revision: 0, online: true, logout: vi.fn() };
  const { rerender } = render(<Desk session={phone} {...props} />);
  await waitFor(() => expect(screen.getByLabelText('Select agent')).toHaveTextContent('Fixture agent'));
  fireEvent.click(within(screen.getByLabelText('Workspace mode')).getByText('Build'));
  fireEvent.click(screen.getByText('Tools'));
  fireEvent.click(dialog().getByRole('button', { name: 'Git' }));
  rerender(<Desk session={{ ...phone, grants: ['files'] }} {...props} />);
  fireEvent.click(dialog().getByText('Open in Build'));
  expect(dialog().getByText('Git').closest('.od-access-item')).toHaveTextContent(/Needs .*Review project Git/);
  expect(api.operations()).not.toContain('tools.projectGit');
  expect(api.operations()).not.toContain('tools.git');
});

it('requests Git only on explicit refresh in low-data mode, even after reopening the overview', async () => {
  localStorage.setItem('odm.web.phone.low', 'true');
  const api = await desktopProject();
  await screen.findByText('example');
  expect(api.operations()).not.toContain('tools.projectGit');
  fireEvent.click(screen.getByLabelText('Refresh project overview'));
  await within(screen.getByLabelText('Project overview')).findByText('review');
  const views = within(screen.getByLabelText('Workspace views'));
  fireEvent.click(views.getByText('Editor'));
  fireEvent.click(views.getByText('Overview'));
  await waitFor(() => expect(api.operations().filter((op) => op === 'tools.projectSummary')).toHaveLength(3));
  expect(api.operations().filter((op) => op === 'tools.projectGit')).toHaveLength(1);
});

it('opens the requested Git review after selecting a shared folder on a phone', async () => {
  const api = await mobile();
  fireEvent.click(screen.getByText('Tools'));
  fireEvent.click(dialog().getByRole('button', { name: 'Git' }));
  expect(dialog().getByText(/Choose a project for Git/)).toBeVisible();
  expect(dialog().queryByText('New Build project')).toBeNull();
  expect(dialog().getByText(/parent workspace/)).toBeVisible();
  expect(api.operations()).toEqual([]);
  fireEvent.click(dialog().getByText('Open in Build'));
  expect(await screen.findByText(/modified · example.ts/)).toBeVisible();
  expect(screen.getByText(/Partial review/)).toBeVisible();
  expect(api.request).toHaveBeenCalledWith('tools.projectGit', { project: 'one' });
  expect(screen.getByLabelText('Git')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('Commit')).toBeNull();
  fireEvent.click(within(screen.getByLabelText('Project tools')).getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(api.operations()).toEqual(['tools.projectGit', 'tools.projectGit']));
  fireEvent.click(screen.getByLabelText(/Harness Lab.*Locked/));
  expect(dialog().getByText('Needs · ' + webPermissions.lab)).toBeVisible();
  expect(dialog().getByText(/Settings → OpenDeskMate Web/)).toBeVisible();
  expect(api.operations()).toEqual(['tools.projectGit', 'tools.projectGit']);
});

it('shows how to share a project if the mobile preview has no authorised projects', async () => {
  const api = await mobile(phone, []);
  fireEvent.click(navigation().getByText('Preview'));
  expect(dialog().getByText(/Choose a project for Preview/)).toBeVisible();
  expect(dialog().getByText(/No projects shared/)).toBeVisible();
  expect(dialog().getByText(/Settings → OpenDeskMate Web/)).toBeVisible();
  expect(dialog().queryByText('New Build project')).toBeNull();
  expect(api.operations()).toEqual([]);
});

it('opens the mobile console with the same project and does not start a terminal', async () => {
  const api = await mobile();
  fireEvent.click(screen.getByText('Tools'));
  fireEvent.click(dialog().getByRole('button', { name: 'Project console' }));
  fireEvent.click(dialog().getByText('Open in Build'));
  expect(await screen.findByLabelText('Project command')).toBeVisible();
  expect(api.operations()).toEqual([]);
  fireEvent.click(screen.getByText('ls'));
  expect(await screen.findByText(/src\//)).toBeVisible();
  expect(api.request).toHaveBeenCalledWith('tools.tree', { project: 'one', path: '' });
  expect(api.operations()).toEqual(['tools.tree']);
  fireEvent.click(navigation().getByText('Chat'));
  expect(screen.queryByLabelText('Project command')).toBeNull();
  expect(screen.getByText('Example project')).toBeVisible();
});

it('lists project tools alongside the actual permissions in Settings with no PC control', async () => {
  const api = await mobile();
  fireEvent.click(navigation().getByText('More'));
  fireEvent.click(dialog().getByText('Device permissions'));
  expect(dialog().getByText('Test phone · Build')).toBeVisible();
  expect(dialog().getByText(webPermissions.inspect)).toBeVisible();
  expect(dialog().getByText('Project console')).toBeVisible();
  expect(dialog().getByText(/cannot run arbitrary commands/)).toBeVisible();
  expect(dialog().getByText('Needs · ' + webPermissions.lab)).toBeVisible();
  expect(dialog().queryByRole('button', { name: 'Git' })).toBeNull();
  expect(api.operations()).toEqual([]);
});

it('shows locked tools and the PC access path to a read-only phone', async () => {
  const api = await mobile(monitor);
  fireEvent.click(navigation().getByText('Preview'));
  expect(dialog().getByText('Test phone · Monitor')).toBeVisible();
  expect(dialog().getByText(/Sharing all projects alone/)).toBeVisible();
  expect(dialog().getByText('Needs · ' + webPermissions.preview)).toBeVisible();
  expect(dialog().queryByRole('button', { name: 'Preview' })).toBeNull();
  expect(dialog().queryByText('Open in Build')).toBeNull();
  expect(api.operations()).toEqual([]);
});

it('previews static HTML on the phone without runtime commands or scripts', async () => {
  const api = remote();
  render(panel('preview', api.call));
  await screen.findByText('stopped');
  fireEvent.click(screen.getByText('Preview an HTML file without starting the app'));
  api.request.mockResolvedValueOnce({
    text: '<h1>Local page</h1><script>window.danger=true</script><img src="https://invalid.invalid/pixel">',
  });
  fireEvent.click(screen.getByRole('button', { name: 'Preview HTML' }));
  const frame = await screen.findByTitle('Offline project preview', {}, { timeout: 5000 });
  expect(frame).toHaveAttribute('sandbox', '');
  expect(frame.getAttribute('srcdoc')).toContain('Local page');
  expect(frame.getAttribute('srcdoc')).not.toMatch(/window\.danger|invalid\.invalid/);
  expect(api.operations()).toContain('tools.read');
  expect(api.operations()).not.toContain('tools.start');
});

it('uses effective grants when custom permissions diverge from the Trusted profile', () => {
  const session: WebSession = { ...phone, profile: 'Trusted', grants: ['build', 'files', 'execute', 'trusted'] };
  const select = vi.fn();
  render(<BuildAccess session={session} selection="Example" choose={select} />);
  expect(screen.getByText(/cannot run arbitrary commands/)).toBeVisible();
  expect(screen.getByText(/Project · Example/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Checks' }));
  expect(select).toHaveBeenCalledWith('checks');
  expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Project console' })).toBeNull();
});

it('explains why the preview cannot start and only checks runtime status after picking a project', async () => {
  const api = await mobile();
  fireEvent.click(navigation().getByText('Preview'));
  expect(api.operations()).toEqual([]);
  fireEvent.click(dialog().getByText('Open in Build'));
  expect(await screen.findByText('stopped')).toBeVisible();
  expect(screen.getByText(/preview on the PC to monitor/)).toBeVisible();
  expect(screen.getByText('Open live preview')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
  expect(api.operations()).toEqual(['tools.runtime']);
  expect(api.request).toHaveBeenCalledWith('tools.runtime', { project: 'one' });
});

it('allows checks with explicit script and PC grants even without the separate file browser', () => {
  const choose = vi.fn();
  render(<BuildAccess session={{ ...phone, grants: ['trusted', 'execute'] }} choose={choose} />);
  expect(screen.queryByRole('button', { name: 'Files' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Checks' }));
  expect(choose).toHaveBeenCalledWith('checks');
  expect(screen.getByText(/Run project scripts and review check results/)).toBeVisible();
});

it.each(['git', 'checks', 'terminal'] as const)(
  'does not contact Windows for locked %s on an older Build profile',
  (view) => {
    const api = remote();
    render(
      panel(
        view,
        api.call,
        phone.grants.filter((key) => key !== 'inspect')
      )
    );
    expect(screen.getByText(/is locked on this device/)).toBeVisible();
    expect(screen.getByText(/Required permissions/)).toHaveTextContent(webPermissions.inspect);
    expect(screen.getByText(/OpenDeskMate Web → Access/)).toBeVisible();
    expect(api.request).not.toHaveBeenCalled();
  }
);

it('reports partial local scan results separately from the last Windows checks', async () => {
  const api = remote();
  render(panel('checks', api.call));
  expect(await screen.findByText('lint · failed')).toBeVisible();
  expect(api.operations()).toEqual(['tools.projectSummary']);
  fireEvent.click(screen.getByRole('button', { name: 'Check project files' }));
  expect(await screen.findByText(/test.ts · line 7/)).toHaveTextContent('Partial scan');
  expect(screen.getByText(/Syntax error/)).toHaveTextContent('2 skipped');
  expect(screen.getByText('lint · failed')).toBeVisible();
  expect(api.operations()).toEqual(['tools.projectSummary', 'tools.projectChecks', 'tools.projectSummary']);
});

it('routes only supported console actions to the selected project and clears output when access changes', async () => {
  const api = remote();
  const { rerender } = render(panel('terminal', api.call));
  const send = async (value: string) => {
    const input = screen.getByLabelText('Project command');
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(input).toHaveValue(''));
  };
  await send('npm install');
  expect(screen.getByText(/Unsupported command/)).toBeVisible();
  expect(api.request).not.toHaveBeenCalled();
  await send('read example.ts');
  expect(api.request).toHaveBeenCalledWith('tools.read', { project: 'one', path: 'example.ts' });
  expect(screen.getByText(/Example source/)).toBeVisible();
  await send('find save button');
  expect(api.request).toHaveBeenCalledWith('tools.search', { project: 'one', query: 'save button' });
  fireEvent.click(screen.getByText('git status'));
  expect(await screen.findByText(/modified · example.ts/)).toBeVisible();
  fireEvent.click(screen.getByText('check'));
  expect(await screen.findByText(/Syntax error/)).toBeVisible();
  expect(api.operations()).toEqual(['tools.read', 'tools.search', 'tools.projectGit', 'tools.projectChecks']);
  fireEvent.click(screen.getByText('clear'));
  expect(screen.queryByText(/Syntax error/)).toBeNull();
  await send('cat example.ts');
  expect(screen.getByText(/Example source/)).toBeVisible();
  rerender(panel('terminal', api.call, ['files']));
  expect(screen.queryByText(/Example source/)).toBeNull();
  expect(screen.queryByLabelText('Project command')).toBeNull();
  expect(screen.getByText(/is locked/)).toBeVisible();
});
