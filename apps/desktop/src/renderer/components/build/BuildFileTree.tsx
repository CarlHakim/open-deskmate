import { Input } from "@/components/ui/input";
import { BuildTooltip } from "./BuildTooltip";
import { cn } from "@/lib/utils";
import type { BuildFileTreeNode } from "@accomplish/shared";
import {
  Atom, Braces, ChevronDown, ChevronRight, File, FileCode, FileImage, FilePlus, FileText,
  Folder, FolderOpen, FolderPlus, Hash,
} from 'lucide-react';
import type { MouseEvent as ReactMouseEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import { normalizeFsPath } from '../../lib/workspace-paths';

export const CODE_FILE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'cs', 'go', 'rs', 'php', 'rb', 'swift', 'kt',
  'html', 'css', 'scss', 'sass', 'less', 'sql', 'sh', 'ps1', 'c', 'cpp', 'h', 'hpp',
]);

export const TEXT_FILE_EXTENSIONS = new Set(['md', 'txt', 'rtf', 'log']);

export const CONFIG_FILE_EXTENSIONS = new Set(['json', 'yaml', 'yml', 'toml', 'xml', 'ini', 'env', 'lock']);

export const ASSET_FILE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'avif', 'bmp', 'mp4', 'mp3', 'wav']);

export type WorkspaceTreeClipboardEntry = {
  mode: 'cut' | 'copy';
  relativePath: string;
  workspaceRelativePath: string;
  type: BuildFileTreeNode['type'];
};

export function canonicalizeWorkspaceRelativePath(value: string | null | undefined): string {
  const normalized = normalizeFsPath(value || '.');
  if (!normalized || normalized === '.') return '.';
  const withoutLeadingDot = normalized.replace(/^\.\/+/, '');
  return withoutLeadingDot || '.';
}

export interface TreeNodeProps {
  node: BuildFileTreeNode;
  selectedPath: string | null;
  onSelect: (node: BuildFileTreeNode) => void;
  depth?: number;
  collapseToken?: number;
  pendingCreateType?: 'file' | 'folder' | null;
  pendingCreateName?: string;
  pendingCreateParentPath?: string | null;
  onPendingCreateNameChange?: (value: string) => void;
  onCommitPendingCreate?: () => void;
  onCancelPendingCreate?: () => void;
  onDirectoryInteract?: (node: BuildFileTreeNode) => void;
  pendingCreateInputRef?: React.RefObject<HTMLInputElement | null>;
  pendingRenamePath?: string | null;
  pendingRenameName?: string;
  onPendingRenameNameChange?: (value: string) => void;
  onCommitPendingRename?: () => void;
  onCancelPendingRename?: () => void;
  pendingRenameInputRef?: React.RefObject<HTMLInputElement | null>;
  onContextMenu?: (event: ReactMouseEvent<HTMLButtonElement>, node: BuildFileTreeNode) => void;
  clipboardEntry?: WorkspaceTreeClipboardEntry | null;
  currentWorkspaceRelativePath?: string;
  hideRoot?: boolean;
  filter?: string;
  changes?: ReadonlyMap<string, string>;
}

export function getFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) return '';
  return fileName.slice(dotIndex + 1).toLowerCase();
}

export function getFileIcon(name: string, isSelected: boolean) {
  const ext = getFileExtension(name);
  const selectedClass = isSelected ? 'text-primary' : '';

  if (ext === 'tsx' || ext === 'jsx') return <Atom className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />;
  if (ext === 'css' || ext === 'scss') return <Hash className="size-4 shrink-0 text-violet-600 dark:text-violet-400" />;
  if (CODE_FILE_EXTENSIONS.has(ext)) {
    return <FileCode className={cn('size-4 shrink-0 text-sky-700 dark:text-sky-400', selectedClass)} />;
  }
  if (TEXT_FILE_EXTENSIONS.has(ext)) {
    return <FileText className={cn('size-4 shrink-0 text-blue-600 dark:text-blue-400', selectedClass)} />;
  }
  if (CONFIG_FILE_EXTENSIONS.has(ext)) {
    return <Braces className={cn('size-4 shrink-0 text-amber-700 dark:text-amber-300', selectedClass)} />;
  }
  if (ASSET_FILE_EXTENSIONS.has(ext)) {
    return <FileImage className={cn('size-4 shrink-0 text-pink-600 dark:text-pink-300', selectedClass)} />;
  }
  return <File className={cn('size-4 shrink-0 text-muted-foreground', selectedClass)} />;
}

const statusLetters: Record<string, string> = {
  modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U', copied: 'C', conflicted: '!',
};

