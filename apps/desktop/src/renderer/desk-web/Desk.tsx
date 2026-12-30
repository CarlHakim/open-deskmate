import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import {
  Activity as Pulse,
  BookOpen,
  Check,
  ChevronDown,
  CircleAlert,
  Columns2,
  Ellipsis,
  Files,
  Focus,
  FolderOpen,
  Hammer,
  History as HistoryIcon,
  Inbox,
  ListChecks,
  LockKeyhole,
  MessageSquare,
  Monitor,
  PanelLeftOpen,
  Plus,
  Settings as Gear,
  WifiOff,
  X,
} from 'lucide-react';
import { checkingResults, onRecoveryChange, stopChecking, type WebCall, type WebSession } from './api';
import { webBuildAccess } from '@shared/types/desk-web';
import { BuildAccess } from './ToolAccess';
import { displays, type Display } from '@/components/chat/rich/context';
import { Composer } from './Composer';
import {
  Activity,
  BudgetForm,
  BudgetNotice,
  Modal,
  OutputReview,
  Permissions,
  Plan,
  TokenButton,
} from './Controls';
import type { WebAllowance } from '@/lib/web-build-budget';
import { getChatBackground } from '@/lib/chat-backgrounds';
import { AgentSelector } from './AgentSelector';
import { BuildHistory, History, Sidebar } from './Navigation';
import { clearConversationWindow, readConversationWindow } from './conversation-window';
import { Memory } from './Memory';
import { BoardBudget } from './WorkItem';
import { SharedPlans } from './SharedPlans';
import { Planner, useAssistantDraft } from './AssistantDrafts';
import { Library, Projects, Settings, type Preferences, useInstall } from './Panels';
import { useAlerts, useContextEstimate, useConversation, useDraft, useRevision, useSnapshot } from './sync';
import {
  type Alert,
  type Catalog,
  type Chat,
  type Folders,
  type Handoff,
  type Mode,
  type Panel,
  type Project,
  type Proposal,
  type Upload,
  type View,
  active,
  editSummary,
  errorText,
  fileBase64,
  formatTokens,
  label,
  MAX_FILES,
  needsAttention,
  preference,
  remember,
  restoreChat,
  restoreTitle,
} from './web-state';
import './desk.css';
import { BuildStudio } from './BuildStudio';
import { BuildHints, BuildRail, usePaneSwipe } from './BuildNavigation';
import { StatusBar } from './ProjectOverview';
import { useBuildLayout, useDimension, type Destination } from './build-layout';
import { useInsights } from './build-insights';
import { useEditorGuard } from './editor-guard';
import { BuildGreeting, BuildStage, ActivityPicker } from './WebOperator';
import { Bot, ShieldCheck } from 'lucide-react';
import { WebBrand } from './WebBrand';

// Start fetching markdown and answer renderers while a new prompt is being
// written. A slow or disconnected device can still use the composer and Stop.
const transcript = () => import('./Conversation').then((module) => module.Conversation);
const workspace = () => import('./Tools').then((module) => module.Tools);

function usePanelModule<T>(load: () => Promise<T>, needed: boolean, name: string) {
  const [component, setComponent] = useState<T>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!needed || component || failed) return;
    let active = true;
    load().then(
      (loaded) => {
        if (active) setComponent(() => loaded);
      },
      () => {
        if (active) setFailed(true);
      }
    );
    return () => {
      active = false;
    };
  }, [load, needed, failed, component]);
  const placeholder = failed ? (
    <section className="od-welcome" role="alert">
      <p>Could not load {name}. Check your connection to the PC.</p>
      <button className="od-btn" onClick={() => setFailed(false)}>
        Try again
      </button>
    </section>
  ) : (
    <section className="od-welcome" role="status">
      Opening {name}…
    </section>
  );
  return [component, placeholder] as const;
}

const blank: Catalog = {
  agents: [],
  models: [],
  projects: [],
  prompts: [],
  connectors: [],
  schedules: [],
  diskFree: 0,
  uptime: 0,
};
const emptyHistory = { entries: [] as Chat[], folders: { folders: [], assignments: {} } as Folders };
const panelNames: Record<Panel, string> = {
  projects: 'Projects',
  activity: 'Activity',
  history: 'Conversations',
  buildHistory: 'Build history',
  workspace: 'Build tools',
  settings: 'Settings',
  inbox: 'Inbox',
  budget: 'Build task token allowance',
  library: 'Saved prompts & recipes',
};
const legacyTheme = 'open-deskmate-webchat-theme';
function restoredPreferences(id: string, key: string, mode: Mode): Preferences {
  const display = preference(key + 'display');
  return {
    theme: preference(id + 'theme') || preference(legacyTheme) || 'system',
    chatBackground: preference(id + 'chat-background') !== 'false',
    display: Object.hasOwn(displays, display) ? (display as Display) : mode === 'chat' ? 'automatic' : 'compact',
    activity: preference(key + 'activity') || 'working',
    low: preference(id + 'low') === 'true',
    alerts: preference(id + 'alerts')
      .split(',')
      .filter(Boolean) as Alert[],
  };
}
interface Props {
  call: WebCall;
  session: WebSession;
  revision: number;
  agentRevision?: number;
  online: boolean;
  logout: () => void;
  inboxRequest?: number;
}

