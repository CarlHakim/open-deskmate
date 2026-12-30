'use client';

import { Button } from '@/components/ui/button';
import {
Dialog,
DialogContent,
DialogHeader,
DialogTitle,
} from '@/components/ui/dialog';
import {
DropdownMenu,
DropdownMenuContent,
DropdownMenuItem,
DropdownMenuLabel,
DropdownMenuRadioGroup,
DropdownMenuRadioItem,
DropdownMenuSeparator,
DropdownMenuSub,
DropdownMenuSubContent,
DropdownMenuSubTrigger,
DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { createPortal } from 'react-dom';
import { getAccomplish } from '@/lib/accomplish';
import { isAgentCharacterAvatar } from '@/lib/agent-character-gallery';
import { analytics } from '@/lib/analytics';
import { APP_COMMAND_EVENTS } from '@/lib/app-commands';
import {
normalizeSelectedModel,
SELECTED_MODEL_CHANGED_EVENT,
} from '@/lib/selected-model-events';
import { cn } from '@/lib/utils';
import { useAgentStore } from '@/stores/agentStore';
import { useFolderStore } from '@/stores/folderStore';
import { useTaskStore } from '@/stores/taskStore';
import { useUsageProjectStore } from '@/stores/usageProjectStore';
import type { ProviderConfig, SelectedModel, Task } from '@accomplish/shared';
import { Check, ChevronDown, GripVertical, Settings } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useBuildNavigation } from './BuildNavigation';
import { AgentAvatarIcon } from './AgentAvatarPicker';
import ChatSidebar, { MAX_VISIBLE_PROJECTS, SidebarFooter } from './ChatSidebar';
import CreateFolderDialog from './CreateFolderDialog';
import { DeferredProjectManagementDialog as ProjectManagementDialog, DeferredSearchAuditDialog as SearchAuditDialog, DeferredSettingsDialog as SettingsDialog } from './DeferredDialogs';
import { getIconByName } from './ProjectIconPicker';

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google AI',
  xai: 'xAI',
  ollama: 'Ollama',
};

function isPictureAvatar(avatar: string | undefined, imageDataUrl: string | undefined): boolean {
  return Boolean(imageDataUrl || isAgentCharacterAvatar(avatar));
}

const CHAT_SIDEBAR_WIDTH_KEY = 'open-deskmate-chat-sidebar-width';
const CHAT_SIDEBAR_DEFAULT_WIDTH = 306;
const CHAT_COLLAPSED_KEY = 'open-deskmate-chat-sidebar-collapsed';
const CHAT_SIDEBAR_MIN_WIDTH = 220;
const CHAT_SIDEBAR_MAX_WIDTH = 460;

function clampSidebarWidth(value: number): number {
  return Math.max(CHAT_SIDEBAR_MIN_WIDTH, Math.min(CHAT_SIDEBAR_MAX_WIDTH, Math.round(value)));
}

function readChatSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(CHAT_SIDEBAR_WIDTH_KEY);
    const parsed = raw ? Number(raw) : Number.NaN;
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : CHAT_SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return CHAT_SIDEBAR_DEFAULT_WIDTH;
  }
}

function formatSelectedModelLabel(model: SelectedModel | null | undefined): string {
  if (!model) return 'Global default';
  const providerId = typeof model.provider === 'string' ? model.provider.trim() : '';
  const modelFullId = typeof model.model === 'string' ? model.model.trim() : '';
  if (!providerId && !modelFullId) return 'Global default';

  let modelName = modelFullId;
  const providerPrefix = providerId ? `${providerId}/`.toLowerCase() : '';
  if (providerPrefix && modelFullId.toLowerCase().startsWith(providerPrefix)) {
    modelName = modelFullId.slice(providerPrefix.length);
  }

  const providerLabel = PROVIDER_LABELS[providerId.toLowerCase()] || providerId;
  return providerLabel ? `${providerLabel}: ${modelName}` : modelName;
}