export function TreeNode(props: TreeNodeProps) {
  const {
    node,
    selectedPath,
    onSelect,
    depth = 0,
    collapseToken = 0,
    pendingCreateType = null,
    pendingCreateName = '',
    pendingCreateParentPath = null,
    onPendingCreateNameChange,
    onCommitPendingCreate,
    onCancelPendingCreate,
    onDirectoryInteract,
    pendingCreateInputRef,
    pendingRenamePath = null,
    pendingRenameName = '',
    onPendingRenameNameChange,
    onCommitPendingRename,
    onCancelPendingRename,
    pendingRenameInputRef,
    onContextMenu,
    clipboardEntry = null,
    currentWorkspaceRelativePath = '.',
    hideRoot, filter, changes,
  } = props;
  const [expanded, setExpanded] = useState(depth === 0 || (collapseToken === 0 && (
    (depth === 1 && node.name === 'src') || (depth === 2 && node.name === 'components')
  )));
  const [collapsedQuery, setCollapsedQuery] = useState('');
  const isRoot = depth === 0 && hideRoot;
  const change = changes?.get(normalizeFsPath(node.relativePath));
  const isEditingChild = (pendingCreateType && (pendingCreateParentPath === node.relativePath
    || pendingCreateParentPath?.startsWith(node.relativePath + '/')))
    || pendingRenamePath?.startsWith(node.relativePath + '/');
  const open = isRoot || isEditingChild || (filter ? filter !== collapsedQuery : expanded);
  const isDir = node.type === 'directory';
  const isSelected = selectedPath === node.relativePath;
  const isPendingRename = pendingRenamePath === node.relativePath;
  const isCutEntry = clipboardEntry?.mode === 'cut'
    && clipboardEntry.relativePath === node.relativePath
    && canonicalizeWorkspaceRelativePath(clipboardEntry.workspaceRelativePath) === canonicalizeWorkspaceRelativePath(currentWorkspaceRelativePath);
  const sortedChildren = useMemo(() => {
    if (!Array.isArray(node.children)) return [];
    return [...node.children].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }, [node.children]);

  useEffect(() => {
    if (collapseToken) setExpanded(depth === 0);
  }, [collapseToken, depth]);

  useEffect(() => {
    if (isEditingChild) setExpanded(true);
  }, [isEditingChild]);

  const renderChild = (child: BuildFileTreeNode) => (
    <TreeNode {...props} key={child.relativePath} node={child} depth={depth + 1} />
  );

  const directoryChildren = sortedChildren.filter((child) => child.type === 'directory');
  const fileChildren = sortedChildren.filter((child) => child.type === 'file');
  const shouldRenderInlineCreate = isDir && open && pendingCreateType && pendingCreateParentPath === node.relativePath;
  const rowPaddingLeft = 6 + Math.max(0, depth - (hideRoot ? 1 : 0)) * 18;
  const childPaddingLeft = isRoot ? 6 : rowPaddingLeft + 18;
  const FolderIcon = open ? FolderOpen : Folder;
  const rowIcon = isDir ? (
    <FolderIcon className={cn('size-4 shrink-0', open ? 'text-teal-600 dark:text-teal-300' : 'text-muted-foreground')} />
  ) : (
    getFileIcon(node.name, isSelected)
  );

  return (
    <div>
      {isPendingRename ? (
        <div
          className={cn(
            'flex items-center gap-1 rounded-md py-0.5 pr-2 text-xs',
            isSelected ? 'bg-primary/15 text-primary' : 'text-foreground'
          )}
          style={{ paddingLeft: rowPaddingLeft }}
        >
          <span className="inline-flex h-3.5 w-3.5 items-center justify-center text-muted-foreground/80">
            {isDir ? (
              open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />
            ) : null}
          </span>
          {rowIcon}
          <Input
            ref={pendingRenameInputRef}
            value={pendingRenameName}
            onChange={(event) => onPendingRenameNameChange?.(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onCommitPendingRename?.();
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                onCancelPendingRename?.();
              }
            }}
            className="h-7 text-xs"
          />
        </div>
      ) : isRoot ? null : (
        <BuildTooltip content={isDir ? `Toggle folder: ${node.relativePath}` : `Open file: ${node.relativePath}` + (change ? ' · ' + change : '')} side="right" align="start">
          <button
            type="button"
            onClick={() => {
              if (pendingCreateType) {
                onCancelPendingCreate?.();
              }
              if (isDir) {
                onDirectoryInteract?.(node);
                if (filter) setCollapsedQuery(open ? filter : '');
                else setExpanded((value) => !value);
              } else {
                onSelect(node);
              }
            }}
            onContextMenu={(event) => {
              if (pendingCreateType) {
                onCancelPendingCreate?.();
              }
              onContextMenu?.(event, node);
            }}
            className={cn(
              'flex h-8 w-full min-w-0 items-center gap-2 rounded-md pr-2 text-left text-[13px] transition-colors',
              isSelected ? 'bg-primary/15 font-medium text-foreground' : 'text-foreground/90 hover:bg-accent/60 hover:text-foreground',
              isCutEntry ? 'opacity-60' : null
            )}
            aria-current={isSelected ? 'true' : undefined}
            aria-expanded={isDir ? Boolean(open) : undefined}
            style={{ paddingLeft: rowPaddingLeft }}
          >
            <span className="inline-flex min-w-0 flex-1 items-center gap-2">
              <span className="inline-flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
                {isDir ? (
                  open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />
                ) : null}
              </span>
              {rowIcon}
              <span className="truncate">{node.name}</span>
            </span>
            {change && statusLetters[change] && (
              <span aria-label={change} className={cn(
                'text-xs font-semibold',
                change === 'conflicted' || change === 'deleted' ? 'text-destructive'
                  : change === 'added' || change === 'untracked' ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-amber-700 dark:text-amber-300',
              )}>
                {statusLetters[change]}
              </span>
            )}
          </button>
        </BuildTooltip>
      )}
      {isDir && open ? (
        <div>
          {directoryChildren.map(renderChild)}
          {shouldRenderInlineCreate ? (
            <div className="flex items-center gap-1 py-1 pr-2" style={{ paddingLeft: childPaddingLeft }}>
              {pendingCreateType === 'file' ? (
                <FilePlus className="h-3.5 w-3.5 shrink-0 text-primary" />
              ) : (
                <FolderPlus className="h-3.5 w-3.5 shrink-0 text-primary" />
              )}
              <Input
                ref={pendingCreateInputRef}
                value={pendingCreateName}
                onChange={(event) => onPendingCreateNameChange?.(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    onCommitPendingCreate?.();
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    onCancelPendingCreate?.();
                  }
                }}
                placeholder={pendingCreateType === 'file' ? 'filename.tsx' : 'new-folder'}
                className="h-7 text-xs"
              />
            </div>
          ) : null}
          {fileChildren.map(renderChild)}
        </div>
      ) : null}
    </div>
  );
}
