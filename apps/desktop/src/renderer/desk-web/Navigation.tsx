import { useEffect, useState, useRef } from 'react';
import type { WebCall } from './api';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  ExternalLink,
  FolderInput,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  Hammer,
  Inbox,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import { getIconByName, PROJECT_COLORS, PROJECT_ICONS } from '@/components/layout/ProjectIconPicker';
import { chatChannelName } from '@/components/layout/chat-sidebar-context';
import { activityDate, conversationIcon, shortAge } from '@/components/layout/conversation-appearance';
import { chatActivityTime } from '@/lib/chat-history';
import {
  active,
  type Chat,
  type ConversationFolder,
  type Folders,
  type Mode,
  type Project,
  label,
  needsAttention,
  pendingRequestLabel,
  stopped,
  time,
} from './web-state';
import { Modal } from './Controls';
import { WebBrand } from './WebBrand';
import { conversationWindowUrl } from './conversation-window';
import './chat-projects.css';

type Results = { results: { taskId: string; snippet: string }[]; cursor?: string };

// This picker only receives the summary rows already available to the sidebar.
// The selected task goes through Desk's usual paged read and permission checks.
export function BuildHistory({
  agent,
  entries,
  projects,
  projectId,
  current,
  disabled,
  select,
}: {
  agent: string;
  entries: Chat[];
  projects: Project[];
  projectId: string;
  current: string;
  disabled: boolean;
  select: (task: Chat) => void;
}) {
  const [query, search] = useState('');
  const [filter, choose] = useState('');
  const [archived, includeArchived] = useState(false);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const name = (t: Chat) => names.get(t.projectId || '') || 'Shared project';
  const date = (t: Chat) => t.lastActivityAt || t.completedAt || t.createdAt;
  const needle = query.trim().toLowerCase();
  const rows = entries
    .filter((t) => (archived || !t.archived) && (!filter || t.projectId === filter))
    .filter((t) => (label(t) + ' ' + name(t)).toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        Number(b.projectId === projectId) - Number(a.projectId === projectId) ||
        Number(!!b.pinned) - Number(!!a.pinned) ||
        date(b).localeCompare(date(a))
    );
  return (
    <div className="od-history od-build-history">
      <p>
        <strong>{agent}</strong> · Messages load when you open a chat.
      </p>
      <div className="od-find">
        <Search aria-hidden />
        <input
          type="search"
          aria-label="Search Build chats"
          placeholder="Search by title or project"
          value={query}
          maxLength={160}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div className="od-row od-history-controls">
        <select aria-label="Filter Build chats by project" value={filter} onChange={(e) => choose(e.target.value)}>
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.id === projectId ? ' · Current' : ''}
            </option>
          ))}
        </select>
        {(archived || entries.some((t) => t.archived)) && (
          <label className="od-option">
            <input type="checkbox" checked={archived} onChange={(e) => includeArchived(e.target.checked)} />
            Include archived
          </label>
        )}
      </div>
      <div className="od-history-list">
        {!rows.length && (
          <small className="od-empty">
            {entries.length ? 'No matching Build chats.' : 'No Build chats are available for this agent yet.'}
          </small>
        )}
        {rows.map((task) => (
          <div key={task.id} className={'od-recent' + (task.id === current ? ' chosen' : '')}>
            <button
              className="od-plain"
              aria-current={task.id === current ? 'true' : undefined}
              disabled={disabled}
              onClick={() => select(task)}
            >
              {task.pinned ? <Pin aria-label="Pinned" /> : <Hammer aria-hidden />}
              <span>
                {label(task)}
                <small>
                  {name(task)} · {task.status === 'cancelled' ? 'stopped' : task.status.replace('_', ' ')} ·{' '}
                  {time(date(task))}
                  {task.archived && ' · archived'}
                </small>
              </span>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function FolderEditor({
  folder,
  project,
  chat,
  close,
  save,
}: {
  folder?: ConversationFolder;
  project: boolean;
  chat?: Chat;
  close: () => void;
  save: (op: string, input: Record<string, unknown>) => Promise<boolean>;
}) {
  const [name, rename] = useState(folder?.name ?? '');
  const [icon, selectIcon] = useState(folder?.icon || 'Folder');
  const [color, selectColor] = useState(folder?.color ?? '');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const Icon = getIconByName(icon);
  const submit = async (remove = false) => {
    if (busy) return;
    if (remove && (!folder || !confirm('Delete “' + folder.name + '”? Its conversations will stay in history.')))
      return;
    const target = folder ? { folderId: folder.id, version: folder.version } : {};
    setBusy(true);
    try {
      const ok = remove
        ? await save('folder.delete', { ...target, confirm: true })
        : await save(folder ? 'folder.update' : 'folder.create', {
            ...target,
            name: name.trim(),
            icon,
            color: color || null,
          });
      if (ok) close();
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={
        project
          ? folder
            ? 'Edit chat project'
            : 'New chat project'
          : folder
            ? 'Edit conversation folder'
            : 'New conversation folder'
      }
      close={close}
    >
      {project &&
        (chat ? (
          <p>Move “{label(chat)}” into this new project.</p>
        ) : (
          <p>Group this agent’s conversations on Web and desktop. This won’t create a folder on your PC.</p>
        ))}
      <label>
        {project ? 'Project name' : 'Name'}
        <input
          className="od-input"
          autoFocus
          maxLength={100}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && name.trim()) void submit();
          }}
          value={name}
          onChange={(event) => rename(event.target.value)}
        />
      </label>
      <div className="od-row">
        <Icon size={28} style={{ color: color || undefined }} aria-hidden="true" />
        <label>
          Icon
          <select className="od-input" value={icon} onChange={(event) => selectIcon(event.target.value)}>
            {!PROJECT_ICONS.some((i) => i.name === icon) && <option value={icon}>{icon}</option>}
            {PROJECT_ICONS.map((i) => (
              <option key={i.name} value={i.name}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Colour
          <select className="od-input" value={color} onChange={(event) => selectColor(event.target.value)}>
            {color && !PROJECT_COLORS.some((c) => c.value === color) && <option value={color}>{color}</option>}
            {PROJECT_COLORS.map((c) => (
              <option key={c.name} value={c.value ?? ''}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {failed && (
        <small role="alert">
          Could not save this change. Check your access and reopen the {project ? 'project' : 'folder'} to review
          its latest version.
        </small>
      )}
      <div className="od-row">
        <button disabled={busy || !name.trim()} className="od-btn primary" onClick={() => void submit()}>
          {folder ? 'Save changes' : chat ? 'Create and move chat' : project ? 'Create project' : 'Create folder'}
        </button>
        {folder && (
          <button className="od-btn danger" disabled={busy} onClick={() => void submit(true)}>
            <Trash2 />
            {project ? 'Delete project' : 'Delete folder'}
          </button>
        )}
      </div>
    </Modal>
  );
}

export function History({
  mode,
  entries,
  folders,
  current,
  select,
  update,
  manage,
  build,
  close,
  search,
  inbox,
  agentId,
  call,
}: {
  mode: Mode;
  entries: Chat[];
  folders: Folders;
  current: string;
  select: (task: Chat) => void;
  manage: boolean;
  agentId?: string;
  call?: WebCall;
  build: boolean;
  close: () => void;
  search?: boolean;
  inbox?: boolean;
  update: (op: string, input: Record<string, unknown>) => Promise<boolean>;
}) {
  const [query, find] = useState('');
  const [requestedFilter, change] = useState('');
  const [edit, show] = useState<Chat>();
  const [action, setAction] = useState<'options' | 'rename' | 'project'>('options');
  const [expanded, setExpanded] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [title, rename] = useState('');
  const [editing, setEditing] = useState<{ agent?: string; folder?: ConversationFolder; chat?: Chat }>();
  const chatProjects = mode === 'chat' && !inbox;
  const projectCounts = new Map<string, number>();
  if (chatProjects)
    for (const task of entries) {
      const project = folders.assignments[task.id];
      if (project && !task.archived && !task.buildMode && task.privacyMode !== 'incognito')
        projectCounts.set(project, (projectCounts.get(project) || 0) + 1);
    }
  const createProject = (chat?: Chat) => {
    setExpanded(true);
    setEditing({ agent: agentId, chat });
  };
  const selectedFolder = folders.folders.find((f) => requestedFilter === 'folder:' + f.id);
  const hasRequests = inbox && entries.some(needsAttention);
  const filter =
    requestedFilter.startsWith('folder:') && !selectedFolder
      ? 'all'
      : requestedFilter || (hasRequests ? 'pending' : 'all');
  const caughtUp = inbox && !hasRequests && !query.trim() && (filter === 'all' || filter === 'pending');
  const SelectedIcon = getIconByName(selectedFolder?.icon || 'Folder');
  const [results, setResults] = useState<Results & { agent: string }>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const generation = useRef(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const hits = call && results?.agent === agentId ? results : undefined;
  const snippets = new Map(hits?.results.map((hit) => [hit.taskId, hit.snippet]));
  async function searchMessages(cursor?: string) {
    if (!call || !agentId || !query.trim() || busy) return;
    const id = ++generation.current;
    wait(true);
    fail('');
    try {
      const next = await call<Results>('search', {
        agentId,
        query: query.trim(),
        cursor,
        ...(!inbox && { mode }),
      });
      if (id === generation.current)
        setResults({
          ...next,
          agent: agentId,
          results: [...(cursor && hits ? hits.results : []), ...next.results],
        });
    } catch {
      if (id === generation.current) fail('Could not search older messages. Try again when connected.');
    } finally {
      if (id === generation.current) wait(false);
    }
  }
  const activity = new Map(
    entries.map((task) => [task.id, Math.max(chatActivityTime(task), Date.parse(task.lastActivityAt ?? '') || 0)])
  );
  const newestFirst = (a: Chat, b: Chat) => (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0);
  const filtered = entries
    .filter(
      (t) =>
        t.privacyMode !== 'incognito' &&
        (inbox || !!t.buildMode === (mode === 'build')) &&
        (filter === 'archived' ? t.archived : !t.archived) &&
        (filter !== 'pinned' || t.pinned) &&
        (filter !== 'build' || t.buildMode) &&
        (filter !== 'chat' || !t.buildMode) &&
        (filter !== 'running' || active(t)) &&
        (filter !== 'pending' || needsAttention(t)) &&
        (filter !== 'issues' || t.status === 'failed' || t.status === 'interrupted') &&
        (filter !== 'stopped' || stopped(t)) &&
        (filter !== 'done' || t.status === 'completed') &&
        (!filter.startsWith('folder:') || folders.assignments[t.id] === filter.slice(7)) &&
        (snippets.has(t.id) || (label(t) + ' ' + t.prompt).toLowerCase().includes(query.trim().toLowerCase()))
    )
    .sort((a, b) =>
      inbox
        ? Number(needsAttention(b)) - Number(needsAttention(a)) ||
          Number(active(b)) - Number(active(a)) ||
          newestFirst(a, b)
        : Number(!!b.pinned) - Number(!!a.pinned) || newestFirst(a, b)
    );
  async function act(op: string, extra: Record<string, unknown>) {
    if (!edit || saving) return;
    setSaving(true);
    setSaveError(false);
    try {
      if (await update(op, { taskId: edit.id, ...extra })) show(undefined);
      else setSaveError(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="od-history">
      <div className="od-find">
        <Search />
        <input
          type="search"
          aria-label="Search conversations"
          autoFocus={search}
          placeholder="Search conversations"
          value={query}
          maxLength={160}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) void searchMessages(hits?.cursor);
          }}
          onChange={(event) => {
            generation.current++;
            find(event.target.value);
            wait(false);
            setResults(undefined);
            fail('');
          }}
        />
      </div>
      {call && query.trim() && (!hits || hits.cursor) && (
        <button className="od-btn" disabled={busy} onClick={() => void searchMessages(hits?.cursor)}>
          {busy ? 'Searching…' : hits ? 'Search older messages' : 'Search inside messages'}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
      {chatProjects && (manage || folders.folders.length > 0) && !query.trim() && (
        <section className="od-chat-projects" aria-label="Chat projects">
          <div className="od-row">
            <button
              type="button"
              className="od-plain od-project-heading"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronDown /> : <ChevronRight />} Chat projects
            </button>
            {manage && (
              <button
                type="button"
                className="od-icon"
                title="New chat project"
                aria-label="New chat project"
                onClick={() => createProject()}
              >
                <FolderPlus />
              </button>
            )}
          </div>
          {expanded && (
            <div className="od-project-list">
              {!folders.folders.length && manage && (
                <button type="button" className="od-plain od-entry" onClick={() => createProject()}>
                  <Plus /> Create a project
                </button>
              )}
              {folders.folders.map((folder) => {
                const Icon = getIconByName(folder.icon);
                const current = selectedFolder?.id === folder.id;
                return (
                  <div key={folder.id} className="od-row">
                    <button
                      className="od-plain od-entry"
                      aria-pressed={current}
                      title={folder.name}
                      onClick={() => change(current ? 'all' : 'folder:' + folder.id)}
                    >
                      <Icon style={{ color: folder.color }} aria-hidden />
                      <span>{folder.name}</span>
                      <span className="od-count">{projectCounts.get(folder.id) ?? 0}</span>
                    </button>
                    {manage && (
                      <button
                        className="od-icon"
                        title="Edit chat project"
                        aria-label={'Edit project ' + folder.name}
                        onClick={() => setEditing({ agent: agentId, folder })}
                      >
                        <Pencil />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
      <div className="od-row od-history-controls">
        {selectedFolder && <SelectedIcon size={17} style={{ color: selectedFolder.color }} aria-hidden="true" />}
        <select
          style={{ minWidth: 0 }}
          aria-label="Filter conversations"
          value={filter}
          onChange={(event) => change(event.target.value)}
        >
          <option value="all">
            {inbox ? 'All conversations' : mode === 'build' ? 'Recent builds' : 'Recent conversations'}
          </option>
          <option value="pending">Questions and approvals</option>
          <option value="issues">Failed or interrupted</option>
          <option value="running">Running</option>
          <option value="stopped">Stopped</option>
          <option value="done">Completed</option>
          <option value="pinned">Pinned</option>
          {inbox && <option value="chat">Chat Mode</option>}
          {inbox && <option value="build">Build Mode</option>}
          <option value="archived">Archived</option>
          {folders.folders.map((folder) => (
            <option value={'folder:' + folder.id} key={folder.id}>
              {chatProjects ? 'Project' : 'Folder'} · {folder.name}
            </option>
          ))}
        </select>
        {manage && selectedFolder && (!chatProjects || query.trim() || !expanded) && (
          <button
            aria-label="Edit folder"
            title="Edit folder"
            className="od-icon"
            onClick={() => setEditing({ agent: agentId, folder: selectedFolder })}
          >
            <Pencil />
          </button>
        )}
        {manage && !chatProjects && (
          <button
            aria-label="New folder"
            title="New folder"
            className="od-icon"
            onClick={() => setEditing({ agent: agentId })}
          >
            <Plus />
          </button>
        )}
      </div>
      <div className="od-history-list">
        {caughtUp && <small className="od-empty">No pending questions or approvals.</small>}
        {!filtered.length && !caughtUp && (
          <small className="od-empty">
            {query.trim() || filter !== 'all' ? 'No matching conversations.' : 'No conversations here yet.'}
          </small>
        )}
        {filtered.map((task) => {
          const channel = !task.buildMode ? chatChannelName(task.id) : undefined;
          const status =
            inbox || active(task) || stopped(task) || task.status === 'failed'
              ? pendingRequestLabel(task) || (task.status === 'cancelled' ? 'stopped' : task.status.replace('_', ' '))
              : undefined;
          const detail = [channel, status].filter(Boolean).join(' · ');
          const timestamp = activity.get(task.id) || 0;
          const date = timestamp > 0 ? activityDate.format(timestamp) : '';
          return (
            <div key={task.id} className={'od-recent' + (task.id === current ? ' chosen' : '')}>
              <button
                className="od-plain"
                title={[channel, label(task), task.pinned && 'Pinned', date].filter(Boolean).join(' · ')}
                onClick={() => {
                  select(task);
                  close();
                }}
              >
                <span className="od-chat-kind" aria-hidden="true">
                  {task.buildMode ? <Hammer /> : conversationIcon(task.status, channel)}
                  {task.pinned && <Pin aria-label="Pinned" />}
                </span>
                <span>
                  {label(task)}
                  {snippets.has(task.id) && <small>{snippets.get(task.id)}</small>}
                  {detail && <small>{detail}</small>}
                </span>
              </button>
              {date && (
                <time dateTime={new Date(timestamp).toISOString()} title={date} aria-label={date}>
                  {shortAge(timestamp, now)}
                </time>
              )}
              {manage && (!task.buildMode || build) && (
                <button
                  className="od-quiet"
                  aria-label={'Manage ' + label(task)}
                  onClick={() => {
                    rename(label(task));
                    setAction('options');
                    setSaveError(false);
                    show(task);
                  }}
                >
                  <Ellipsis />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {manage && editing && editing.agent === agentId && (
        <FolderEditor
          folder={editing.folder}
          project={chatProjects || !!editing.chat}
          chat={editing.chat}
          close={() => setEditing(undefined)}
          save={async (op, input) => {
            const ok = await update(op, editing.chat ? { ...input, taskId: editing.chat.id } : input);
            if (ok && op === 'folder.delete') change('all');
            if (ok && editing.chat) show(undefined);
            return ok;
          }}
        />
      )}
      {manage && edit && !editing && !edit.buildMode && (
        <Modal
          title={
            action === 'project' ? 'Move to project' : action === 'rename' ? 'Rename chat' : 'Conversation options'
          }
          close={() => show(undefined)}
        >
          <div className="od-chat-menu">
            <strong title={label(edit)}>{label(edit)}</strong>
            {action === 'options' ? (
              <>
                <button
                  className="od-plain"
                  disabled={saving}
                  onClick={() => void act('organize', { pinned: !edit.pinned })}
                >
                  {edit.pinned ? <PinOff /> : <Pin />} {edit.pinned ? 'Unpin chat' : 'Pin chat'}
                </button>
                <button className="od-plain" disabled={saving} onClick={() => setAction('rename')}>
                  <Pencil /> Rename
                </button>
                {agentId && (
                  <a
                    className="od-plain"
                    href={conversationWindowUrl(agentId, edit.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => show(undefined)}
                  >
                    <ExternalLink /> Open in window
                  </a>
                )}
                <button className="od-plain" disabled={saving} onClick={() => setAction('project')}>
                  <FolderInput /> Move to project <ChevronRight />
                </button>
                <button
                  className="od-plain"
                  disabled={saving}
                  onClick={() => void act('organize', { archived: !edit.archived })}
                >
                  {edit.archived ? <ArchiveRestore /> : <Archive />} {edit.archived ? 'Restore' : 'Archive'}
                </button>
                <button
                  className="od-plain danger"
                  disabled={saving || active(edit)}
                  onClick={() => {
                    if (confirm('Permanently delete “' + label(edit) + '” from OpenDeskMate on every device?'))
                      void act('delete', { confirm: true });
                  }}
                >
                  <Trash2 /> Delete
                </button>
              </>
            ) : action === 'project' ? (
              <>
                <button className="od-plain new-project" disabled={saving} onClick={() => createProject(edit)}>
                  <FolderPlus /> New project
                </button>
                {folders.assignments[edit.id] && (
                  <button
                    className="od-plain"
                    disabled={saving}
                    onClick={() => void act('folder.assign', { folderId: null })}
                  >
                    <FolderOutput /> Move out of project
                  </button>
                )}
                {folders.folders.map((folder) => {
                  const Icon = getIconByName(folder.icon);
                  const current = folders.assignments[edit.id] === folder.id;
                  return (
                    <button
                      className="od-plain"
                      key={folder.id}
                      disabled={current || saving}
                      onClick={() => void act('folder.assign', { folderId: folder.id })}
                    >
                      <Icon style={{ color: folder.color }} aria-hidden />
                      {folder.name}
                      {current && <small>Current</small>}
                    </button>
                  );
                })}
              </>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (title.trim() && title.trim() !== label(edit)) void act('organize', { title: title.trim() });
                }}
              >
                <label>
                  Conversation name
                  <input
                    autoFocus
                    className="od-input"
                    maxLength={180}
                    value={title}
                    onChange={(e) => rename(e.target.value)}
                  />
                </label>
                <button
                  className="od-btn primary"
                  disabled={saving || !title.trim() || title.trim() === label(edit)}
                >
                  Rename
                </button>
              </form>
            )}
            {saveError && (
              <small role="alert">
                Could not save your change. Check the connection and your access to this chat.
              </small>
            )}
            {action !== 'options' && (
              <button
                className="od-btn"
                disabled={saving}
                onClick={() => {
                  setAction('options');
                  setSaveError(false);
                }}
              >
                Back
              </button>
            )}
          </div>
        </Modal>
      )}
      {manage && build && edit?.buildMode && (
        <Modal title="Organise conversation" close={() => show(undefined)}>
          <label>
            Conversation name
            <input className="od-input" maxLength={180} value={title} onChange={(e) => rename(e.target.value)} />
          </label>
          <button
            className="od-btn"
            disabled={!title.trim() || title === label(edit)}
            onClick={() => void act('organize', { title })}
          >
            <Pencil />
            Rename
          </button>
          <label>
            Move to folder
            <select
              className="od-input"
              value={folders.assignments[edit.id] || ''}
              onChange={(e) => void act('folder.assign', { folderId: e.target.value || null })}
            >
              <option value="">No folder</option>
              {folders.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <button className="od-btn" onClick={() => void act('organize', { pinned: !edit.pinned })}>
            {edit.pinned ? (
              <>
                <PinOff />
                Unpin
              </>
            ) : (
              <>
                <Pin />
                Pin
              </>
            )}
          </button>
          <button className="od-btn" onClick={() => void act('organize', { archived: !edit.archived })}>
            {edit.archived ? (
              <>
                <ArchiveRestore />
                Restore
              </>
            ) : (
              <>
                <Archive />
                Archive
              </>
            )}
          </button>
          <button
            className="od-btn danger"
            disabled={active(edit)}
            onClick={() => {
              if (confirm('Permanently delete “' + label(edit) + '” from OpenDeskMate on every device?'))
                void act('delete', { confirm: true });
            }}
          >
            <Trash2 />
            Delete conversation
          </button>
        </Modal>
      )}
    </div>
  );
}

export function Sidebar({
  children,
  start,
  build,
  open,
  hide,
  count,
  device,
}: {
  children: React.ReactNode;
  start: () => void;
  build: boolean;
  open: (target: 'settings' | 'inbox' | 'library' | 'projects') => void;
  hide: () => void;
  count: number;
  device: string;
}) {
  return (
    <aside className="od-side" aria-label="Workspace navigation">
      <div className="od-brand">
        <WebBrand />
        <button className="od-icon" title="Collapse sidebar" aria-label="Collapse sidebar" onClick={hide}>
          <PanelLeftClose />
        </button>
      </div>
      <button className="od-btn primary od-new" onClick={start}>
        <Plus />
        {build ? 'New Build task' : 'New chat'}
      </button>
      <button
        className="od-navitem"
        title="Conversations waiting for your answer or approval"
        aria-label={count ? `Inbox · ${count} waiting for your answer or approval` : 'Inbox'}
        onClick={() => open('inbox')}
      >
        <Inbox />
        Inbox{count > 0 && <span className="od-count">{count}</span>}
      </button>
      <button className="od-navitem" onClick={() => open('projects')}>
        <FolderOpen />
        Projects
      </button>
      <button className="od-navitem" onClick={() => open('library')}>
        <BookOpen />
        Prompts & recipes
      </button>
      {children}
      <button className="od-navitem od-settings" onClick={() => open('settings')}>
        <Settings />
        Settings<small>{device}</small>
      </button>
    </aside>
  );
}
