import { useEffect, useMemo, useState, type ReactNode, type DragEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Bookmark,
  Briefcase,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileSearch,
  FolderPlus,
  Globe,
  GitBranch,
  GripVertical,
  Inbox,
  Monitor,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type { AgentProfile, Folder, PermissionRequest, Task } from '@accomplish/shared';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';
import { useAgentQuestionStore } from '@/stores/agentQuestionStore';
import { isAgentCharacterAvatar } from '@/lib/agent-character-gallery';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ScrollArea } from '@/components/ui/scroll-area';
import appFavicon from '../../../../resources/icon.png';
import { AgentAvatarIcon } from './AgentAvatarPicker';
import ConversationListItem, { getTaskDisplayTitle } from './ConversationListItem';
import FolderItem from './FolderItem';
import { recentChats } from '@/lib/chat-history';
import { ChatSidebarContext, chatChannelName, useChatSidebarPreferences } from './chat-sidebar-context';

export const MAX_VISIBLE_PROJECTS = 5;
const filters = [
  'All chats',
  'Active',
  'Completed',
  'Needs attention',
  'Messaging',
  'Stopped or failed',
] as const;
type Filter = (typeof filters)[number];
const shortcut =
  'flex h-[34px] w-full items-center gap-3 rounded-lg px-2.5 text-sm font-medium hover:bg-accent/70 focus-visible:bg-accent/70 transition-colors';
const smallButton =
  'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground';
const isActive = (task: Task) => ['running', 'pending', 'queued'].includes(task.status);

interface ChatSidebarProps {
  agentId: string;
  agent?: AgentProfile;
  version: string;
  tasks: Task[];
  folders: Folder[];
  permission?: PermissionRequest | null;
  collapsed: boolean;
  compact: boolean;
  onCollapse: () => void;
  agentMenu: ReactNode;
  agentMenuOpen: boolean;
  onAgentMenu: (open: boolean) => void;
  onNewTask: () => void;
  onSearch: () => void;
  onSettings: (query?: string) => void;
  onSearchAudit: () => void;
  onNewProject: () => void;
  onProjects: (id?: string) => void;
  onReorder: () => void;
  onUnfile: (taskId: string) => void;
}

function Section({
  title,
  expanded,
  onToggle,
  actions,
  children,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-border py-2">
      <div className="mb-0.5 flex h-7 items-center gap-0.5">
        <button
          type="button"
          className="flex h-full flex-1 items-center gap-1.5 rounded px-2 text-[11px] font-bold uppercase tracking-[0.13em] text-muted-foreground hover:text-foreground"
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {title}
          <ChevronDown className={cn('size-3.5 transition-transform', !expanded && '-rotate-90')} />
        </button>
        {actions}
      </div>
      {expanded && children}
    </section>
  );
}

function ChatInbox({
  items,
  collapsed,
  questions,
}: {
  items: Task[];
  collapsed: boolean;
  questions: ReadonlyMap<string, PermissionRequest>;
}) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Inbox"
              className={cn(
                shortcut,
                'relative data-[state=open]:bg-accent',
                collapsed && 'justify-center px-0',
              )}
            >
              <Inbox className="size-[18px]" />
              {!collapsed && 'Inbox'}
              {items.length > 0 && (
                <span
                  className={cn(
                    'ml-auto rounded-lg bg-amber-300 px-2 text-xs font-bold leading-5 text-amber-950 tabular-nums',
                    collapsed && 'absolute -right-1 -top-1 px-1 text-[10px] leading-4',
                  )}
                >
                  {items.length}
                </span>
              )}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-60 text-xs">
          Questions and approvals waiting for your response.
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={14}
        className="w-80 max-w-[90vw] p-2"
        aria-label="Inbox"
      >
        <h2 className="px-2 pt-1.5 text-sm font-semibold">Inbox</h2>
        <p className="px-2 pb-2 pt-1 text-xs text-muted-foreground">
          {items.length ? 'Select a chat to review its request.' : 'You’re all caught up.'}
        </p>
        <ScrollArea className="max-h-[55vh]">
          {items.map((task) => (
            <button
              type="button"
              className="block w-full rounded-lg px-2 py-2 text-left hover:bg-accent"
              key={task.id}
              onClick={() => {
                setOpen(false);
                navigate('/execution/' + task.id);
              }}
            >
              <span className="block truncate text-sm font-medium">{getTaskDisplayTitle(task)}</span>
              <span className="text-xs text-muted-foreground">
                {questions.has(task.id) ? 'Question from agent' : 'Approval requested'}
              </span>
            </button>
          ))}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

