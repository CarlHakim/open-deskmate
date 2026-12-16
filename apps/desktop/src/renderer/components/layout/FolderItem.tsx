'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { Task, Folder } from '@accomplish/shared';
import { cn } from '@/lib/utils';
import { useFolderStore } from '@/stores/folderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUsageProjectStore } from '@/stores/usageProjectStore';
import {
  ChevronRight,
  Pencil,
  WalletCards,
  Trash2,
} from 'lucide-react';
import ConversationListItem, { SidebarRowOptions } from './ConversationListItem';
import ProjectIconPicker, { getIconByName } from './ProjectIconPicker';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const defaultIconColors = ['text-primary', 'text-violet-500 dark:text-violet-400', 'text-amber-600 dark:text-amber-400'];

interface FolderItemProps {
  folder: Folder;
  tasks: Task[];
  onOpenBudgetProject?: (projectId: string) => void;
}

export default function FolderItem({
  folder,
  tasks,
  onOpenBudgetProject,
}: FolderItemProps) {
  const { toggleFolderExpanded, updateFolder, deleteFolder } = useFolderStore();
  const setTaskFolder = useTaskStore((state) => state.setTaskFolder);
  const { projects: usageProjects, archivedProjects: archivedUsageProjects, loadProjects: loadUsageProjects } = useUsageProjectStore();
  const [isRenaming, setIsRenaming] = useState(false);
  const [newName, setNewName] = useState(folder.name);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showBudgetDialog, setShowBudgetDialog] = useState(false);
  const [budgetProjectId, setBudgetProjectId] = useState(folder.usageProjectId || '');
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showBudgetPopover, setShowBudgetPopover] = useState(false);
  const [editIcon, setEditIcon] = useState(folder.icon || 'Folder');
  const [editColor, setEditColor] = useState(folder.color);
  const budgetProject = [...usageProjects, ...archivedUsageProjects].find((project) => project.id === folder.usageProjectId);
  const budgetColor = budgetProject?.color || '#2dd4bf';

  const handleToggle = () => {
    toggleFolderExpanded(folder.id);
  };

  const handleRename = () => {
    if (newName.trim() && newName !== folder.name) {
      updateFolder(folder.id, { name: newName.trim() });
    }
    setIsRenaming(false);
  };

  useEffect(() => {
    if (!showBudgetDialog) return;
    setBudgetProjectId(folder.usageProjectId || '');
    void loadUsageProjects(true);
  }, [folder.usageProjectId, loadUsageProjects, showBudgetDialog]);

  useEffect(() => {
    if (folder.usageProjectId) {
      void loadUsageProjects(true);
    }
  }, [folder.usageProjectId, loadUsageProjects]);

  const handleDelete = () => {
    // Move all tasks to unfiled before deleting folder
    tasks.forEach((task) => {
      setTaskFolder(task.id, null);
    });
    deleteFolder(folder.id);
    setShowDeleteConfirm(false);
  };

  const handleIconPickerOpen = (open: boolean) => {
    if (open) {
      setEditIcon(folder.icon || 'Folder');
      setEditColor(folder.color);
    }
    setShowIconPicker(open);
  };

  const handleSaveIconColor = () => {
    updateFolder(folder.id, { icon: editIcon, color: editColor });
    setShowIconPicker(false);
  };

  const handleSaveBudgetProject = async () => {
    await updateFolder(folder.id, { usageProjectId: budgetProjectId || null });
    setShowBudgetDialog(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.currentTarget.classList.add('bg-primary/10', 'border-primary/30');
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    e.currentTarget.classList.remove('bg-primary/10', 'border-primary/30');
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.currentTarget.classList.remove('bg-primary/10', 'border-primary/30');
    const taskId = e.dataTransfer.getData('text/plain');
    // Only handle task drops, not folder reordering
    if (taskId && !taskId.startsWith('folder_')) {
      setTaskFolder(taskId, folder.id);
    }
  };

  const IconComponent = getIconByName(folder.icon || 'Folder');
  const iconColor = defaultIconColors[folder.order % defaultIconColors.length];

  return (
    <>
      <div>
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="group/row relative rounded-lg border border-transparent text-foreground/90 transition-colors hover:bg-accent/70 hover:text-foreground"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-expanded={folder.isExpanded}
                onClick={handleToggle}
                className={cn(
                  'flex h-8 w-full items-center gap-8 rounded-lg pl-2 text-left text-sm font-medium',
                  folder.usageProjectId ? 'pr-[72px]' : 'pr-12'
                )}
              >
                <ChevronRight className={cn(
                  'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                  folder.isExpanded && 'rotate-90'
                )} />
                <span className="truncate">{folder.name}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-w-[260px] break-words text-xs">
              {folder.name}
            </TooltipContent>
          </Tooltip>

          <Popover open={showIconPicker} onOpenChange={handleIconPickerOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Change project icon and color"
                    className="absolute left-[26px] top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md hover:bg-foreground/10"
                  >
                    <IconComponent
                      className={cn('h-[17px] w-[17px]', !folder.color && iconColor)}
                      style={folder.color ? { color: folder.color } : undefined}
                    />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent className="text-xs">Change project icon and color</TooltipContent>
            </Tooltip>
            <PopoverContent className="w-80 p-4" align="start">
              <div className="space-y-4">
                <div className="font-medium text-sm">Edit Icon & Color</div>
                <ProjectIconPicker
                  selectedIcon={editIcon}
                  selectedColor={editColor}
                  onIconChange={setEditIcon}
                  onColorChange={setEditColor}
                />
                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowIconPicker(false)}
                  >
                    Cancel
                  </Button>
                  <Button size="sm" onClick={handleSaveIconColor}>
                    Save
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {folder.usageProjectId && (
            <Popover open={showBudgetPopover} onOpenChange={setShowBudgetPopover}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    if (folder.usageProjectId && onOpenBudgetProject) {
                      e.preventDefault();
                      setShowBudgetPopover(false);
                      onOpenBudgetProject(folder.usageProjectId);
                    }
                  }}
                  onMouseEnter={() => setShowBudgetPopover(true)}
                  className="absolute right-11 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                  aria-label={`Budget: ${budgetProject?.name || 'Selected budget'}`}
                >
                  <WalletCards className="h-4 w-4" />
                  <span
                    className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full ring-1 ring-background"
                    style={{ backgroundColor: budgetColor }}
                  />
                </button>
              </PopoverTrigger>
              <PopoverContent
                className="w-56 p-3"
                side="right"
                align="center"
                onOpenAutoFocus={(event) => event.preventDefault()}
                onMouseEnter={() => setShowBudgetPopover(true)}
                onMouseLeave={() => setShowBudgetPopover(false)}
              >
                <div className="space-y-2">
                  <div className="text-[11px] font-medium uppercase text-muted-foreground">Budget project</div>
                  <div className="truncate text-sm font-semibold text-foreground">{budgetProject?.name || 'Selected budget'}</div>
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    onClick={() => {
                      setShowBudgetPopover(false);
                      if (folder.usageProjectId) {
                        onOpenBudgetProject?.(folder.usageProjectId);
                      }
                    }}
                  >
                    Open in Project Management
                  </button>
                </div>
              </PopoverContent>
            </Popover>
          )}
          <DropdownMenu>
            <SidebarRowOptions label="Project actions" detail={tasks.length} />
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onSelect={() => {
                setNewName(folder.name);
                setIsRenaming(true);
              }}>
                <Pencil className="h-3.5 w-3.5 mr-2" />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowBudgetDialog(true)}>
                <WalletCards className="h-3.5 w-3.5 mr-2" />
                Assign budget
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => setShowDeleteConfirm(true)}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5 mr-2" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Folder Contents */}
        <AnimatePresence>
          {folder.isExpanded && tasks.length > 0 && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="ml-[15px] border-l border-border/70 pl-2">
                {tasks.map((task) => (
                  <ConversationListItem key={task.id} task={task} draggable />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Rename Dialog */}
      <Dialog open={isRenaming} onOpenChange={setIsRenaming}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Label htmlFor="rename-input" className="sr-only">Project name</Label>
            <Input
              id="rename-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Project name"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleRename();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsRenaming(false)}>
              Cancel
            </Button>
            <Button onClick={handleRename} disabled={!newName.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showBudgetDialog} onOpenChange={setShowBudgetDialog}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Assign Budget Project</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-4">
            <p className="text-sm text-muted-foreground">
              Tasks in "{folder.name}" will inherit this budget project. Existing tasks in this project are re-tagged for usage reports.
            </p>
            <Label htmlFor={`budget-project-${folder.id}`}>Budget project</Label>
            <select
              id={`budget-project-${folder.id}`}
              value={budgetProjectId}
              onChange={(event) => setBudgetProjectId(event.target.value)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">No budget project</option>
              {usageProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowBudgetDialog(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleSaveBudgetProject()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Delete Project</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to delete "{folder.name}"?
              {tasks.length > 0 && (
                <span className="block mt-2">
                  The {tasks.length} task{tasks.length > 1 ? 's' : ''} in this project will be moved
                  to the main list.
                </span>
              )}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeleteConfirm(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
