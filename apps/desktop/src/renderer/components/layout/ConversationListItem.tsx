'use client';

import { memo, useState, type ReactNode } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import type { Task, FolderConfig } from '@accomplish/shared';
import { cn } from '@/lib/utils';
import {
  Loader2,
  MessageSquare,
  MessagesSquare,
  Send,
  Pin,
  PinOff,
  CircleAlert,
  XCircle,
  Clock,
  Square,
  PauseCircle,
  MoreHorizontal,
  Trash2,
  FolderInput,
  FolderPlus,
  FolderOutput,
  Pencil,
  ExternalLink,
} from 'lucide-react';
import { getIconByName } from './ProjectIconPicker';
import { useTaskStore } from '@/stores/taskStore';
import { useFolderStore } from '@/stores/folderStore';
import { getAccomplish } from '@/lib/accomplish';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import CreateFolderDialog from './CreateFolderDialog';
import { chatActivityTime } from '@/lib/chat-history';
import { chatChannelName, useChatSidebar } from './chat-sidebar-context';

interface ConversationListItemProps {
  task: Task;
  draggable?: boolean;
  pinnedRow?: boolean;
}

const statusLabels: Record<Task['status'], string> = {
  pending: 'Pending',
  queued: 'Queued',
  running: 'Running',
  waiting_permission: 'Waiting for your input',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

const activityDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function shortAge(timestamp: number, now: number) {
  const minutes = Math.floor((now - timestamp) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  const days = Math.floor(minutes / 1440);
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

function conversationIcon(status: Task['status'], channel?: string) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-4 w-4 animate-spin-ccw text-primary motion-reduce:animate-none" />;
    case 'waiting_permission':
      return <CircleAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'failed':
      return <XCircle className="h-4 w-4 text-destructive" />;
    case 'cancelled':
      return <Square className="h-3.5 w-3.5" />;
    case 'interrupted':
      return <PauseCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'pending':
    case 'queued':
      return <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    default:
      if (channel === 'Telegram') return <Send className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
      if (channel) return <MessagesSquare className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
      return <MessageSquare className="h-4 w-4" />;
  }
}

// Keep the menu in a fixed column so revealing it never truncates the title further.
export function SidebarRowOptions({ label, detail }: { label: string; detail?: ReactNode }) {
  return (
    <div className="absolute right-2.5 top-1/2 flex h-7 -translate-y-1/2 items-center justify-end">
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn(
            'peer absolute -right-1 flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-foreground/10 hover:text-foreground',
            detail != null && 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[state=open]:opacity-100'
          )}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <span className="pointer-events-none text-xs tabular-nums text-muted-foreground group-hover/row:opacity-0 group-focus-within/row:opacity-0 peer-data-[state=open]:opacity-0">
        {detail}
      </span>
    </div>
  );
}

export function getTaskDisplayTitle(task: Task): string {
  return task.summary || task.prompt || 'Untitled task';
}

export function getTaskHoverTitle(task: Task): string {
  const displayTitle = getTaskDisplayTitle(task);
  const prompt = String(task.prompt || '').trim();
  const display = String(displayTitle || '').trim();
  const looksTruncated = /(\.\.\.|…)\s*$/.test(display);
  if (looksTruncated && prompt && prompt !== display) return prompt;
  return display;
}