export default function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [showSettings, setShowSettings] = useState(false);
  const [showSearchAudit, setShowSearchAudit] = useState(false);
  const [showProjectManagement, setShowProjectManagement] = useState(false);
  const [projectManagementInitialProjectId, setProjectManagementInitialProjectId] = useState<string | null>(null);
  const [pendingSettingsSectionQuery, setPendingSettingsSectionQuery] = useState('');
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(() => {
    try { return window.localStorage.getItem(CHAT_COLLAPSED_KEY) === 'true'; } catch { return false; }
  });
  const toggleChatSidebar = () => {
    setChatCollapsed(!chatCollapsed);
    try { window.localStorage.setItem(CHAT_COLLAPSED_KEY, String(!chatCollapsed)); } catch { /* use in-memory state */ }
  };
  const [showReorderDialog, setShowReorderDialog] = useState(false);
  const [reorderList, setReorderList] = useState<string[]>([]);
  const [reorderDragId, setReorderDragId] = useState<string | null>(null);
  const [reorderTargetId, setReorderTargetId] = useState<string | null>(null);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [providerCatalog, setProviderCatalog] = useState<ProviderConfig[]>([]);
  const [globalSelectedModel, setGlobalSelectedModel] = useState<SelectedModel | null>(null);
  const [apiKeyStatus, setApiKeyStatus] = useState<Record<string, { exists: boolean; prefix?: string }>>({});
  const [agentModelUpdating, setAgentModelUpdating] = useState(false);
  const [chatSidebarWidth, setChatSidebarWidth] = useState(readChatSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [appVersion, setAppVersion] = useState('');

  const tasks = useTaskStore(state => state.tasks);
  const permissionRequest = useTaskStore(state => state.permissionRequest);
  const loadTasks = useTaskStore(state => state.loadTasks);
  const updateTaskStatus = useTaskStore(state => state.updateTaskStatus);
  const addTaskUpdate = useTaskStore(state => state.addTaskUpdate);
  const insertTask = useTaskStore(state => state.insertTask);
  const openLauncher = useTaskStore(state => state.openLauncher);
  const setTaskFolder = useTaskStore(state => state.setTaskFolder);
  const clearCurrentTask = useTaskStore(state => state.clearCurrentTask);
  const { folders, loadFolders, reorderFolders } = useFolderStore();
  const { agents, activeAgentId, defaultAgentId, loadAgents, setActiveAgent, upsertAgent } = useAgentStore();
  const { loadProjects: loadUsageProjects } = useUsageProjectStore();
  const activeAgent = agents.find((agent) => agent.id === activeAgentId);
  const isBuildModeRoute = location.pathname === '/build';

  const accomplish = getAccomplish();

  const openProjectManagement = (projectId?: string | null) => {
    setProjectManagementInitialProjectId(projectId || null);
    setShowProjectManagement(true);
  };

  const startSidebarResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isBuildModeRoute) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = chatSidebarWidth;
    setSidebarResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const nextWidth = clampSidebarWidth(startWidth + moveEvent.clientX - startX);
      setChatSidebarWidth(nextWidth);
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      const finalWidth = clampSidebarWidth(startWidth + upEvent.clientX - startX);
      setChatSidebarWidth(finalWidth);
      try {
        window.localStorage.setItem(CHAT_SIDEBAR_WIDTH_KEY, String(finalWidth));
      } catch {
        // Ignore storage failures.
      }
      setSidebarResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  const resetSidebarWidth = () => {
    setChatSidebarWidth(CHAT_SIDEBAR_DEFAULT_WIDTH);
    try {
      window.localStorage.setItem(CHAT_SIDEBAR_WIDTH_KEY, String(CHAT_SIDEBAR_DEFAULT_WIDTH));
    } catch {
      // Ignore storage failures.
    }
  };

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks, activeAgentId]);

  useEffect(() => {
    loadFolders();
  }, [loadFolders, activeAgentId]);

  // Web sends an invalidation only. Reload the active agent's folder list,
  // assignment map and compact conversation rows without opening any chat.
  useEffect(() => accomplish.onFoldersChanged?.(() => {
    void Promise.all([loadFolders(), loadTasks()]).catch(() => {
      console.warn('Could not refresh conversation folders.');
    });
  }), [accomplish, loadFolders, loadTasks]);

  useEffect(() => {
    void loadUsageProjects(true);
  }, [loadUsageProjects]);

  useEffect(() => {
    let cancelled = false;
    void accomplish.getVersion()
      .then((version) => {
        if (!cancelled) setAppVersion(version);
      })
      .catch(() => {
        if (!cancelled) setAppVersion('');
      });
    return () => {
      cancelled = true;
    };
  }, [accomplish]);

  useEffect(() => {
    const handleOpenSettings = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail as { query?: unknown } | undefined : undefined;
      setPendingSettingsSectionQuery(typeof detail?.query === 'string' ? detail.query : '');
      setShowSettings(true);
    };
    window.addEventListener('opendeskmate:open-settings', handleOpenSettings as EventListener);
    return () => {
      window.removeEventListener('opendeskmate:open-settings', handleOpenSettings as EventListener);
    };
  }, []);

  useEffect(() => {
    const handleSearchOpen = () => setShowSearchAudit(true);
    window.addEventListener(APP_COMMAND_EVENTS.searchOpen, handleSearchOpen);
    return () => window.removeEventListener(APP_COMMAND_EVENTS.searchOpen, handleSearchOpen);
  }, []);

  const sortedFolders = useMemo(() => [...folders].sort((a, b) => a.order - b.order), [folders]);

  // Subscribe to task status changes (queued -> running) and task updates (complete/error)
  // This ensures sidebar always reflects current task status
  useEffect(() => {
    const unsubscribeStatusChange = accomplish.onTaskStatusChange?.((data) => {
      updateTaskStatus(data.taskId, data.status);
    });

    const unsubscribeTaskUpdate = accomplish.onTaskUpdate((event) => {
      addTaskUpdate(event);
    });

    const unsubscribeTaskCreated = accomplish.onTaskCreated?.((task) => {
      insertTask(task as Task);
    });

    return () => {
      unsubscribeStatusChange?.();
      unsubscribeTaskUpdate();
      unsubscribeTaskCreated?.();
    };
  }, [updateTaskStatus, addTaskUpdate, insertTask, accomplish]);

  const handleNewConversation = () => {
    analytics.trackNewTask();
    clearCurrentTask();
    window.dispatchEvent(new CustomEvent('opendeskmate:new-chat-task'));
    navigate('/');
  };

  const handleAgentSwitch = async (agentId: string) => {
    if (!agentId || agentId === activeAgentId) return;
    try {
      await setActiveAgent(agentId);
      clearCurrentTask();
      window.dispatchEvent(new CustomEvent('opendeskmate:new-chat-task'));
      if (!isBuildModeRoute) navigate('/');
    } catch (error) {
      console.error('Failed to switch agent:', error);
    }
  };

  useEffect(() => {
    if (!agentMenuOpen) return;
    let cancelled = false;

    void (async () => {
      try {
        const [providers, selected, keys] = await Promise.all([
          accomplish.listModelProviders(),
          accomplish.getSelectedModel(),
          accomplish.getAllApiKeys(),
        ]);
        if (cancelled) return;
        setProviderCatalog(Array.isArray(providers) ? providers : []);
        setGlobalSelectedModel((selected as SelectedModel | null) ?? null);
        setApiKeyStatus(keys ?? {});
      } catch {
        if (cancelled) return;
        setProviderCatalog([]);
        setApiKeyStatus({});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accomplish, agentMenuOpen]);

  useEffect(() => {
    const handleSelectedModelChanged = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      setGlobalSelectedModel(normalizeSelectedModel(detail));
    };
    window.addEventListener(SELECTED_MODEL_CHANGED_EVENT, handleSelectedModelChanged);
    return () => {
      window.removeEventListener(SELECTED_MODEL_CHANGED_EVENT, handleSelectedModelChanged);
    };
  }, []);

  const quickSwitchProviders = useMemo(
    () => providerCatalog.filter((provider) => {
      const hasModels = Array.isArray(provider.models) && provider.models.length > 0;
      if (!hasModels) return false;
      if (provider.requiresApiKey === false || provider.id === 'ollama') return true;
      return Boolean(apiKeyStatus?.[provider.id]?.exists);
    }),
    [apiKeyStatus, providerCatalog]
  );

  const quickSwitchValue = activeAgent?.selectedModel?.model || '__global__';

  const handleQuickAgentModelSwitch = async (selection: SelectedModel | null) => {
    if (!activeAgent || agentModelUpdating) return;
    setAgentModelUpdating(true);
    try {
      await upsertAgent({
        id: activeAgent.id,
        name: activeAgent.name,
        roleName: activeAgent.roleName,
        description: activeAgent.description,
        avatar: activeAgent.avatar,
        avatarColor: activeAgent.avatarColor,
        avatarImageDataUrl: activeAgent.avatarImageDataUrl,
        workspaceRoot: activeAgent.workspaceRoot,
        systemPromptAppend: activeAgent.systemPromptAppend,
        selectedModel: selection,
        agenticLoopEnabled: activeAgent.agenticLoopEnabled,
        agenticLoopMaxIterations: activeAgent.agenticLoopMaxIterations,
        agenticLoopTimeoutMs: activeAgent.agenticLoopTimeoutMs,
        heartbeatEnabled: activeAgent.heartbeatEnabled,
        heartbeatIntervalSeconds: activeAgent.heartbeatIntervalSeconds,
        heartbeatScheduleMode: activeAgent.heartbeatScheduleMode,
        heartbeatIntervalMinutes: activeAgent.heartbeatIntervalMinutes,
        heartbeatDailyTime: activeAgent.heartbeatDailyTime,
        heartbeatTimeZone: activeAgent.heartbeatTimeZone,
        heartbeatWindowEnabled: activeAgent.heartbeatWindowEnabled,
        heartbeatWindowStartTime: activeAgent.heartbeatWindowStartTime,
        heartbeatWindowEndTime: activeAgent.heartbeatWindowEndTime,
        heartbeatPrompt: activeAgent.heartbeatPrompt,
        autoSkillEnabled: activeAgent.autoSkillEnabled,
        autoSkillAutoPromoteLowRisk: activeAgent.autoSkillAutoPromoteLowRisk,
      });
    } finally {
      setAgentModelUpdating(false);
    }
  };

  // Open reorder dialog
  const openReorderDialog = () => {
    setReorderList(sortedFolders.map((f) => f.id));
    setShowReorderDialog(true);
  };

  // Reorder dialog drag handlers
  const handleReorderDragStart = (folderId: string) => {
    setReorderDragId(folderId);
  };

  const handleReorderDragOver = (folderId: string) => {
    if (reorderDragId && reorderDragId !== folderId) {
      setReorderTargetId(folderId);
    }
  };

  const handleReorderDragEnd = () => {
    if (reorderDragId && reorderTargetId && reorderDragId !== reorderTargetId) {
      const newOrder = [...reorderList];
      const draggedIndex = newOrder.indexOf(reorderDragId);
      const targetIndex = newOrder.indexOf(reorderTargetId);

      if (draggedIndex !== -1 && targetIndex !== -1) {
        newOrder.splice(draggedIndex, 1);
        newOrder.splice(targetIndex, 0, reorderDragId);
        setReorderList(newOrder);
      }
    }
    setReorderDragId(null);
    setReorderTargetId(null);
  };

  const saveReorder = () => {
    reorderFolders(reorderList);
    setShowReorderDialog(false);
  };

  const getFolderById = (id: string) => folders.find((f) => f.id === id);
  const buildNavigation = useBuildNavigation();
  useEffect(() => {
    useBuildNavigation.setState({ openAgentMenu: () => setAgentMenuOpen(true) });
    return () => useBuildNavigation.setState({ openAgentMenu: undefined });
  }, []);
  const agentMenu = (
    <DropdownMenuContent align="start" className="w-60">
      <DropdownMenuLabel className="pb-1 text-[11px] uppercase tracking-wider text-muted-foreground/80">
        Quick Model
      </DropdownMenuLabel>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className="gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm">Model</div>
            <div className="truncate text-[11px] text-muted-foreground">
              {activeAgent?.selectedModel
                ? formatSelectedModelLabel(activeAgent.selectedModel)
                : `Global (${formatSelectedModelLabel(globalSelectedModel)})`}
            </div>
          </div>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-72">
          <DropdownMenuRadioGroup
            value={quickSwitchValue}
            onValueChange={(value) => {
              if (value === quickSwitchValue) return;
              if (value === '__global__') {
                void handleQuickAgentModelSwitch(null);
                return;
              }
              const selectedProvider = quickSwitchProviders.find((provider) => (
                provider.models.some((model) => model.fullId === value)
              ));
              if (!selectedProvider) return;
              const selectedModel = selectedProvider.models.find((model) => model.fullId === value);
              if (!selectedModel) return;
              void handleQuickAgentModelSwitch({
                provider: selectedProvider.id,
                model: selectedModel.fullId,
              });
            }}
          >
            <DropdownMenuRadioItem value="__global__" disabled={agentModelUpdating}>
              <div className="min-w-0">
                <div className="text-sm">Use global default</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {formatSelectedModelLabel(globalSelectedModel)}
                </div>
              </div>
            </DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {quickSwitchProviders.map((provider) => (
              <DropdownMenuSub key={provider.id}>
                <DropdownMenuSubTrigger className="text-sm">
                  {provider.name}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-72">
                  <DropdownMenuRadioGroup
                    value={quickSwitchValue}
                    onValueChange={(value) => {
                      if (value === quickSwitchValue) return;
                      const selectedModel = provider.models.find((model) => model.fullId === value);
                      if (!selectedModel) return;
                      void handleQuickAgentModelSwitch({
                        provider: provider.id,
                        model: selectedModel.fullId,
                      });
                    }}
                  >
                    {provider.models.map((model) => (
                      <DropdownMenuRadioItem
                        key={model.fullId}
                        value={model.fullId}
                        disabled={agentModelUpdating}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm">{model.displayName}</div>
                          <div className="truncate text-[11px] text-muted-foreground">{model.fullId}</div>
                        </div>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
      <div className="px-2 py-1 text-xs font-medium text-muted-foreground/80 uppercase tracking-wider">
        Agents
      </div>
      {agents.map((agent) => {
        const isActive = agent.id === activeAgentId;
        const isDefault = agent.id === defaultAgentId;
        return (
          <DropdownMenuItem
            key={agent.id}
            onClick={() => {
              if (!isActive) {
                void handleAgentSwitch(agent.id);
              }
            }}
            className="flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-4 w-4 items-center justify-center">
                {isActive ? <Check className="h-4 w-4" /> : null}
              </span>
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center overflow-hidden rounded-md" style={{ backgroundColor: agent.avatarColor ? `${agent.avatarColor}15` : 'hsl(var(--muted))' }}>
                <AgentAvatarIcon avatar={agent.avatar} color={agent.avatarColor || 'hsl(var(--muted-foreground))'} imageDataUrl={agent.avatarImageDataUrl} className={isPictureAvatar(agent.avatar, agent.avatarImageDataUrl) ? 'h-full w-full' : 'h-6 w-6'} />
              </div>
              <div className="min-w-0">
                <div className="text-sm truncate">{agent.name}</div>
                <div className="text-xs text-muted-foreground truncate">{agent.roleName || agent.id}</div>
              </div>
            </div>
            {isDefault && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                Default
              </span>
            )}
          </DropdownMenuItem>
        );
      })}
      <DropdownMenuItem
        onClick={() => {
          setPendingSettingsSectionQuery('Agents');
          setShowSettings(true);
        }}
        className="flex items-center gap-2"
      >
        <Settings className="h-3.5 w-3.5" />
        Manage agents
      </DropdownMenuItem>
    </DropdownMenuContent>
  );

  return (
    <>
      {isBuildModeRoute ? (
        <>
          {buildNavigation.agent && createPortal(
            <DropdownMenu open={agentMenuOpen} onOpenChange={setAgentMenuOpen}>
              <TooltipProvider delayDuration={250}>
                <Tooltip disableHoverableContent>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button type="button" aria-label="Switch agent or model"
                        className="build-agent-trigger flex h-7 max-w-full items-center gap-1.5 rounded-md px-0.5 text-left hover:bg-accent focus-visible:bg-accent">
                        <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10"
                          style={activeAgent?.avatarColor ? { backgroundColor: activeAgent.avatarColor + '20' } : undefined}>
                          <AgentAvatarIcon avatar={activeAgent?.avatar} color={activeAgent?.avatarColor || 'hsl(var(--primary))'}
                            imageDataUrl={activeAgent?.avatarImageDataUrl}
                            className={isPictureAvatar(activeAgent?.avatar, activeAgent?.avatarImageDataUrl) ? 'size-full' : 'size-4'} />
                        </span>
                        <span className="build-agent-name min-w-0 truncate text-[13px] font-semibold">{activeAgent?.name || activeAgentId}</span>
                        <ChevronDown className="build-agent-chevron size-3.5 shrink-0 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="end" sideOffset={8} className="max-w-xs break-words border-border text-xs leading-relaxed">
                    <div className="font-semibold">{activeAgent?.name || activeAgentId}</div>
                    {activeAgent?.roleName && <div className="text-muted-foreground">{activeAgent.roleName}</div>}
                    <div>{buildNavigation.model || 'Global default'}</div>
                    <div className="text-muted-foreground">Switch agent or model</div>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              {agentMenu}
            </DropdownMenu>, buildNavigation.agent
          )}
          {buildNavigation.footer && createPortal(
            <div className={cn(buildNavigation.compact && '[&>footer]:border-0 [&>footer]:p-0')}>
              <SidebarFooter version="" collapsed={false} compact={buildNavigation.compact}
                onSettings={() => {
                  analytics.trackOpenSettings();
                  setPendingSettingsSectionQuery('');
                  setShowSettings(true);
                }}
                onProjects={openProjectManagement}
                onSearchAudit={() => setShowSearchAudit(true)}
              />
            </div>, buildNavigation.footer
          )}
        </>
      ) : (
        <div
          className={cn(
            'relative flex h-screen shrink-0 flex-col sidebar-modern',
            sidebarResizing ? '' : 'transition-[width] duration-200'
          )}
          style={{ width: chatCollapsed ? 56 : chatSidebarWidth }}
        >
          {!chatCollapsed && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize task sidebar"
              title="Drag to resize task sidebar"
              onPointerDown={startSidebarResize}
              onDoubleClick={resetSidebarWidth}
              className="absolute right-0 top-0 z-30 h-full w-2 translate-x-1 cursor-col-resize touch-none bg-transparent"
            />
          )}
          <ChatSidebar
            key={activeAgentId}
            agentId={activeAgentId}
            agent={activeAgent}
            version={appVersion}
            collapsed={chatCollapsed}
            compact={chatSidebarWidth < 260}
            onCollapse={toggleChatSidebar}
            tasks={tasks}
            permission={permissionRequest}
            folders={sortedFolders}
            onNewTask={handleNewConversation}
            onSearch={openLauncher}
            onSettings={(query = '') => {
              analytics.trackOpenSettings();
              setPendingSettingsSectionQuery(query);
              setShowSettings(true);
            }}
            onSearchAudit={() => setShowSearchAudit(true)}
            onProjects={openProjectManagement}
            onNewProject={() => setShowCreateFolder(true)}
            onReorder={openReorderDialog}
            onUnfile={(id) => setTaskFolder(id, null)}
            agentMenuOpen={agentMenuOpen}
            onAgentMenu={setAgentMenuOpen}
            agentMenu={agentMenu}
          />
        </div>
      )}

      <SettingsDialog
        open={showSettings}
        onOpenChange={setShowSettings}
        initialSectionQuery={pendingSettingsSectionQuery}
      />
      <SearchAuditDialog
        open={showSearchAudit}
        onOpenChange={setShowSearchAudit}
      />
      <ProjectManagementDialog
        open={showProjectManagement}
        onOpenChange={setShowProjectManagement}
        initialProjectId={projectManagementInitialProjectId}
      />
      <CreateFolderDialog open={showCreateFolder} onOpenChange={setShowCreateFolder} />

      {/* Reorder Projects Dialog */}
      <Dialog open={showReorderDialog} onOpenChange={setShowReorderDialog}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Reorder Projects</DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <p className="text-xs text-muted-foreground mb-4">
              Drag projects to reorder. The first {MAX_VISIBLE_PROJECTS} will appear in the sidebar.
            </p>

            {/* Visible in sidebar section */}
            <div className="mb-4">
              <div className="text-xs font-medium text-muted-foreground/70 uppercase tracking-wider mb-2 px-1">
                Visible in Sidebar
              </div>
              <div className="border border-border rounded-lg p-1 min-h-[60px] bg-accent/20">
                {reorderList.slice(0, MAX_VISIBLE_PROJECTS).map((folderId) => {
                  const folder = getFolderById(folderId);
                  if (!folder) return null;
                  const IconComponent = getIconByName(folder.icon || 'Folder');
                  return (
                    <div
                      key={folder.id}
                      draggable
                      onDragStart={() => handleReorderDragStart(folder.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        handleReorderDragOver(folder.id);
                      }}
                      onDragEnd={handleReorderDragEnd}
                      className={`flex items-center gap-2 px-2 py-2 rounded-lg cursor-grab active:cursor-grabbing transition-colors ${
                        reorderTargetId === folder.id ? 'bg-primary/10 border border-primary/30' : 'hover:bg-accent/60'
                      }`}
                    >
                      <GripVertical className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <div
                        className="flex items-center justify-center w-6 h-6 rounded-lg shrink-0"
                        style={{
                          backgroundColor: folder.color ? `${folder.color}20` : 'hsl(var(--muted) / 0.5)',
                        }}
                      >
                        <IconComponent
                          className="h-3.5 w-3.5"
                          style={{ color: folder.color || 'hsl(var(--muted-foreground))' }}
                        />
                      </div>
                      <span className="text-sm truncate flex-1">{folder.name}</span>
                    </div>
                  );
                })}
                {reorderList.length === 0 && (
                  <div className="text-xs text-muted-foreground text-center py-4">
                    No projects yet
                  </div>
                )}
              </div>
            </div>

            {/* See more section */}
            {reorderList.length > MAX_VISIBLE_PROJECTS && (
              <div>
                <div className="text-xs font-medium text-muted-foreground/70 uppercase tracking-wider mb-2 px-1">
                  In "See More" Menu
                </div>
                <div className="border border-dashed border-border rounded-lg p-1 min-h-[60px]">
                  {reorderList.slice(MAX_VISIBLE_PROJECTS).map((folderId) => {
                    const folder = getFolderById(folderId);
                    if (!folder) return null;
                    const IconComponent = getIconByName(folder.icon || 'Folder');
                    return (
                      <div
                        key={folder.id}
                        draggable
                        onDragStart={() => handleReorderDragStart(folder.id)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          handleReorderDragOver(folder.id);
                        }}
                        onDragEnd={handleReorderDragEnd}
                        className={`flex items-center gap-2 px-2 py-2 rounded-lg cursor-grab active:cursor-grabbing transition-colors ${
                          reorderTargetId === folder.id ? 'bg-primary/10 border border-primary/30' : 'hover:bg-accent/60'
                        }`}
                      >
                        <GripVertical className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <div
                          className="flex items-center justify-center w-6 h-6 rounded-lg shrink-0"
                          style={{
                            backgroundColor: folder.color ? `${folder.color}20` : 'hsl(var(--muted) / 0.5)',
                          }}
                        >
                          <IconComponent
                            className="h-3.5 w-3.5"
                            style={{ color: folder.color || 'hsl(var(--muted-foreground))' }}
                          />
                        </div>
                        <span className="text-sm truncate flex-1">{folder.name}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setShowReorderDialog(false)}>
              Cancel
            </Button>
            <Button onClick={saveReorder}>
              Save Order
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