export function Desk({ call, session, revision, agentRevision, online, logout, inboxRequest }: Props) {
  const device = 'odm.web.' + session.deviceId + '.';
  // Keep the editor's session key stable when the page wakes with unchanged
  // grants. A change to effective access must drop the old editor cache.
  const permissions = session.grants.join(',');
  const grants = useMemo(() => permissions.split(',').filter(Boolean), [permissions]);
  useEditorGuard(grants);
  const has = (grant: string) => session.grants.includes(grant);
  const [catalog, load] = useState<Catalog>(blank);
  const [updated, stamp] = useState('');
  const [index, reload] = useState(0);
  const refresh = useCallback(() => reload((i) => i + 1), []);
  const [link] = useState(readConversationWindow);
  const separateWindow = link !== undefined;
  const [agentId, changeAgent] = useState(() => (separateWindow ? '' : preference(device + 'agent')));
  const [model, setModel] = useState('');
  const [taskId, choose] = useState('');
  const [mode, changeMode] = useState<Mode>('chat');
  const [incognito, privateMode] = useState(false);
  const [projectId, project] = useState('');
  const [board, setBoard] = useState('');
  const [snapshot, setSnapshot] = useState<{ agentId: string; entries: Chat[]; folders: Folders }>();
  const { entries, folders } = snapshot?.agentId === agentId ? snapshot : emptyHistory;
  const [panel, setPanel] = useState<Panel>();
  const [previewCaption, setPreviewCaption] = useState<HTMLSpanElement | null>(null);
  const [requestedTool, requestTool] = useState<View>();
  const open = useCallback((target?: Panel, requested?: View) => {
    requestTool(requested);
    setPanel(target);
  }, []);
  const [historyDrawer, toggleHistory] = useState(false);
  const [focused, focus] = useState(false);
  const [collapsed, collapse] = useState(() => preference(device + 'collapsed') === 'true');

  const [thresholds, warn] = useState(() => [
    +preference(device + 'orange') || 15,
    +preference(device + 'red') || 5,
  ]);
  const [limit, setLimit] = useState<WebAllowance>();
  const [notice, note] = useState('');
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const checking = useSyncExternalStore(onRecoveryChange, checkingResults);
  const [newProject, create] = useState<Handoff | 'empty'>();
  const [includeAssets, setIncludeAssets] = useState(false);
  const [sources, setSources] = useState<Record<string, { token: string; paths: string[] }>>({});
  const [name, rename] = useState('');
  const [projectError, explain] = useState('');
  const [proposal, plan] = useState<{ value: Proposal; revision?: string; text: string }>();
  const [submitted, waitForReview] = useState<{ id: string; key: string; text: string; uploads: Upload[] }>();
  const [uploads, attach] = useState<Record<string, Upload[]>>({});
  const [seed, stage] = useState<{ id: string; prompt: string; files?: Upload[]; allowance?: WebAllowance }>();
  const input = useRef<HTMLTextAreaElement>(null);
  const lockRef = useRef(false);
  const restored = useRef(false);
  const install = useInstall();
  const agent = catalog.agents.find((a) => a.id === agentId);
  const agentName = agent?.name || 'Agent';
  const build = mode === 'build';
  const prefKey = device + agentId + '.' + mode + '.';
  const [prefs, setPrefs] = useState<Preferences>(() => restoredPreferences(device, prefKey, mode));
  const background = !build && prefs.chatBackground ? getChatBackground(agent?.chatBackgroundId) : null;
  const projects = catalog.projects.filter((item) => item.agentId === agentId);
  const buildChats = useMemo(() => entries.filter((t) => t.buildMode), [entries]);
  const live = useRevision(revision, prefs.low);
  const { page, pending, earlier, loading } = useConversation(call, taskId, live + index, online, fail, prefs.low);
  const task = page?.task;
  const outputReview =
    task?.status === 'interrupted' && task.result?.buildReview?.status === 'pending'
      ? task.result.buildReview
      : undefined;
  const { paths: changes, latest: lastEdit } = useMemo(
    () => editSummary(build && task ? task.messages : []),
    [build, task?.messages]
  );
  const running = pending?.running ?? active(task);
  const writable = has(mode) && (!build || has('files'));
  const canWrite = writable && (!taskId || !!task) && !(running && pending?.canRespond === false);
  const allowed = (action: string) => has(action) && !incognito;
  const projectKey = page?.projectId || projectId;
  const selectedProject = projects.find((p) => p.id === projectKey);
  const draftKey = taskId || (incognito ? 'private.' : 'new.') + mode + '.' + agentId + '.' + projectKey;
  const draft = useDraft(
    call,
    draftKey,
    !incognito && task && has('chat') && writable ? taskId : '',
    online,
    live + index,
    fail
  );
  const context = useContextEstimate(
    call,
    agentId,
    taskId,
    draft.text,
    canWrite && !incognito && !build && online && !busy
  );
  const files = uploads[draftKey] || [];
  const staged = build && !taskId && !incognito ? sources[projectKey] : undefined;
  const selectedModel = catalog.models.find((item) => item.provider + '\n' + item.model === model);
  const selectedAnswer =
    newProject && newProject !== 'empty'
      ? task?.messages.find((m) => m.type === 'assistant' && m.id === newProject.messageId)
      : undefined;
  const hasAssets =
    newProject &&
    newProject !== 'empty' &&
    (!!selectedAnswer?.attachments?.length ||
      /data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(newProject.source || '') ||
      /data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(selectedAnswer?.content || ''));
  function removeSource(id: string) {
    setSources((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }
  // Use live requests for the open conversation, including an explicit empty
  // list after a reply. All other conversations stay on summary data alone.
  const historyRows = useMemo(() => {
    if (!pending || incognito || !task || task.agentId !== agentId) return entries;
    const pendingAlerts: Chat['pendingAlerts'] = pending.requests.map((request) => ({
      key: request.alertKey ?? request.id,
      kind: request.type === 'question' ? 'question' : 'approval',
    }));
    return entries.map((entry) => (entry.id === task.id ? { ...entry, pendingAlerts } : entry));
  }, [entries, pending, incognito, task, agentId]);
  const count = historyRows.filter(needsAttention).length;
  useEffect(() => {
    if (inboxRequest) open('inbox');
  }, [inboxRequest]);
  useAlerts(entries, incognito ? undefined : task, pending, prefs.alerts);
  const version = {
    taskId,
    revision: pending?.revision,
    projectId: !incognito && projectKey ? projectKey : undefined,
  };
  const shared = { catalog, call, session, fail, note, online, refresh };
  const assistance = useAssistantDraft(
    draftKey,
    allowed('chat') &&
      canWrite &&
      !running &&
      !busy &&
      online &&
      !draft.conflict &&
      task?.privacyMode !== 'incognito',
    draft.text,
    insert,
    agentName
  );
  const toolOptions = webBuildAccess(grants);
  const layout = useBuildLayout(device, projectKey, grants, build);
  const operatorSize = useDimension(layout.layoutKey + 'operator', +preference(device + 'width') || 418, 316, 800);
  const insights = useInsights(call, layout.identity, projectKey, grants, changes, task, lastEdit);
  const showTools = layout.visible && !focused;
  const showProject = build && !!projectKey;
  const expandChat = () => {
    focus(!focused);
    toggleHistory(false);
  };
  const openAccess = () => open('workspace');
  const showActivity = () => open('activity');
  const chatOnly = () => {
    layout.hide();
    open(undefined);
  };
  const swipe = usePaneSwipe(
    showProject && layout.small && !panel && !focused && !newProject,
    layout,
    toolOptions
      .filter((t) => t.mode !== 'locked' && ['files', 'preview', 'checks'].includes(t.id))
      .map((t) => t.id),
    go,
    chatOnly
  );
  const projectActions = { data: insights, go, grants, access: openAccess, activity: showActivity };
  const [Conversation, openingConversation] = usePanelModule(transcript, !!taskId || !!draft.text, 'conversation');
  const [Tools, openingTools] = usePanelModule(workspace, showTools, 'Build tools');
  function update(partial: Partial<Preferences>) {
    setPrefs((prev) => ({ ...prev, ...partial }));
    if (partial.theme) remember(device + 'theme', partial.theme);
    if (partial.chatBackground !== undefined) remember(device + 'chat-background', String(partial.chatBackground));
    if (partial.display) remember(prefKey + 'display', partial.display);
    if (partial.activity) remember(prefKey + 'activity', partial.activity);
    if (partial.alerts) remember(device + 'alerts', partial.alerts.join(','));
    if (partial.low !== undefined) remember(device + 'low', String(partial.low));
  }
  useEffect(() => {
    setPrefs(restoredPreferences(device, prefKey, mode));
  }, [device, prefKey, mode]);
  useEffect(() => {
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () =>
      document.documentElement.classList.toggle(
        'dark',
        prefs.theme === 'dark' || (prefs.theme === 'system' && scheme.matches)
      );
    apply();
    scheme.addEventListener('change', apply);
    return () => {
      scheme.removeEventListener('change', apply);
      document.documentElement.classList.remove('dark');
    };
  }, [prefs.theme]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => note(''), 4000);
    return () => clearTimeout(timeout);
  }, [notice]);
  useEffect(() => {
    if (!online) return;
    let ignore = false;
    void call<Catalog>('catalog')
      .then((data) => {
        if (ignore) return;
        load(data);
        if (separateWindow && !restored.current) {
          if (link && data.agents.some((a) => a.id === link.agentId)) changeAgent(link.agentId);
          else {
            restored.current = true;
            clearConversationWindow();
            fail('This conversation is unavailable. Choose an agent to browse its conversations.');
          }
        } else {
          changeAgent((id) =>
            data.agents.some((a) => a.id === id) ? id : separateWindow ? '' : data.agents[0]?.id || ''
          );
        }
        stamp(new Date().toISOString());
      })
      .catch((err) => {
        if (!ignore) fail(errorText(err));
      });
    return () => {
      ignore = true;
    };
  }, [online, call, index, agentRevision, link, separateWindow]);
  const selectedAgent = useRef(agentId);
  selectedAgent.current = agentId;
  useSnapshot(online && agent ? agentId : '', live + index, async () => {
    try {
      const [history, info] = await Promise.all([
        call<Chat[]>('history', { agentId }),
        call<Folders>('folders', { agentId }),
      ]);
      if (selectedAgent.current !== agentId) return;
      // Inbox, alerts and workspace restore need both modes for this agent.
      // Only the conversation list and message search are scoped to a mode.
      const safe = history
        .filter(
          (t) => t.agentId === agentId && !t.hiddenFromHistory && !t.parentTaskId && t.privacyMode !== 'incognito'
        )
        .map(restoreTitle);
      setSnapshot({ agentId, entries: safe, folders: info });
      stamp(new Date().toISOString());
      if (!restored.current) {
        restored.current = true;
        if (separateWindow) {
          const target = link?.agentId === agentId && safe.find((t) => t.id === link.taskId && !t.buildMode);
          if (target) select(target);
          else {
            clearConversationWindow();
            fail('This conversation is unavailable. Choose another chat from history.');
          }
          return;
        }
        const recent = restoreChat(safe, preference(device + 'last'));
        // Restore the workspace only. Loading a past Build transcript, its
        // permissions and its draft requires an explicit chat selection.
        if (recent?.buildMode) {
          fresh('build', projects.find((p) => p.id === recent.projectId)?.id);
        } else if (recent) select(recent);
        else if (!preference(device + 'last') && preference(device + 'restore-project') === 'yes') {
          const id = preference(device + agentId + '.project');
          if (projects.some((p) => p.id === id)) fresh('build', id);
        }
      }
    } catch (error) {
      if (selectedAgent.current === agentId) fail(errorText(error));
    }
  });
  useEffect(() => {
    if (!agentId) return;
    if (!separateWindow) remember(device + 'agent', agentId);
    setModel(preference(device + agentId + '.model'));
  }, [agentId, device, separateWindow]);
  useEffect(() => {
    if (!seed || seed.id !== projectKey || taskId) return;
    if (seed.allowance !== undefined) setLimit(seed.allowance);
    if (seed.prompt) draft.change([draft.text, seed.prompt].filter(Boolean).join('\n\n'));
    if (seed.files?.length)
      attach((prev) => ({ ...prev, [draftKey]: [...(prev[draftKey] || []), ...seed.files!] }));
    stage(undefined);
    input.current?.focus();
  }, [seed, projectKey, draft.change, draft.text, draftKey, taskId]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // Inline answer previews also use an open dialog element. Only an
      // expanded preview or a real modal should block global shortcuts.
      if (document.querySelector('dialog[open]:not(.ra-frame), dialog.ra-frame[data-expanded="true"]')) return;
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (panel) open(undefined);
        else if (focused) focus(false);
        else if (historyDrawer) toggleHistory(false);
        else if (layout.expanded) layout.expand();
        else if (layout.drawer && !layout.small) layout.closeDrawer();
        else layout.hide();
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault();
        open('history');
      }
      if (event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        focus((v) => !v);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [panel, focused, layout, historyDrawer]);
  useEffect(() => {
    // Follow the visible viewport when the phone keyboard is open.
    const viewport = window.visualViewport;
    const adjust = () => {
      if (!viewport || viewport.scale !== 1) return;
      document.documentElement.style.setProperty('--web-height', viewport.height + 'px');
    };
    adjust();
    viewport?.addEventListener('resize', adjust);
    return () => {
      viewport?.removeEventListener('resize', adjust);
      document.documentElement.style.removeProperty('--web-height');
    };
  }, []);

  function switchContext() {
    if (lockRef.current) return false;
    restored.current = true;
    if (incognito) {
      draft.forget(draftKey);
      attach((values) => {
        const next = { ...values };
        delete next[draftKey];
        return next;
      });
    }
    open(undefined);
    plan(undefined);
    fail('');
    setLimit(undefined);
    return true;
  }
  function rememberChat(id: string, privateChat = false) {
    if (separateWindow) {
      if (!id || link?.taskId !== id || link.agentId !== agentId) clearConversationWindow();
    } else if (!privateChat) remember(device + 'last', id);
  }
  function fresh(next: Mode, id = '', privateChat = false) {
    if (!switchContext()) return;
    changeMode(next);
    choose('');
    project(id);
    privateMode(privateChat);
    toggleHistory(false);
    if (!privateChat && !separateWindow) {
      remember(device + 'restore-project', next === 'build' && id ? 'yes' : '');
      if (next === 'build' && id) remember(device + agentId + '.project', id);
    }
    if (next === 'chat') focus(false);
    if (next === 'build' && layout.small && id === projectKey) layout.hide();
    rememberChat('', privateChat);
    input.current?.focus();
  }
  function select(chat: Chat) {
    if (!switchContext()) return;
    changeMode(chat.buildMode ? 'build' : 'chat');
    choose(chat.id);
    project(chat.projectId || '');
    privateMode(false);
    setBoard(chat.usageProjectId || '');
    rememberChat(chat.id);
    toggleHistory(false);
    if (chat.buildMode) {
      if (chat.projectId && !separateWindow) remember(device + agentId + '.project', chat.projectId);
      if (layout.small) layout.hide(chat.projectId);
      else if (layout.expanded) layout.expand();
    }
    if (!chat.buildMode) focus(false);
  }
  function pick(item: Project) {
    if (busy) return;
    transferBuildDraft(item.id);
    fresh('build', item.id);
    if (requestedTool) {
      focus(false);
      if (!layout.open(requestedTool, item.id)) open('workspace', requestedTool);
    }
  }
  function transferBuildDraft(id: string) {
    if (!build || projectKey || taskId || (!draft.text && !files.length && limit === undefined)) return;
    stage({ id, prompt: draft.text, files, allowance: limit });
    draft.forget(draftKey);
    attach((values) => {
      const next = { ...values };
      delete next[draftKey];
      return next;
    });
  }
  function tool(next: View) {
    go(next);
  }
  function go(next: Destination, path?: string) {
    const permission = toolOptions.find((t) => t.id === next);
    if (permission?.mode === 'locked') {
      open('workspace', permission.id);
      return;
    }
    if (next === 'split' && (!has('files') || !has('preview'))) {
      open('workspace', has('files') ? 'preview' : 'files');
      return;
    }
    if (!build || !projectKey) {
      open('projects', permission?.id);
      return;
    }
    focus(false);
    toggleHistory(false);
    open(undefined);
    layout.open(next, projectKey, path);
  }
  function stagePrompt(value: string) {
    if (!canWrite || busy || draft.conflict) return;
    if (layout.small) layout.hide();
    else if (layout.expanded) layout.expand();
    insert(value);
    window.requestAnimationFrame(() => input.current?.focus());
  }
  function insert(value: string) {
    draft.change(draft.text ? draft.text + '\n\n' + value : value);
    open(undefined);
    input.current?.focus();
  }
  function beginProject(source: Handoff | 'empty') {
    setIncludeAssets(
      source !== 'empty' && (!source.source || source.language === 'image' || /data:image\//i.test(source.source))
    );
    rename('');
    explain('');
    create(source);
  }
  async function command<T>(execute: () => Promise<T>, done: (result: T) => void, reject = fail) {
    if (lockRef.current) return false;
    if (!online) {
      reject('Reconnect before sending this request.');
      return false;
    }
    lockRef.current = true;
    lock(true);
    fail('');
    note('');
    try {
      const result = await execute();
      lockRef.current = false;
      done(result);
      refresh();
      return true;
    } catch (error) {
      reject(errorText(error));
      refresh();
      return false;
    } finally {
      lockRef.current = false;
      lock(false);
    }
  }
  function manage(op: string, input: Record<string, unknown>) {
    return command(
      () => call(op, { ...input, agentId }),
      () => {
        if (op === 'delete' && input.taskId === taskId) {
          draft.forget(taskId);
          fresh(mode, projectKey);
        }
        note(op === 'delete' ? 'Conversation deleted.' : 'Saved on PC.');
      }
    );
  }
  function record(op: string, data: Record<string, unknown> = {}) {
    void command(
      () => call('task.' + op, { ...version, ...data }),
      () => {
        if (op === 'budget') open(undefined);
        if (op === 'recovery') insert('Continue the remaining work based on the reviewed state.');
        if (op === 'review' && !data.accept)
          insert(
            'Please address this feedback and verify the result.\n' +
              (data.feedback || outputReview?.criterion || '')
          );
      }
    );
  }
  function submitProject() {
    if (!newProject || !name.trim()) return;
    void command(
      () =>
        call<Project & { prompt?: string; staged?: string; stagedFiles?: string[] }>('newProject', {
          name: name.trim(),
          agentId,
          ...(newProject === 'empty' ? {} : { ...newProject, taskId }),
          ...(hasAssets ? { includeAssets } : {}),
        }),
      (result) => {
        create(undefined);
        const { id, agentId, name, staged, stagedFiles } = result;
        if (staged && stagedFiles) setSources((prev) => ({ ...prev, [id]: { token: staged, paths: stagedFiles } }));
        load((old) => ({
          ...old,
          projects: [...old.projects.filter((item) => item.id !== id), { id, agentId, name }],
        }));
        if (!result.prompt) transferBuildDraft(result.id);
        fresh('build', result.id);
        if (requestedTool) {
          focus(false);
          if (!layout.open(requestedTool, result.id)) open('workspace', requestedTool);
        }
        if (result.prompt) stage({ id: result.id, prompt: result.prompt });
        note(result.prompt ? 'Project created. Review the draft, then press Run.' : 'Project created on the PC.');
      },
      explain
    );
  }
  function upload(selected: File[]) {
    if (files.length + selected.length > MAX_FILES) return fail('Attach no more than 20 files to one message.');
    if (!has('upload') || !canWrite || !selected.length) return;
    void command(
      async () => {
        const list: Upload[] = [];
        for (const file of selected) {
          const { id } = await call<{ id: string }>('upload', { name: file.name, data: await fileBase64(file) });
          list.push({ name: file.name, id });
        }
        return list;
      },
      (received) => attach((prev) => ({ ...prev, [draftKey]: [...files, ...received] }))
    );
  }
  function send(approved?: Pick<Proposal, 'change' | 'check' | 'files'>, sharePlan = false) {
    if (submitted?.key === draftKey)
      return fail('This plan is awaiting review. Withdraw it before submitting a replacement.');
    if (approved && (proposal?.revision !== pending?.revision || proposal?.text !== draft.text)) {
      plan(undefined);
      fail('The request changed while you were reviewing it. Review the current draft and request a new plan.');
      return;
    }
    if (!canWrite || draft.conflict || !draft.text.trim() || busy || (running && !build)) return;
    if (build && !selectedProject) {
      open('projects');
      return;
    }
    if (!taskId && model && !selectedModel) {
      plan(undefined);
      return fail('Your saved model is unavailable. Select another model or the agent default before sending.');
    }
    const input = {
      ...version,
      agentId,
      prompt: draft.text,
      buildMode: build,
      privacyMode: incognito ? 'incognito' : 'normal',
      model:
        !taskId && selectedModel ? { provider: selectedModel.provider, model: selectedModel.model } : undefined,
      staged: staged?.token,
      attachmentIds: files.map((item) => item.id),
      usageProjectId: !incognito && !taskId && board ? board : undefined,
      approved,
      sharePlan,
      limit: build && !taskId ? limit : undefined,
    };
    const op = taskId ? (running ? 'task.correct' : 'task.continue') : 'task.start';
    void command(
      () => call<{ taskId?: string; plan?: Proposal; reviewId?: string }>(op, input),
      (result) => {
        if (result.plan) {
          plan({ value: result.plan, revision: pending?.revision, text: draft.text });
          return;
        }
        plan(undefined);
        if (result.reviewId) {
          waitForReview({ id: result.reviewId, key: draftKey, text: draft.text, uploads: files });
          note('Plan sent. On the PC, open Settings → OpenDeskMate Web.');
          return;
        }
        const next = result.taskId || taskId;
        if (!next) throw Error('Check the task history before trying again.');
        if (staged) removeSource(projectKey);
        void draft
          .sent()
          .catch(() => note('Message sent. A draft changed on another device and was kept for review.'));
        attach((values) => {
          const next = { ...values };
          delete next[draftKey];
          return next;
        });
        choose(next);
        rememberChat(next, incognito);
      },
      (value) => {
        plan(undefined);
        fail(value);
      }
    );
  }
  const history = {
    mode,
    entries: historyRows,
    folders,
    current: taskId,
    manage: has('history'),
    build: has('build'),
    update: manage,
    select,
    close: () => open(undefined),
    agentId,
    call: has('chat') && online && !incognito ? call : undefined,
  };
  function shell(target: Panel) {
    if (target === 'buildHistory')
      return (
        <BuildHistory
          key={agentId}
          agent={agentName}
          entries={buildChats}
          projects={projects}
          projectId={projectKey}
          current={taskId}
          disabled={busy || !online}
          select={select}
        />
      );
    if (target === 'history' || target === 'inbox')
      return (
        <History
          key={agentId + ':' + mode + ':' + target}
          {...history}
          inbox={target === 'inbox'}
          search={target === 'history'}
        />
      );
    if (target === 'budget')
      return (
        <BudgetForm
          budget={pending?.budget}
          initial={limit}
          busy={busy}
          thresholds={thresholds}
          revision={pending?.revision}
          allowed={has('build') && has('files') && (!taskId || (!!pending?.budget && has('increase')))}
          canIncrease={has('increase')}
          canDisable={has('unlimited')}
          change={(v) => {
            warn(v);
            remember(device + 'orange', String(v[0]));
            remember(device + 'red', String(v[1]));
            note('Warnings saved.');
            open(undefined);
          }}
          save={(value, resume) => {
            if (!taskId) {
              setLimit(value);
              plan(undefined);
              open(undefined);
            } else record('budget', { limit: value, resume });
          }}
        />
      );
    if (target === 'activity')
      return (
        <Activity
          task={task}
          pending={pending}
          paths={changes}
          busy={busy || !online}
          control={has('subagents') && writable ? (data) => record('subagent', data) : undefined}
        />
      );
    if (target === 'projects')
      return (
        <>
          {requestedTool && (
            <strong>Choose a project for {toolOptions.find((t) => t.id === requestedTool)?.label}</strong>
          )}
          {board && <BoardBudget key={board} board={board} call={call} offline={!online} />}
          <Projects
            {...shared}
            review={assistance.review}
            projects={projects}
            selected={projectKey}
            pick={pick}
            chat={(id) => fresh('chat', id)}
            create={() => beginProject('empty')}
            board={board}
            choose={setBoard}
          />
        </>
      );
    if (target === 'library')
      return (
        <>
          {assistance.review && agentId && (
            <Planner
              key={agentId}
              entries={entries}
              agent={agentId}
              build={has('build')}
              review={assistance.review}
            />
          )}
          <Library
            {...shared}
            build={build}
            canDraft={canWrite && !busy && !draft.conflict}
            draft={insert}
            review={assistance.review}
          />
        </>
      );
    if (target === 'workspace')
      return (
        <>
          <BuildAccess
            session={session}
            choose={tool}
            selection={selectedProject?.name}
            show={requestedTool}
            hasProjects={projects.length > 0}
          />
          {showProject && (
            <div className="od-row od-more-views">
              <button className="od-btn" onClick={() => go('overview')}>
                Overview
              </button>
              {has('files') && has('preview') && (!layout.small || layout.landscape) && (
                <button
                  className="od-btn"
                  aria-pressed={layout.panel === 'split'}
                  onClick={() => go(layout.panel === 'split' ? 'files' : 'split')}
                >
                  <Columns2 />
                  Split
                </button>
              )}
              <button className="od-btn" onClick={() => go('changes')}>
                Changes
              </button>
              <button className="od-btn" onClick={() => go('problems')}>
                Problems
              </button>
              {toolOptions.some((t) => t.id === 'preview' && t.mode === 'full') && (
                <button className="od-btn" onClick={() => go('logs')}>
                  Runtime logs
                </button>
              )}
              <button className="od-btn" onClick={layout.toggleDensity} aria-pressed={layout.compact}>
                Compact layout
              </button>
            </div>
          )}
        </>
      );
    return (
      <>
        <div className="od-row od-more-links">
          {build && (
            <>
              <button className="od-btn" onClick={() => open('buildHistory')}>
                <HistoryIcon />
                Build history
              </button>
              <button className="od-btn" onClick={() => open('projects')}>
                Projects
              </button>
              <button className="od-btn" onClick={showActivity}>
                Activity
              </button>
              <button className="od-btn" onClick={openAccess}>
                Build tools
              </button>
            </>
          )}
          <button className="od-btn" onClick={() => open('history')}>
            <MessageSquare />
            History
          </button>
          <button className="od-btn" onClick={() => open('inbox')}>
            <Inbox />
            Inbox
          </button>
          <button className="od-btn" onClick={() => open('library')}>
            <BookOpen />
            Prompts
          </button>
        </div>
        <Settings
          {...shared}
          prefs={prefs}
          update={update}
          updated={updated}
          active={entries.filter(active).length}
          install={install}
          logout={logout}
          draft={insert}
        />
        {agentId && !incognito && has('trusted') && has('files') && has('history') && (
          <Memory key={agentId} agentId={agentId} call={call} />
        )}
      </>
    );
  }
  return (
    <main
      className={[
        'od-app',
        build ? 'od-build' : '',
        build && layout.compact ? 'od-dense' : '',
        showTools && layout.expanded ? 'od-max-tool' : '',
        focused ? 'is-focus' : '',
        showTools ? 'with-tools' : '',
        collapsed ? 'no-side' : '',
      ].join(' ')}
      style={{ '--od-operator-width': operatorSize.value + 'px' } as CSSProperties}
    >
      {build && <BuildHints />}
      {!build && !focused && !collapsed && (
        <Sidebar
          start={() => fresh(mode, build ? projectKey : '')}
          build={build}
          open={open}
          hide={() => {
            collapse(true);
            remember(device + 'collapsed', 'true');
          }}
          count={count}
          device={session.name}
        >
          <History key={agentId} {...history} />
        </Sidebar>
      )}
      <section className="od-stage">
        <header className="od-header">
          {(build || collapsed || focused || layout.tablet) && <WebBrand />}
          <button
            className="od-icon od-reopen"
            aria-label="Open conversations"
            onClick={() => {
              if (window.matchMedia('(max-width: 1040px)').matches || focused) open('history');
              else {
                collapse(false);
                remember(device + 'collapsed', '');
              }
            }}
          >
            <PanelLeftOpen />
          </button>
          <div className="od-switch" aria-label="Workspace mode">
            <button
              aria-pressed={!build}
              onClick={() => {
                if (build) fresh('chat');
              }}
            >
              <MessageSquare />
              Chat<span> Mode</span>
            </button>
            <button
              aria-pressed={build}
              onClick={() => {
                if (!build) {
                  const saved = preference(device + agentId + '.project');
                  fresh('build', projects.some((p) => p.id === saved) ? saved : '');
                }
              }}
            >
              <Hammer />
              Build<span> Mode</span>
            </button>
          </div>
          {build && !layout.small && (
            <button className="od-quiet od-project-crumb" onClick={() => open('projects')}>
              <FolderOpen />
              <span>{selectedProject?.name || 'Choose a project'}</span>
              <ChevronDown />
            </button>
          )}
          <AgentSelector
            agents={catalog.agents}
            agentId={agentId}
            call={call}
            disabled={busy}
            select={(id) => {
              fresh(mode);
              changeAgent(id);
              setSnapshot(undefined);
              setBoard('');
            }}
          />
          <div className="od-header-end">
            {build && (!layout.small || showTools) && (
              <button
                className="od-icon od-project-access"
                aria-label="Tools"
                title="Build tools and project access"
                onClick={openAccess}
              >
                <ShieldCheck />
                <span>{has('trusted') ? 'Trusted access' : 'Project access'}</span>
              </button>
            )}
            <button
              className="od-quiet od-connection"
              title={online ? 'PC connected' : 'PC offline'}
              onClick={() => open('settings')}
            >
              <span className={'od-dot' + (online ? '' : ' offline')} />
              {online ? 'Connected' : 'Offline'}
            </button>
            {catalog.usage && (
              <button className="od-quiet od-usage" onClick={() => open('settings')}>
                {formatTokens.format(catalog.usage.totalTokens)} tokens today
              </button>
            )}
            <button
              className="od-icon"
              title="Focus mode"
              aria-label="Focus mode"
              aria-pressed={focused}
              onClick={expandChat}
            >
              <Focus />
              {build && <span className="od-focus-label">Focus</span>}
            </button>
            <button
              className="od-icon od-header-prefs"
              title="Settings"
              aria-label="Settings"
              onClick={() => open('settings')}
            >
              <Gear />
            </button>
          </div>
        </header>
        {checking ? (
          <div className="od-offline" role="status">
            Checking whether the PC received your action. Nothing will be sent again.
            <button type="button" className="od-btn" onClick={stopChecking}>
              Stop checking
            </button>
          </div>
        ) : (
          !online && (
            <div className="od-offline">
              <WifiOff />
              Connection lost. Work continues on the PC. Drafts will not send automatically.
            </div>
          )
        )}
        {!incognito && has('build') && has('files') && (
          <SharedPlans
            call={call}
            revision={live + index}
            online={online}
            canApprove={has('approve') && has('edit')}
            refresh={refresh}
            fail={fail}
            note={note}
            waiting={submitted?.id}
            settled={(id, next) => {
              if (submitted?.id !== id) return;
              waitForReview(undefined);
              if (!next) return note('The plan closed or expired. Check Build history before sending it again.');
              if (
                submitted.key === draftKey &&
                !lockRef.current &&
                draft.text === submitted.text &&
                !draft.conflict &&
                JSON.stringify(submitted.uploads) === JSON.stringify(files)
              ) {
                void draft.sent().catch(() => note('Your latest draft was kept.'));
                attach((old) => ({ ...old, [draftKey]: [] }));
                if (staged) removeSource(projectKey);
                choose(next);
                rememberChat(next);
              }
              note('Plan approved. The task is in Build history.');
            }}
          />
        )}
        <div className="od-workarea" {...swipe}>
          {build && !focused && !layout.small && (
            <BuildRail
              layout={layout}
              go={go}
              open={open}
              count={count}
              start={() => fresh('build', projectKey)}
              visible={showTools}
              drawer={historyDrawer}
              toggle={() => (layout.tablet ? open('history') : toggleHistory(!historyDrawer))}
            />
          )}
          {build && historyDrawer && !layout.tablet && !focused && (
            <>
              <button
                className="od-history-backdrop"
                aria-label="Close conversation list"
                onClick={() => toggleHistory(false)}
              />
              <Sidebar
                start={() => fresh(mode, projectKey)}
                build
                open={(target) => {
                  toggleHistory(false);
                  open(target);
                }}
                hide={() => toggleHistory(false)}
                count={count}
                device={session.name}
              >
                <History key={agentId} {...history} />
              </Sidebar>
            </>
          )}
          {showTools && (
            <BuildStudio
              key={layout.identity}
              {...projectActions}
              layout={layout}
              project={projectKey}
              call={call}
              operator={operatorSize}
              previewCaption={previewCaption}
              name={selectedProject?.name || 'Build project'}
              lowData={prefs.low}
              online={online}
              Tools={Tools}
              placeholder={openingTools}
              close={chatOnly}
              stop={running && writable ? () => record('stop') : undefined}
              busy={busy}
              tasks={buildChats.filter((t) => t.projectId === projectKey && !t.archived)}
              select={select}
              ask={canWrite && !busy && !draft.conflict ? stagePrompt : undefined}
              attachShot={
                online &&
                canWrite &&
                !running &&
                has('upload') &&
                !busy &&
                !draft.conflict &&
                !incognito &&
                files.length < MAX_FILES
                  ? (file, text) => {
                      stagePrompt(text);
                      upload([file]);
                    }
                  : undefined
              }
            />
          )}
          <section
            className={background ? 'od-chat od-chat-scene' : 'od-chat'}
            style={background ? ({ '--od-chat-image': `url("${background.src}")` } as CSSProperties) : undefined}
            inert={!!(showTools && (layout.small || layout.expanded))}
            aria-label={build ? 'AI Build Operator' : 'Chat'}
          >
            <header className="od-chathead">
              <button className="od-chatname" onClick={() => open('history')} title="Conversation history">
                {build && <Bot />}
                {incognito && <LockKeyhole />}
                {build ? (
                  <span>AI Build Operator</span>
                ) : incognito ? (
                  'Incognito'
                ) : task ? (
                  label(task)
                ) : (
                  'New conversation'
                )}
                <ChevronDown />
              </button>
              {build && (
                <button
                  className="od-quiet od-op-history"
                  aria-label="Build history"
                  aria-haspopup="dialog"
                  title="Open a previous Build chat"
                  onClick={() => open('buildHistory')}
                >
                  <HistoryIcon aria-hidden />
                  Build history
                </button>
              )}
              {build && (
                <button className="od-op-stage-btn" aria-label="Build activity" onClick={() => open('activity')}>
                  <BuildStage task={task} pending={pending} running={running} />
                </button>
              )}
              {!build && (
                <button
                  className="od-icon"
                  aria-label="Incognito"
                  title={incognito ? 'Leave Incognito' : 'Start a fresh Incognito chat'}
                  aria-pressed={incognito}
                  onClick={() => fresh('chat', '', !incognito)}
                >
                  <LockKeyhole />
                </button>
              )}
              {build && <ActivityPicker value={prefs.activity} change={(activity) => update({ activity })} />}
              <button className="od-icon" aria-label="Activity" title="Activity" onClick={() => open('activity')}>
                <Pulse />
              </button>
              <button
                className="od-icon"
                aria-label={build ? 'New Build task' : 'New chat'}
                title={build ? 'New Build task' : 'New chat'}
                onClick={() => fresh(mode, build ? projectKey : '')}
              >
                <Plus />
              </button>
            </header>
            {((build && layout.small) || (!build && selectedProject && !incognito)) && (
              <div className="od-projectbar">
                <button className="od-quiet" onClick={() => open('projects')}>
                  <FolderOpen />
                  <span>{selectedProject?.name || 'Choose a project'}</span>
                  <ChevronDown />
                </button>
                {changes.length > 0 && (
                  <button className="od-quiet shrink-0" onClick={() => open('activity')}>
                    <Files />
                    {changes.length} edited
                  </button>
                )}
                {build && (
                  <button className="od-btn" onClick={() => open('workspace')}>
                    Tools
                  </button>
                )}
              </div>
            )}
            {task && page && !Conversation ? (
              openingConversation
            ) : task && page && Conversation ? (
              <Conversation
                key={task.id}
                {...(build
                  ? {
                      pending,
                      activityPanel: showActivity,
                      showFile: has('files') ? (path: string) => go('files', path) : undefined,
                      gitFiles: has('files') ? insights.git?.files : undefined,
                      reviewFiles: () => go('changes'),
                      suggest: canWrite && !busy && !draft.conflict ? stagePrompt : undefined,
                    }
                  : {})}
                review={assistance.review}
                task={task}
                agent={agentName}
                running={running}
                call={call}
                catalog={catalog}
                canWrite={canWrite}
                canBuild={
                  allowed('build') &&
                  has('files') &&
                  has('edit') &&
                  projects.some((p) => p.workspace !== false) &&
                  task.status === 'completed'
                }
                canUpload={has('upload') && !running && !incognito}
                canSave={allowed('chat')}
                canSend={allowed('send') && writable}
                canSkill={has('trusted') && has('execute') && has('increase')}
                lowData={prefs.low}
                display={prefs.display}
                activity={prefs.activity}
                board={board}
                draft={insert}
                handoff={beginProject}
                useTool={tool}
                upload={upload}
                note={note}
                fail={fail}
                earlier={earlier}
                loading={loading}
                offset={page.offset}
                refresh={refresh}
              />
            ) : build && selectedProject && !taskId ? (
              <BuildGreeting
                name={layout.small ? 'Start a Build task' : selectedProject.name}
                writable={writable}
                disabled={busy || !!draft.conflict}
                insert={stagePrompt}
                projects={() => open('projects')}
                history={() => open('buildHistory')}
              />
            ) : (
              <section className="od-welcome">
                <div className="od-emblem">
                  {build ? <Hammer /> : incognito ? <LockKeyhole /> : <MessageSquare />}
                </div>
                <h1>
                  {taskId
                    ? 'Opening conversation…'
                    : build
                      ? 'What would you like to build?'
                      : incognito
                        ? 'A fresh conversation'
                        : 'How can I help?'}
                </h1>
                {!taskId && (
                  <>
                    <p>
                      {incognito
                        ? 'Only this session can see this chat. Previous conversations and shared drafts stay out.'
                        : !writable
                          ? build
                            ? 'This device can follow builds. Open Tools to see its permissions and how to change them on the PC.'
                            : 'Monitor active work and read conversations from this device.'
                          : build
                            ? selectedProject
                              ? 'Describe a change to ' + selectedProject.name + ' and how you want it checked.'
                              : 'Choose a workspace on your PC to get started.'
                            : 'Ask ' + agentName + ' a question or pick up a recent conversation.'}
                    </p>
                    <div className="od-row justify-center">
                      {build && (
                        <button className="od-btn" onClick={() => open('projects')}>
                          <FolderOpen />
                          Projects
                        </button>
                      )}
                      {!build && writable && !incognito && (
                        <button className="od-btn" onClick={() => open('library')}>
                          <BookOpen />
                          Use a prompt
                        </button>
                      )}
                      {!incognito && (
                        <button className="od-btn" onClick={() => open(build ? 'buildHistory' : 'history')}>
                          <MessageSquare />
                          {build ? 'Continue a build' : 'History'}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </section>
            )}
            <div className="od-response">
              {staged && (
                <div className="od-notice">
                  <details className="min-w-0 flex-1">
                    <summary className="cursor-pointer">Answer files · {staged.paths.length}</summary>
                    <p>These files stay in the project even if you remove them from this request.</p>
                    {staged.paths.map((path) => (
                      <div key={path} className="break-all">
                        {path}
                      </div>
                    ))}
                  </details>
                  <button
                    className="od-btn"
                    disabled={busy || submitted?.key === draftKey}
                    aria-label="Remove answer files from this request"
                    onClick={() => removeSource(projectKey)}
                  >
                    <X />
                  </button>
                </div>
              )}
              {outputReview && (
                <OutputReview
                  key={outputReview.id}
                  id={outputReview.id}
                  criterion={outputReview.criterion}
                  allowed={writable && has('approve')}
                  busy={!online || busy}
                  decide={(data) => record('review', data)}
                />
              )}
              {pending?.requests.map((request) => (
                <Permissions
                  key={request.id}
                  request={request}
                  answer={(value) => record('approval', value)}
                  disabled={busy || !online}
                  permitted={
                    pending.canRespond !== false && (request.type === 'question' ? writable : has('approve'))
                  }
                />
              ))}
              {pending?.budget && (
                <BudgetNotice
                  key={taskId}
                  budget={pending.budget}
                  running={running}
                  thresholds={thresholds}
                  open={() => open('budget')}
                />
              )}
              {pending?.budget?.paused && (
                <button className="od-notice" onClick={() => open('budget')}>
                  <CircleAlert />
                  Build paused. Review the allowance to resume.
                </button>
              )}
              {pending?.review && (
                <div className="od-notice">
                  Check the last action before continuing.
                  <button
                    className="od-btn"
                    disabled={!has('approve') || !writable || busy || !online}
                    onClick={() => record('recovery', { reviewId: pending.review?.id })}
                  >
                    Acknowledge review
                  </button>
                </div>
              )}
            </div>
            <Composer
              key={'composer:' + draftKey}
              input={input}
              text={draft.text}
              set={draft.change}
              conflict={draft.conflict}
              resolve={draft.resolve}
              busy={busy}
              working={running}
              canWrite={canWrite}
              canStop={writable}
              canUpload={has('upload') && canWrite && !running && !incognito}
              build={build}
              online={online}
              privateChat={incognito}
              disabled={
                !agent ||
                submitted?.key === draftKey ||
                !!pending?.requests.length ||
                !!pending?.budget?.paused ||
                !!pending?.review ||
                !!outputReview
              }
              upload={upload}
              files={files}
              remove={(id) => attach((old) => ({ ...old, [draftKey]: files.filter((item) => item.id !== id) }))}
              send={() => send()}
              stop={() => record('stop')}
              library={() => open('library')}
              prompts={allowed('chat') ? catalog.prompts : undefined}
              fail={fail}
              tools={
                <>
                  {taskId ? (
                    <button
                      className="od-quiet od-model"
                      onClick={() => note(task?.model || 'Model details are unavailable for this conversation.')}
                    >
                      <span>{task?.model || 'Task model'}</span>
                    </button>
                  ) : (
                    <select
                      aria-label="Model for new tasks"
                      title="Select model"
                      value={model}
                      disabled={busy}
                      onChange={(e) => {
                        setModel(e.target.value);
                        remember(device + agentId + '.model', e.target.value);
                      }}
                    >
                      <option value="">{agent?.model || 'Agent default'}</option>
                      {model && !selectedModel && (
                        <option value={model} disabled>
                          Model unavailable · choose another
                        </option>
                      )}
                      {catalog.models.map((item) => (
                        <option key={item.provider + '/' + item.model} value={item.provider + '\n' + item.model}>
                          {item.name} · {item.model}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    className="od-quiet"
                    title="Prompts and recipes"
                    aria-label="Prompts and recipes"
                    onClick={() => open('library')}
                  >
                    <BookOpen />
                  </button>
                  {build ? (
                    <TokenButton
                      budget={pending?.budget}
                      initial={limit}
                      thresholds={thresholds}
                      open={() => open('budget')}
                    />
                  ) : context ? (
                    <button
                      className="od-quiet"
                      onClick={() =>
                        note(
                          context.model +
                            ' · ' +
                            context.safeRemainingForReply.toLocaleString() +
                            ' tokens available for a reply'
                        )
                      }
                    >
                      Context {Math.round(100 * context.usedPct)}%
                    </button>
                  ) : (
                    <button className="od-quiet" onClick={() => open('settings')}>
                      {incognito
                        ? 'Private'
                        : draft.text
                          ? formatTokens.format(draft.text.length) + ' chars'
                          : session.profile}
                    </button>
                  )}
                </>
              }
            />
          </section>
        </div>
        {build && showProject && !layout.small && !focused && !layout.expanded && (
          <StatusBar {...projectActions} previewCaption={setPreviewCaption} />
        )}
        <nav className="od-bottom" aria-label="Mobile navigation">
          <button
            aria-pressed={!showTools && !panel}
            onClick={() => {
              if (showTools) chatOnly();
              else open('history');
            }}
          >
            <MessageSquare />
            Chat
          </button>
          {showProject ? (
            <button aria-pressed={showTools && layout.target === 'files'} onClick={() => go('files')}>
              <Files />
              Files
            </button>
          ) : (
            <button onClick={() => open('projects')}>
              <FolderOpen />
              Projects
            </button>
          )}
          <button
            aria-pressed={showTools && layout.target === 'preview'}
            onClick={() => {
              tool('preview');
            }}
          >
            <Monitor />
            Preview
          </button>
          {showProject ? (
            <button aria-pressed={showTools && layout.target === 'checks'} onClick={() => go('checks')}>
              <ListChecks />
              Checks
            </button>
          ) : (
            <button onClick={() => open('activity')}>
              <Pulse />
              Activity
            </button>
          )}
          <button onClick={() => open('settings')}>
            <Ellipsis />
            More
          </button>
        </nav>
      </section>
      {panel && (
        <Modal title={panelNames[panel]} close={() => open(undefined)}>
          {shell(panel)}
          {error && (
            <p role="alert" className="od-notice">
              {error}
            </p>
          )}
        </Modal>
      )}
      {assistance.dialog}
      {newProject && (
        <Modal
          title={newProject === 'empty' ? 'New Build project' : 'Build this project'}
          close={() => create(undefined)}
        >
          <p>
            Create a new folder in {agentName}’s working folder on the PC. Existing folders are never overwritten.
          </p>
          {newProject !== 'empty' && (
            <>
              <p>
                {newProject.source
                  ? 'The selected version, including any local edits, will be copied into this folder.'
                  : 'The original saved answer will be copied into this folder. To use an edited version, choose Build in that preview.'}{' '}
                Review the draft before starting the Build.
              </p>
              {hasAssets && (
                <label className="od-row">
                  <input
                    type="checkbox"
                    checked={includeAssets}
                    onChange={(e) => setIncludeAssets(e.target.checked)}
                  />
                  Include this answer’s images and data
                </label>
              )}
            </>
          )}
          <form
            className="od-sheet"
            onSubmit={(event) => {
              event.preventDefault();
              submitProject();
            }}
          >
            <label>
              New folder name
              <input
                className="od-input"
                autoFocus
                placeholder="My project"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            {projectError && <p role="alert">{projectError}</p>}
            <button className="od-btn primary" disabled={!name.trim() || busy}>
              Create and review
            </button>
          </form>
        </Modal>
      )}
      {proposal && (
        <Plan
          proposal={proposal.value}
          allowance={pending?.budget?.policy ?? pending?.budget?.limit ?? limit}
          allowed={has('approve')}
          busy={busy}
          approve={send}
          share={!submitted && !incognito && has('edit') ? (fields) => send(fields, true) : undefined}
          close={() => plan(undefined)}
        />
      )}
      {!panel && (error || notice) && (
        <div role={error ? 'alert' : 'status'} className={'od-toast' + (error ? ' error' : '')}>
          {error ? <CircleAlert /> : <Check />}
          {error || notice}
          <button
            className="od-icon"
            aria-label="Dismiss"
            onClick={() => {
              fail('');
              note('');
            }}
          >
            <X />
          </button>
        </div>
      )}
    </main>
  );
}