function RecentFilter({
  filter,
  onFilter,
  includeProjects,
  onIncludeProjects,
}: {
  filter: Filter;
  onFilter: (filter: Filter) => void;
  includeProjects: boolean;
  onIncludeProjects: (include: boolean) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            smallButton,
            (filter !== 'All chats' || includeProjects) && 'bg-primary/10 text-primary',
          )}
          title="Filter recent chats"
          aria-label="Filter recent chats"
        >
          <SlidersHorizontal className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={filter} onValueChange={(value) => onFilter(value as Filter)}>
          {filters.map((name) => (
            <DropdownMenuRadioItem value={name} key={name}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={includeProjects} onCheckedChange={onIncludeProjects}>
          Include project chats
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SidebarFooter({
  version,
  collapsed,
  compact,
  onSettings,
  onProjects,
  onSearchAudit,
}: Pick<
  ChatSidebarProps,
  'version' | 'collapsed' | 'compact' | 'onSettings' | 'onProjects' | 'onSearchAudit'
>) {
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const ThemeIcon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;
  const subagents = () => navigate('/subagents', { state: { from: location.pathname + location.search } });
  return (
    <footer
      className={cn(
        'flex shrink-0 items-center gap-0.5 border-t border-border px-3 py-2.5',
        compact && 'gap-1 px-2',
        collapsed && 'flex-col px-1',
      )}
    >
      <button
        type="button"
        data-testid="sidebar-settings-button"
        title="Settings"
        aria-label="Settings"
        onClick={() => onSettings()}
        className={cn(
          'flex h-8 items-center gap-2 rounded-lg px-2 text-sm font-medium hover:bg-accent',
          !collapsed && 'mr-auto',
        )}
      >
        <Settings className="size-[18px]" />
        {!collapsed && !compact && 'Settings'}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={smallButton} title="More tools" aria-label="More tools">
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuItem onSelect={subagents}>
            <GitBranch className="mr-2 size-4" />
            Subagents
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSearchAudit}>
            <FileSearch className="mr-2 size-4" />
            Search &amp; Audit
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onProjects()}>
            <Briefcase className="mr-2 size-4" />
            Project Management
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        title="Help"
        aria-label="Help"
        className={smallButton}
        onClick={() => navigate('/help')}
      >
        <CircleHelp className="size-[17px]" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" title={'Theme: ' + theme} aria-label="Theme" className={smallButton}>
            <ThemeIcon className="size-[17px]" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="w-40">
          {(['light', 'dark', 'system'] as const).map((name) => {
            const Icon = name === 'light' ? Sun : name === 'dark' ? Moon : Monitor;
            return (
              <DropdownMenuItem key={name} onSelect={() => setTheme(name)} className="gap-2 capitalize">
                <Icon className="size-4" />
                {name}
                {theme === name && <Check className="ml-auto size-4" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {version && !collapsed && (
        <span className="ml-1 shrink-0 text-[11px] tabular-nums text-muted-foreground">v{version}</span>
      )}
    </footer>
  );
}

export default function ChatSidebar(props: ChatSidebarProps) {
  const { agentId, agent, collapsed, compact, folders, tasks, permission, onNewTask } = props;
  const questions = useAgentQuestionStore((state) => state.byTask);
  const { rows, section, includeProjects, setIncludeProjects } = useChatSidebarPreferences(agentId);
  const [filter, setFilter] = useState<Filter>('All chats');
  const [showAll, setShowAll] = useState(false);
  const { pinnedIds } = rows;
  const chats = useMemo(() => recentChats(tasks, agentId), [tasks, agentId]);
  const pending = chats.filter(
    (task) =>
      questions.has(task.id) || permission?.taskId === task.id || task.status === 'waiting_permission',
  );
  const busy = chats.some(isActive);
  const byId = new Map(chats.map((task) => [task.id, task]));
  const pinned = Array.from(pinnedIds).flatMap((id) => byId.get(id) ?? []);
  const byFolder = new Map<string, Task[]>(folders.map((folder) => [folder.id, []]));
  for (const task of chats) {
    if (task.folderId) byFolder.get(task.folderId)?.push(task);
  }
  const recent = chats.filter((task) => {
    if (pinnedIds.has(task.id) || (!includeProjects && task.folderId && byFolder.has(task.folderId)))
      return false;
    switch (filter) {
      case 'Active':
        return isActive(task);
      case 'Completed':
        return task.status === 'completed';
      case 'Needs attention':
        return pending.includes(task);
      case 'Messaging':
        return Boolean(chatChannelName(task.id));
      case 'Stopped or failed':
        return ['interrupted', 'cancelled', 'failed'].includes(task.status);
      default:
        return true;
    }
  });
  const projectsSection = section('projects');
  const recentSection = section('recent');
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'n'
      )
        return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      event.preventDefault();
      onNewTask();
    }
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  }, [onNewTask]);

  function dropOutsideProject(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.classList.remove('bg-primary/10');
    const id = event.dataTransfer.getData('text/plain');
    if (byId.has(id)) props.onUnfile(id);
  }

  return (
    <TooltipProvider delayDuration={350}>
      <ChatSidebarContext.Provider value={rows}>
        <div
          className={cn(
            'flex shrink-0 items-center gap-2.5 px-4 py-2.5',
            compact && 'gap-1.5 px-2.5',
            collapsed && 'justify-center px-1',
          )}
        >
          {!collapsed && (
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className={cn('flex min-w-0 flex-1 items-center gap-2.5', compact && 'gap-1.5')}
                  aria-label={'Open Deskmate version ' + props.version}
                >
                  <img
                    src={appFavicon}
                    alt="Open Deskmate"
                    className={cn('size-9 shrink-0 object-contain', compact && 'size-7')}
                  />
                  <span
                    className={cn('truncate text-[19px] font-bold tracking-tight', compact && 'text-[15px]')}
                  >
                    <span className="text-primary dark:text-teal-300">Open</span>DeskMate
                  </span>
                </div>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                OpenDeskMate {props.version && 'v' + props.version}
              </TooltipContent>
            </Tooltip>
          )}
          <button
            type="button"
            aria-label={label}
            title={label}
            aria-expanded={!collapsed}
            onClick={props.onCollapse}
            className={cn(smallButton, 'no-drag border border-input')}
          >
            {collapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
          </button>
        </div>
        <div className={cn('flex shrink-0 flex-col gap-2.5 px-3 pb-2', collapsed && 'px-2')}>
          <DropdownMenu open={props.agentMenuOpen} onOpenChange={props.onAgentMenu}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="Switch agent"
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl border border-input bg-background/25 px-2.5 py-2 text-left hover:bg-accent/60',
                  collapsed && 'justify-center border-transparent bg-transparent p-0',
                )}
              >
                <span className="relative shrink-0">
                  <span
                    className="flex size-9 items-center justify-center overflow-hidden rounded-full bg-primary/10"
                    style={agent?.avatarColor ? { backgroundColor: agent.avatarColor + '25' } : undefined}
                  >
                    <AgentAvatarIcon
                      avatar={agent?.avatar}
                      color={agent?.avatarColor || 'hsl(var(--primary))'}
                      imageDataUrl={agent?.avatarImageDataUrl}
                      className={
                        agent?.avatarImageDataUrl || isAgentCharacterAvatar(agent?.avatar)
                          ? 'size-full'
                          : 'size-6'
                      }
                    />
                  </span>
                  {agent && (
                    <span
                      className={cn(
                        'absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-card',
                        pending.length ? 'bg-amber-400' : busy ? 'bg-sky-400' : 'bg-emerald-400',
                      )}
                      title={pending.length ? 'Needs attention' : busy ? 'Working' : 'Ready'}
                    />
                  )}
                </span>
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold leading-5">
                        {agent?.name || 'Agent'}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {agent?.roleName || agentId || 'main'}
                      </span>
                    </span>
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                  </>
                )}
              </button>
            </DropdownMenuTrigger>
            {props.agentMenu}
          </DropdownMenu>
          <Button
            type="button"
            data-testid="sidebar-new-task-button"
            title="New Task"
            aria-label="New task"
            aria-keyshortcuts="Control+N"
            onClick={onNewTask}
            className={cn(
              'h-10 w-full justify-start gap-2.5 rounded-[10px] font-bold has-[>svg]:px-3 dark:bg-teal-300 dark:hover:bg-teal-200',
              collapsed && 'justify-center has-[>svg]:px-0',
            )}
          >
            <Plus className="size-5" />
            {!collapsed && (
              <>
                New task<kbd className="ml-auto font-sans text-xs font-medium opacity-80">Ctrl N</kbd>
              </>
            )}
          </Button>
          <button
            type="button"
            onClick={props.onSearch}
            aria-label="Search chats"
            aria-keyshortcuts="Control+K"
            title="Search chats (Ctrl+K)"
            className={cn(
              shortcut,
              'h-9 border border-input bg-background/25 text-muted-foreground hover:text-foreground',
              collapsed && 'justify-center px-0',
            )}
          >
            <Search className="size-[18px]" />
            {!collapsed && (
              <>
                Search chats
                <kbd className="ml-auto rounded-md border border-input px-1.5 py-0.5 font-sans text-[11px]">
                  Ctrl K
                </kbd>
              </>
            )}
          </button>
        </div>
        <ScrollArea className={cn('min-h-0 flex-1 overflow-x-hidden px-3', collapsed && 'px-2')}>
          <nav aria-label="Chat tools" className="pb-2">
            <ChatInbox collapsed={collapsed} items={pending} questions={questions} />
            <button
              type="button"
              className={cn(shortcut, collapsed && 'justify-center px-0')}
              aria-label="Automations"
              title="Automations"
              onClick={() => props.onSettings('Automations')}
            >
              <Clock3 className="size-[18px]" />
              {!collapsed && 'Automations'}
            </button>
            <button
              type="button"
              className={cn(shortcut, collapsed && 'justify-center px-0')}
              aria-label="OpenDeskMate Web"
              title="OpenDeskMate Web"
              onClick={() => props.onSettings('OpenDeskMate Web')}
            >
              <Globe className="size-[18px]" />
              {!collapsed && 'OpenDeskMate Web'}
            </button>
            <button
              type="button"
              className={cn(shortcut, collapsed && 'justify-center px-0')}
              aria-label="Prompt library"
              title="Prompt library"
              onClick={() => props.onSettings('Saved Prompts & Recipes')}
            >
              <Bookmark className="size-[18px]" />
              {!collapsed && 'Prompt library'}
            </button>
          </nav>
          {!collapsed && (
            <>
              {pinned.length > 0 && (
                <Section title="Pinned" {...section('pinned')}>
                  {pinned.map((task) => (
                    <ConversationListItem key={task.id} task={task} pinnedRow />
                  ))}
                </Section>
              )}
              <Section
                title="Projects"
                {...projectsSection}
                actions={
                  <>
                    {folders.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="Project options"
                            title="Project options"
                            className={smallButton}
                          >
                            <MoreHorizontal className="size-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={props.onReorder}>
                            <GripVertical className="mr-2 size-4" />
                            Reorder
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => props.onProjects()}>
                            <Briefcase className="mr-2 size-4" />
                            Project Management
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    <button
                      type="button"
                      title="New Project"
                      aria-label="New Project"
                      className={smallButton}
                      onClick={() => {
                        if (!projectsSection.expanded) projectsSection.onToggle();
                        props.onNewProject();
                      }}
                    >
                      <FolderPlus className="size-[18px]" />
                    </button>
                  </>
                }
              >
                {folders.slice(0, showAll ? folders.length : MAX_VISIBLE_PROJECTS).map((folder) => (
                  <FolderItem
                    key={folder.id}
                    folder={folder}
                    tasks={byFolder.get(folder.id) ?? []}
                    onOpenBudgetProject={props.onProjects}
                  />
                ))}
                {folders.length > MAX_VISIBLE_PROJECTS && (
                  <button
                    type="button"
                    className={cn(shortcut, 'text-xs text-muted-foreground')}
                    aria-expanded={showAll}
                    onClick={() => setShowAll(!showAll)}
                  >
                    <MoreHorizontal className="size-4" />
                    {showAll
                      ? 'Show fewer'
                      : 'See more (' + (folders.length - MAX_VISIBLE_PROJECTS) + ' more)'}
                  </button>
                )}
                {!folders.length && (
                  <button
                    type="button"
                    onClick={props.onNewProject}
                    className={cn(shortcut, 'text-xs text-muted-foreground')}
                  >
                    Create a project
                  </button>
                )}
              </Section>
              <div
                className="rounded-lg transition-colors"
                onDragOver={(event) => {
                  event.preventDefault();
                  event.currentTarget.classList.add('bg-primary/10');
                }}
                onDragLeave={(event) => event.currentTarget.classList.remove('bg-primary/10')}
                onDrop={dropOutsideProject}
              >
                <Section
                  title="Recent chats"
                  {...recentSection}
                  actions={
                    <RecentFilter
                      filter={filter}
                      onFilter={(next) => {
                        if (!recentSection.expanded) recentSection.onToggle();
                        setFilter(next);
                      }}
                      includeProjects={includeProjects}
                      onIncludeProjects={setIncludeProjects}
                    />
                  }
                >
                  {filter !== 'All chats' && (
                    <button
                      type="button"
                      onClick={() => setFilter('All chats')}
                      className="mb-1 ml-2 rounded-md bg-accent px-2 py-1 text-xs text-accent-foreground"
                      aria-label="Clear chat filter"
                    >
                      {filter} ×
                    </button>
                  )}
                  {recent.map((task) => (
                    <ConversationListItem key={task.id} task={task} />
                  ))}
                  {!recent.length && (
                    <p className="px-2 py-3 text-xs text-muted-foreground">
                      {!chats.length
                        ? 'No conversations yet'
                        : filter !== 'All chats'
                          ? 'No matching chats'
                          : 'No other recent chats'}
                    </p>
                  )}
                </Section>
              </div>
            </>
          )}
        </ScrollArea>
        <SidebarFooter {...props} />
      </ChatSidebarContext.Provider>
    </TooltipProvider>
  );
}
