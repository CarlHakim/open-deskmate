// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import type { BuildFileTreeNode, BuildGitSummary } from '@accomplish/shared';
import { BuildExplorer } from '@/components/build/BuildExplorer';
import { TooltipProvider } from '@/components/ui/tooltip';

const hero: BuildFileTreeNode = { name: 'Hero.tsx', relativePath: 'site/src/Hero.tsx', type: 'file' };
const root: BuildFileTreeNode = {
  name: 'site',
  relativePath: 'site',
  type: 'directory',
  children: [
    { name: 'src', type: 'directory', relativePath: 'site/src', children: [hero] },
    {
      name: 'public',
      type: 'directory',
      relativePath: 'site/public',
      children: [{ name: 'Mountain.jpg', type: 'file', relativePath: 'site/public/Mountain.jpg' }],
    },
    { name: 'README.md', type: 'file', relativePath: 'site/README.md' },
  ],
};

function setup(overrides: Partial<ComponentProps<typeof BuildExplorer>> = {}) {
  const props: ComponentProps<typeof BuildExplorer> = {
    node: root,
    currentWorkspaceRelativePath: 'site',
    folderName: 'site',
    workspacePath: 'C:/Projects/site',
    folderChosen: true,
    selectedPath: hero.relativePath,
    git: {
      branch: 'main',
      workspaceRelativePath: 'site',
      files: [{ relativePath: 'src\\Hero.tsx', status: 'modified' }],
    } as BuildGitSummary,
    onChoose: vi.fn(),
    onContextMenu: vi.fn(),
    onChat: vi.fn(),
    onSelect: vi.fn(),
    onReveal: vi.fn(),
    onExport: vi.fn(),
    onHide: vi.fn(),
    onRefresh: vi.fn(),
    onCollapseAll: vi.fn(),
    onCreate: vi.fn(),
    onClearClipboard: vi.fn(),
    scanning: false,
    ...overrides,
  };
  const view = render(
    <TooltipProvider>
      <BuildExplorer {...props} />
    </TooltipProvider>,
  );
  return { props, view };
}

it('marks scoped files using the real Git status and preserves file and workspace actions', () => {
  const { props } = setup();
  expect(screen.getByText('main')).toBeVisible();
  expect(screen.getByLabelText('modified')).toHaveTextContent('M');
  const active = screen.getByRole('button', { name: /Hero.tsx/ });
  expect(active).toHaveAttribute('aria-current', 'true');
  fireEvent.click(active);
  expect(props.onSelect).toHaveBeenCalledWith(hero);
  fireEvent.contextMenu(active);
  expect(props.onContextMenu).toHaveBeenCalledWith(expect.anything(), hero);
  const workspace = screen.getByRole('button', { name: 'Select folder · site · main' });
  fireEvent.contextMenu(workspace);
  expect(props.onContextMenu).toHaveBeenCalledWith(expect.anything(), root);
  fireEvent.click(workspace);
  expect(props.onChoose).toHaveBeenCalledOnce();
});

it('hides stale Git state when switching projects and shows current synthetic edits', () => {
  setup({
    git: {
      branch: 'feature',
      workspaceRelativePath: 'other',
      files: [{ relativePath: 'src/Hero.tsx', status: 'modified' }],
    } as BuildGitSummary,
    diffFiles: [{ relativePath: 'README.md', changeType: 'added' }],
  });
  expect(screen.queryByText('feature')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('modified')).not.toBeInTheDocument();
  expect(screen.getByLabelText('added')).toHaveTextContent('A');
});

it('shows a real project at the workspace root and permits a full tree collapse', () => {
  const { props, view } = setup({
    node: { ...root, relativePath: '.' },
    currentWorkspaceRelativePath: '.',
    folderChosen: false,
    git: {
      branch: 'main',
      workspaceRelativePath: '.',
      files: [{ relativePath: hero.relativePath, status: 'untracked' }],
    } as BuildGitSummary,
  });
  expect(screen.getByText('site')).toBeVisible();
  expect(screen.getByLabelText('untracked')).toHaveTextContent('U');
  view.rerender(<TooltipProvider><BuildExplorer {...props} collapseToken={1} /></TooltipProvider>);
  expect(screen.queryByText('Hero.tsx')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'src' })).toHaveAttribute('aria-expanded', 'false');
});

it('filters loaded descendants, opens the original result, and restores the tree on Escape', () => {
  const { props } = setup();
  expect(screen.queryByText('Mountain.jpg')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Search files' }));
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'MOUNTAIN' } });
  expect(screen.queryByText('README.md')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Mountain.jpg'));
  expect(props.onSelect).toHaveBeenCalledWith(root.children?.[1].children?.[0]);
  fireEvent.change(input, { target: { value: 'missing' } });
  expect(screen.getByRole('status')).toHaveTextContent('No matching files');
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.getByText('README.md')).toBeVisible();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Search files' })).toHaveFocus();
});

it('keeps new file and rename inputs reachable inside collapsed directories', () => {
  const { props, view } = setup({
    pendingCreateType: 'file',
    pendingCreateParentPath: 'site/public',
    onCommitPendingCreate: vi.fn(),
  });
  fireEvent.keyDown(screen.getByPlaceholderText('filename.tsx'), { key: 'Enter' });
  expect(props.onCommitPendingCreate).toHaveBeenCalledOnce();
  const onCancel = vi.fn();
  view.rerender(
    <TooltipProvider>
      <BuildExplorer
        {...props}
        pendingCreateType={null}
        pendingRenamePath={root.relativePath}
        pendingRenameName="site"
        onCancelPendingRename={onCancel}
      />
    </TooltipProvider>,
  );
  fireEvent.keyDown(screen.getByDisplayValue('site'), { key: 'Escape' });
  expect(onCancel).toHaveBeenCalledOnce();
});

it('keeps workspace handoff and file-tree commands accessible from their menus', async () => {
  const { props } = setup();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Workspace options' }), { key: 'Enter' });
  fireEvent.click(await screen.findByText('Use this folder in Chat'));
  expect(props.onChat).toHaveBeenCalledOnce();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Explorer options' }), { key: 'Enter' });
  fireEvent.click(await screen.findByText('Refresh file tree'));
  expect(props.onRefresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'New file' }));
  fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  expect(props.onCreate).toHaveBeenNthCalledWith(1, 'file');
  expect(props.onCreate).toHaveBeenNthCalledWith(2, 'folder');
});