function ConversationListItem({ task, draggable = true, pinnedRow = false }: ConversationListItemProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { now, pinnedIds, togglePin } = useChatSidebar();
  const isPinned = pinnedIds.has(task.id);
  const channel = chatChannelName(task.id);
  const timestamp = chatActivityTime(task);
  const hasTime = Number.isFinite(timestamp) && timestamp > 0;
  const isActive = location.pathname === `/execution/${task.id}`;
  const deleteTask = useTaskStore((state) => state.deleteTask);
  const setTaskFolder = useTaskStore((state) => state.setTaskFolder);
  const setTaskSummary = useTaskStore((state) => state.setTaskSummary);
  const { folders, createFolder } = useFolderStore();
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [pendingMoveAfterCreate, setPendingMoveAfterCreate] = useState(false);
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [newName, setNewName] = useState(getTaskDisplayTitle(task));
  const displayTitle = getTaskDisplayTitle(task);
  const hoverTitle = getTaskHoverTitle(task);

  // Sort folders by order
  const sortedFolders = [...folders].sort((a, b) => a.order - b.order);

  const handleClick = () => {
    navigate(`/execution/${task.id}`);
  };

  const handleDeleteClick = () => {
    // Show custom dialog instead of window.confirm() to avoid blocking
    // the main thread and interfering with dropdown focus management
    setShowDeleteDialog(true);
  };

  const handleDeleteConfirm = () => {
    setShowDeleteDialog(false);

    // Small delay to let the dialog close animation complete
    setTimeout(() => {
      void deleteTask(task.id).catch((err) => {
        console.error('Failed to delete task:', err);
      });

      // Navigate to home if deleting the currently active task
      if (isActive) {
        navigate('/');
      }
    }, 50);
  };

  const handleDragStart = (e: React.DragEvent) => {
    if (!draggable) return;
    e.dataTransfer.setData('text/plain', task.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleMoveToFolder = (folderId: string | null) => {
    setTaskFolder(task.id, folderId);
  };

  const handleNewProjectClick = () => {
    setPendingMoveAfterCreate(true);
    setShowCreateFolder(true);
  };

  const handleFolderCreated = async (config: FolderConfig) => {
    const newFolder = await createFolder(config);
    if (pendingMoveAfterCreate && newFolder) {
      setTaskFolder(task.id, newFolder.id);
      setPendingMoveAfterCreate(false);
    }
    setShowCreateFolder(false);
  };

  const handleRename = () => {
    if (newName.trim()) {
      setTaskSummary(task.id, newName.trim());
    }
    setShowRenameDialog(false);
  };

  const handleOpenInWindow = () => {
    void getAccomplish().openTaskWindow({
      kind: 'chat-task',
      taskId: task.id,
      agentId: task.agentId,
      title: getTaskDisplayTitle(task),
    }).catch((err) => {
      console.error('Failed to open task window:', err);
    });
  };

  return (
    <>
      <div className="group/row relative">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              role="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={handleClick}
              draggable={draggable}
              onDragStart={handleDragStart}
              className={cn(
                'task-item flex h-[34px] w-full items-center gap-3 rounded-lg pl-2.5 pr-12 text-left text-sm font-medium transition-colors',
                'text-foreground/90 group-hover/row:bg-accent/70 group-hover/row:text-foreground',
                isActive && 'active bg-accent text-foreground',
                draggable && 'cursor-grab active:cursor-grabbing'
              )}
            >
              <span
                aria-hidden="true"
                className={cn('relative flex h-[18px] w-[18px] shrink-0 items-center justify-center', isActive ? 'text-primary' : 'text-muted-foreground')}
              >
                {pinnedRow ? <Pin className="h-4 w-4 -rotate-12" /> : conversationIcon(task.status, channel)}
                {pinnedRow && task.status !== 'completed' && (
                  <span className="absolute -bottom-1 -right-1 rounded-full bg-card [&>svg]:h-3 [&>svg]:w-3">
                    {conversationIcon(task.status)}
                  </span>
                )}
              </span>
              <span className="truncate">{displayTitle}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" className="max-w-[300px] text-xs">
            <div className="max-h-52 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{hoverTitle}</div>
            <div className="mt-1 text-muted-foreground">
              {[channel, statusLabels[task.status], hasTime && activityDate.format(timestamp)].filter(Boolean).join(' · ')}
            </div>
          </TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <SidebarRowOptions
            label="Task options"
            detail={!pinnedRow && hasTime ? <time dateTime={new Date(timestamp).toISOString()}>{shortAge(timestamp, now)}</time> : null}
          />
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => togglePin(task.id)}>
              {isPinned ? <PinOff className="h-4 w-4 mr-2" /> : <Pin className="h-4 w-4 mr-2" />}
              {isPinned ? 'Unpin chat' : 'Pin chat'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => {
              setNewName(displayTitle);
              setShowRenameDialog(true);
            }}>
              <Pencil className="h-4 w-4 mr-2" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleOpenInWindow}>
              <ExternalLink className="h-4 w-4 mr-2" />
              Open in window
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            {/* Move to project submenu */}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderInput className="h-4 w-4 mr-2" />
                Move to project
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-48">
                {/* New project option */}
                <DropdownMenuItem onClick={handleNewProjectClick}>
                  <FolderPlus className="h-4 w-4 mr-2 text-primary" />
                  <span className="text-primary font-medium">+ New project</span>
                </DropdownMenuItem>
                {task.folderId && (
                  <DropdownMenuItem onSelect={() => handleMoveToFolder(null)}>
                    <FolderOutput className="h-4 w-4 mr-2" />
                    Move out of project
                  </DropdownMenuItem>
                )}

                {sortedFolders.length > 0 && <DropdownMenuSeparator />}

                {/* Existing folders */}
                {sortedFolders.map((folder) => (
                  <DropdownMenuItem
                    key={folder.id}
                    onClick={() => handleMoveToFolder(folder.id)}
                    disabled={task.folderId === folder.id}
                  >
                    {(() => {
                      const IconComponent = getIconByName(folder.icon || 'Folder');
                      return (
                        <IconComponent
                          className="h-4 w-4 mr-2"
                          style={folder.color ? { color: folder.color } : undefined}
                        />
                      );
                    })()}
                    <span className="truncate">{folder.name}</span>
                    {task.folderId === folder.id && (
                      <span className="ml-auto text-xs text-muted-foreground">(current)</span>
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuSeparator />

            {/* Delete option */}
            <DropdownMenuItem
              onSelect={handleDeleteClick}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Create folder dialog */}
      <CreateFolderDialog
        open={showCreateFolder}
        onOpenChange={setShowCreateFolder}
        onFolderCreated={handleFolderCreated}
      />

      {/* Rename dialog */}
      <Dialog open={showRenameDialog} onOpenChange={setShowRenameDialog}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Rename Chat</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Chat name"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleRename();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRenameDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleRename} disabled={!newName.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation dialog */}
      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Delete Chat</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this chat? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteDialog(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteConfirm}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Streaming into one chat should not render every other conversation and its menus.
export default memo(ConversationListItem);
