import { useMemo, useRef, useState } from 'react';
import type { BuildFileTreeNode, BuildGitSummary, BuildWorkspaceDiffFile } from '@accomplish/shared';
import {
  ChevronDown,
  ChevronsDownUp,
  Copy,
  Download,
  Ellipsis,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  RefreshCw,
  Scissors,
  Search,
  X,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { normalizeFsPath } from '@/lib/workspace-paths';
import { BuildTooltip } from './BuildTooltip';
import { canonicalizeWorkspaceRelativePath, TreeNode, type TreeNodeProps } from './BuildFileTree';

type Props = Omit<TreeNodeProps, 'node' | 'hideRoot' | 'changes' | 'filter' | 'depth'> & {
  node: BuildFileTreeNode | null;
  workspacePath?: string;
  folderName: string;
  folderChosen: boolean;
  git: BuildGitSummary | null;
  diffFiles?: BuildWorkspaceDiffFile[];
  onChoose: () => void;
  onChat: () => void;
  onReveal: () => void;
  onExport: () => void;
  onHide: () => void;
  onRefresh: () => void;
  onCollapseAll: () => void;
  onCreate: (type: 'file' | 'folder') => void;
  onClearClipboard: () => void;
  onScan?: () => void;
  scanning: boolean;
};

// Keep the directory context for matches without doing any additional disk reads.
function filterTree(root: BuildFileTreeNode, filter: string): BuildFileTreeNode {
  const children: BuildFileTreeNode[] = [];
  for (const child of root.children ?? []) {
    if (child.name.toLowerCase().includes(filter)) children.push(child);
    else if (child.type === 'directory') {
      const branch = filterTree(child, filter);
      if (branch.children?.length) children.push(branch);
    }
  }
  return { ...root, children };
}

const iconButton =
  'grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground';

export function BuildExplorer({
  node,
  workspacePath,
  folderName,
  folderChosen,
  git,
  diffFiles,
  onChoose,
  onChat,
  onReveal,
  onExport,
  onHide,
  onRefresh,
  onCollapseAll,
  onCreate,
  onClearClipboard,
  onScan,
  scanning,
  ...tree
}: Props) {
  const [query, setQuery] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);
  const searchButton = useRef<HTMLButtonElement>(null);
  const { clipboardEntry, currentWorkspaceRelativePath } = tree;
  const workspace = canonicalizeWorkspaceRelativePath(currentWorkspaceRelativePath);
  const summary =
    git && canonicalizeWorkspaceRelativePath(git.workspaceRelativePath) === workspace ? git : null;
  const branch = summary?.branch || summary?.shortCommit;
  const showFolderName = folderChosen || Boolean(workspacePath && (branch || summary?.isRepository));
  const editing = Boolean(tree.pendingCreateType || tree.pendingRenamePath);
  const filter = editing ? '' : query?.trim().toLowerCase() || '';
  const root = useMemo(() => (node && filter ? filterTree(node, filter) : node), [filter, node]);
  const changes = useMemo(() => {
    // The tree is relative to the agent root. Diff and Git paths start inside the selected project.
    const prefix = workspace === '.' ? '' : workspace + '/';
    const map = new Map<string, string>();
    for (const file of diffFiles ?? []) map.set(prefix + normalizeFsPath(file.relativePath), file.changeType);
    for (const file of summary?.files ?? [])
      map.set(prefix + normalizeFsPath(file.relativePath), file.status);
    return map;
  }, [workspace, diffFiles, summary?.files]);

  const closeSearch = () => {
    setQuery(null);
    searchButton.current?.focus();
  };
  const create = (type: 'file' | 'folder') => {
    setExpanded(true);
    setQuery(null);
    onCreate(type);
  };
  const rootContextMenu: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    if (!node) return;
    tree.onCancelPendingCreate?.();
    tree.onContextMenu?.(event, node);
  };

  return (
    <section aria-label="Project & Workspace" className="flex min-h-32 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-2">
        <BuildTooltip
          side="right"
          content={
            workspacePath ? `Select a workspace folder.\n${workspacePath}` : 'Select active workspace folder.'
          }
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-1 text-left hover:bg-accent"
            aria-label={['Select folder', folderName, branch].filter(Boolean).join(' · ')}
            onClick={onChoose}
            onContextMenu={rootContextMenu}
          >
            <Folder className="size-5 shrink-0 text-primary dark:text-teal-300" />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">
                {showFolderName ? folderName : 'Select folder'}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                {branch && <GitBranch className="size-3.5 shrink-0" />}
                <span className="truncate">{branch || (showFolderName ? 'Local workspace' : folderName)}</span>
              </span>
            </span>
          </button>
        </BuildTooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={iconButton}
              aria-label="Workspace options"
              title="Workspace options"
            >
              <ChevronDown className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" className="w-72 max-w-[90vw]">
            <div className="space-y-1 px-2 py-2 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">Build workspace</p>
              <p className="select-text break-all">{workspacePath || 'Loading workspace…'}</p>
              <p>Build commands and agent edits use this folder. Chat can use a different folder.</p>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onChoose}>
              <Folder className="mr-2 size-4" />
              Select folder
            </DropdownMenuItem>
            <BuildTooltip
              content="Switch to Chat Mode with this Build folder selected as the working folder for your next prompt."
              side="right"
              disableHoverableContent
            >
              <DropdownMenuItem onSelect={onChat} disabled={!workspacePath}>
                <MessageSquare className="mr-2 size-4" />
                Use this folder in Chat
              </DropdownMenuItem>
            </BuildTooltip>
            <DropdownMenuItem onSelect={onReveal}>
              <FolderOpen className="mr-2 size-4" />
              Open in File Explorer
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onExport}>
              <Download className="mr-2 size-4" />
              Download ZIP
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onHide}>
              <PanelLeftClose className="mr-2 size-4" />
              Hide Project &amp; Workspace
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="flex shrink-0 items-center px-2.5 py-2">
        <button
          type="button"
          className="min-w-0 flex-1 truncate rounded px-1 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground"
          aria-expanded={expanded || editing}
          onContextMenu={rootContextMenu}
          onClick={() => {
            if (node) tree.onDirectoryInteract?.(node);
            tree.onCancelPendingCreate?.();
            setExpanded(!expanded);
          }}
        >
          Explorer
        </button>
        <BuildTooltip content="Create a new file in this workspace.">
          <button
            type="button"
            className={iconButton}
            disabled={!node}
            aria-label="New file"
            onClick={() => create('file')}
          >
            <FilePlus className="size-4" />
          </button>
        </BuildTooltip>
        <BuildTooltip content="Create a new folder in this workspace.">
          <button
            type="button"
            className={iconButton}
            disabled={!node}
            aria-label="New folder"
            onClick={() => create('folder')}
          >
            <FolderPlus className="size-4" />
          </button>
        </BuildTooltip>
        <BuildTooltip content="Filter loaded files and folders by name.">
          <button
            type="button"
            ref={searchButton}
            aria-label="Search files"
            aria-expanded={query !== null}
            className={cn(iconButton, query !== null && 'bg-primary/10 text-primary')}
            onClick={() => {
              setExpanded(true);
              setQuery(query === null ? '' : null);
            }}
          >
            <Search className="size-4" />
          </button>
        </BuildTooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={iconButton}
              aria-label="Explorer options"
              title="Explorer options"
            >
              <Ellipsis className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onRefresh}>
              <RefreshCw className="mr-2 size-4" />
              Refresh file tree
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setQuery(null);
                onCollapseAll();
              }}
            >
              <ChevronsDownUp className="mr-2 size-4" />
              Collapse all folders
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {(expanded || editing) && (
        <>
          {query !== null && (
            <div className="mx-3 mb-2 flex items-center rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring">
              <input
                autoFocus
                aria-label="Filter files and folders"
                placeholder="Filter files and folders"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="min-w-0 flex-1 bg-transparent px-2 text-xs outline-none"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    closeSearch();
                  }
                }}
              />
              <button
                type="button"
                aria-label="Close file search"
                className={iconButton}
                onClick={closeSearch}
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-2">
            {onScan && (
              <BuildTooltip
                content="Scan this project to create a reusable preset with runtime and check commands."
                side="right"
              >
                <button
                  type="button"
                  onClick={onScan}
                  disabled={scanning}
                  className="mb-1 flex w-full items-center gap-2 rounded-md bg-primary/10 px-2 py-2 text-xs text-primary hover:bg-primary/15"
                >
                  {scanning ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}Scan
                  workspace
                </button>
              </BuildTooltip>
            )}
            {clipboardEntry && (
              <div
                className="mb-1 flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-[11px]"
                title={`${clipboardEntry.relativePath}\nWorkspace: ${clipboardEntry.workspaceRelativePath || '.'}`}
              >
                {clipboardEntry.mode === 'cut' ? (
                  <Scissors className="size-3.5 text-amber-500" />
                ) : (
                  <Copy className="size-3.5 text-primary" />
                )}
                <span className="shrink-0">{clipboardEntry.mode === 'cut' ? 'Cut ready' : 'Copy ready'}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {clipboardEntry.relativePath}
                </span>
                <button
                  type="button"
                  className={iconButton}
                  onClick={onClearClipboard}
                  aria-label="Clear copied/cut workspace item"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )}
            {root ? (
              <>
                {filter && !root.children?.length && (
                  <p role="status" className="p-2 text-xs text-muted-foreground">
                    No matching files or folders.
                  </p>
                )}
                <TreeNode {...tree} node={root} hideRoot filter={filter} changes={changes} />
              </>
            ) : (
              <div className="flex items-center justify-center py-4 text-xs text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" />
                Loading tree…
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
