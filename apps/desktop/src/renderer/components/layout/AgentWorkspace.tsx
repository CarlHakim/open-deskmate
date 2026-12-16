import { useState, type ReactNode } from 'react';
import { Activity, ChevronRight, Copy, Ellipsis, Folder, Pencil, Plus, Power, Search, Stethoscope } from 'lucide-react';
import type { AgentProfile } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { isAgentCharacterAvatar } from '@/lib/agent-character-gallery';
import { AgentAvatarIcon } from './AgentAvatarPicker';
import './AgentWorkspace.css';

const tabs = {
  overview: 'Overview',
  tools: 'Tools & access',
  automation: 'Automation',
  learning: 'Learning',
  appearance: 'Appearance',
};
export type AgentTab = keyof typeof tabs;

interface Props {
  agents: AgentProfile[];
  selected?: AgentProfile;
  activeId?: string | null;
  defaultId?: string | null;
  status: ReadonlyMap<string, { status: string }>;
  model: string;
  heartbeat: string;
  tab: AgentTab;
  onTab: (tab: AgentTab) => void;
  editing: boolean;
  creating: boolean;
  renderEditor: () => ReactNode;
  help: ReactNode;
  runtime: ReactNode;
  checking: string | null;
  onSelect: (id: string) => void;
  onBuild: (source?: AgentProfile) => void;
  onEdit: (agent: AgentProfile, tab: AgentTab) => void;
  onActivate: (id: string) => void;
  onDefault: (id: string) => void;
  onDelete: (id: string) => void;
  onAlwaysOn: (agent: AgentProfile, enabled: boolean) => Promise<void>;
  onDiscovery: (agent: AgentProfile, enabled: boolean) => Promise<void>;
  onCheck: (agent: AgentProfile) => void;
}

function Portrait({ agent, large }: { agent: AgentProfile; large?: boolean }) {
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-muted ${large ? 'size-16' : 'size-10'}`}
      style={{ backgroundColor: agent.avatarColor ? agent.avatarColor + '15' : undefined }}>
      <AgentAvatarIcon avatar={agent.avatar} color={agent.avatarColor || 'hsl(var(--muted-foreground))'}
        imageDataUrl={agent.avatarImageDataUrl}
        className={agent.avatarImageDataUrl || isAgentCharacterAvatar(agent.avatar) ? 'size-full' : 'size-6'} />
    </span>
  );
}

function StatusDot({ status }: { status?: string }) {
  return <span aria-label={status || 'Status unknown'} role="img"
    className={`size-2 shrink-0 rounded-full ${status === 'ready' ? 'bg-success' : status === 'busy' ? 'bg-primary' : status === 'error' ? 'bg-destructive' : 'bg-muted-foreground/40'}`} />;
}

function Setting({ title, children, onClick }: { title: string; children: ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="min-w-0 text-left group">
    <span className="mb-1.5 block font-medium">{title}</span>
    <span className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-3 py-2.5 group-hover:border-primary/60">
      <span className="max-h-28 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </span>
  </button>;
}

function Summary({ p, agent, busy, toggle }: {
  p: Props; agent: AgentProfile; busy: boolean; toggle: (action: () => Promise<void>) => void;
}) {
  const edit = (tab: AgentTab) => p.onEdit(agent, tab);
  const status = p.status.get(agent.id)?.status ?? (agent.alwaysOnEnabled ? 'Enabled' : 'Off');
  const overview = p.tab === 'overview';
  const enabled = (value?: boolean) => value ? 'Enabled' : 'Disabled';
  return <div className="grid min-w-0 gap-4 text-sm">
    {overview && <>
      <Setting title="Workspace" onClick={() => edit('overview')}><Folder className="mr-2 inline size-4" />{agent.workspaceRoot || 'Default workspace'}</Setting>
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
        <Setting title="Model" onClick={() => edit('overview')}>{p.model}</Setting>
        <Setting title="Tool access" onClick={() => p.onTab('tools')}>{agent.deferredToolDiscoveryEnabled ? 'On demand' : 'Full mode'}</Setting>
      </div>
      <Setting title="Persona instructions" onClick={() => edit('overview')}>{agent.systemPromptAppend || 'Add instructions for this agent'}</Setting>
    </>}
    {p.tab === 'tools' && <>
      <button type="button" role="switch" aria-checked={!!agent.deferredToolDiscoveryEnabled} disabled={busy}
        className="flex items-center justify-between gap-3 text-left" onClick={() => toggle(() => p.onDiscovery(agent, !agent.deferredToolDiscoveryEnabled))}>
        On-demand tool discovery <SwitchTrack checked={!!agent.deferredToolDiscoveryEnabled} />
      </button>
      <Setting title="Subagents" onClick={() => edit('tools')}>{enabled(agent.subagentsEnabled)}</Setting>
      <Setting title="Permission profile" onClick={() => edit('tools')}>{agent.permissionProfile?.enabled ? 'Override active' : 'Global'}</Setting>
    </>}
    {(overview || p.tab === 'automation') && <div className="divide-y divide-border border-y border-border">
      <button type="button" role="switch" aria-label="Always-on" aria-checked={!!agent.alwaysOnEnabled}
        disabled={busy} onClick={() => toggle(() => p.onAlwaysOn(agent, !agent.alwaysOnEnabled))}
        className="flex w-full items-center gap-2 py-3 disabled:opacity-60">
        <Power className="size-4" /> Always-on
        <span className="ml-auto flex items-center gap-2 text-muted-foreground capitalize"><StatusDot status={status} />{status}</span>
        <SwitchTrack checked={!!agent.alwaysOnEnabled} />
      </button>
      <button type="button" onClick={() => edit('automation')} className="flex w-full items-center gap-2 py-3 hover:text-primary">
        <Activity className="size-4" /> Heartbeat <span className="ml-auto text-muted-foreground">{p.heartbeat}</span><ChevronRight className="size-4" />
      </button>
    </div>}
    {p.tab === 'automation' && <>
      <Setting title="Active Automation Mode" onClick={() => edit('automation')}>{enabled(agent.agenticLoopEnabled)}</Setting>
      <Setting title="Workboard dispatch" onClick={() => edit('automation')}>{enabled(agent.alwaysOnWorkboardDispatchEnabled)}</Setting>
    </>}
    {p.tab === 'learning' && <>
      <Setting title="Skill learning" onClick={() => edit('learning')}>{agent.skillAutomationMode ?? (agent.autoSkillEnabled ? agent.autoSkillAutoPromoteLowRisk ? 'automatic' : 'approval' : 'off')}</Setting>
      <Setting title="Memory learning" onClick={() => edit('learning')}>{agent.memoryWriteMode ?? 'automatic'}</Setting>
      <Setting title="Memory notifications" onClick={() => edit('learning')}>{enabled(agent.memoryNotificationsEnabled)}</Setting>
    </>}
    {p.tab === 'appearance' && <Setting title="Avatar and chat appearance" onClick={() => edit('appearance')}>
      <span className="flex items-center gap-3"><Portrait agent={agent} large />Customize appearance</span>
    </Setting>}
    {(overview || p.tab === 'tools') && <Button size="sm" variant="outline" className="justify-self-start" disabled={p.checking !== null} onClick={() => p.onCheck(agent)}>
      <Stethoscope />{p.checking === agent.id ? 'Checking...' : 'Check tool compatibility'}
    </Button>}
  </div>;
}

function SwitchTrack({ checked }: { checked: boolean }) {
  return <span className={`flex h-5 w-9 shrink-0 rounded-full p-0.5 ${checked ? 'justify-end bg-primary' : 'bg-muted-foreground'}`}>
    <span className="size-4 rounded-full bg-white shadow" />
  </span>;
}

export function AgentWorkspace(p: Props) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const agent = p.creating ? undefined : p.selected;
  const filtered = p.agents.filter(a => [a.name, a.roleName, a.workspaceRoot].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())));
  const deleteReason = p.agents.length <= 1 ? 'Create another agent before deleting this one.' :
    agent?.id === p.defaultId ? 'Set another agent as default before deleting this one.' : '';
  const locked = busy || p.editing;
  const toggle = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); } finally { setBusy(false); }
  };
  return <div className="agent-workspace min-w-0 space-y-4 text-foreground">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="text-xl font-semibold tracking-tight">Personas and workspaces</h3>
        <p className="mt-1 text-sm text-muted-foreground">Each agent has its own instructions, chat history and workspace.</p>
      </div>
      <Button size="sm" disabled={locked} onClick={() => p.onBuild()}><Plus />New agent</Button>
    </div>
    {p.runtime}
    <div className="agent-workspace-panes grid gap-3">
      <aside className="flex min-w-0 flex-col rounded-xl border border-border bg-card">
        <div className="space-y-3 p-4">
          <h4 className="font-semibold">Agents <span className="ml-1 rounded-full bg-muted px-2 py-1 text-xs">{p.agents.length}</span></h4>
          <label className="flex items-center gap-2 rounded-lg border border-input bg-background px-3 focus-within:ring-1 focus-within:ring-primary">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input type="search" aria-label="Search agents" placeholder="Search agents" value={query} onChange={e => setQuery(e.target.value)}
              className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
        </div>
        <div className="agent-workspace-list overflow-y-auto">
          {filtered.length === 0 && <p className="px-4 pb-4 text-sm text-muted-foreground">{p.agents.length ? 'No matching agents' : 'No agents yet.'}</p>}
          {filtered.map(a => <button key={a.id} type="button" aria-pressed={a.id === agent?.id} disabled={locked}
            onClick={() => p.onSelect(a.id)}
            className="flex w-full items-center gap-3 border-l-[3px] border-transparent px-3 py-3 text-left hover:bg-muted/60 aria-pressed:border-primary aria-pressed:bg-primary/10">
            <Portrait agent={a} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{a.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{a.roleName || a.description}</span>
            </span>
            <StatusDot status={p.status.get(a.id)?.status} />
          </button>)}
        </div>
        <div className="mt-auto p-2">
          {p.editing ? <p className="p-2 text-xs text-muted-foreground">Save or cancel before switching agents.</p> :
          agent && <Button variant="ghost" size="sm" disabled={busy} onClick={() => p.onBuild(agent)}><Copy />Clone selected agent</Button>}
        </div>
      </aside>
      <div className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        {agent ? <div className="flex flex-wrap items-center gap-3">
          <Portrait agent={agent} large />
          <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-lg font-semibold">{agent.name}</h4>
              {agent.id === p.activeId && <span className="rounded-md bg-primary px-2 py-0.5 text-xs text-primary-foreground">Active</span>}
              {agent.id === p.defaultId && <span className="rounded-md bg-muted px-2 py-0.5 text-xs">Default</span>}
            </div>
            <p className="text-sm text-muted-foreground">{agent.roleName}</p>
          </div>
          {!p.editing && <div className="flex items-center gap-2">
            {p.help}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => p.onEdit(agent, p.tab)}><Pencil />Edit agent</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button disabled={busy} variant="outline" size="icon-sm" aria-label="More agent actions"><Ellipsis /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-w-64">
                {agent.id !== p.activeId && <DropdownMenuItem onSelect={() => p.onActivate(agent.id)}>Set active</DropdownMenuItem>}
                {agent.id !== p.defaultId && <DropdownMenuItem onSelect={() => p.onDefault(agent.id)}>Set default</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => p.onBuild(agent)}>Clone agent</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" disabled={!!deleteReason} onSelect={() => p.onDelete(agent.id)}>Delete</DropdownMenuItem>
                {deleteReason && <p className="p-2 text-xs text-muted-foreground">{deleteReason}</p>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>}
        </div> : <h4 className="font-semibold">{p.creating ? 'Create a new agent' : 'Create your first agent'}</h4>}
        {agent?.description && !p.editing && <p className="whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{agent.description}</p>}
        {(agent || p.creating) && <div role="group" aria-label="Agent settings" className="flex flex-wrap gap-x-4 border-b border-border">
          {(Object.keys(tabs) as AgentTab[]).map(tab => <button type="button" key={tab} aria-pressed={p.tab === tab}
            className="border-b-2 border-transparent py-2 text-sm text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:font-medium aria-pressed:text-foreground"
            onClick={() => p.onTab(tab)}>{tabs[tab]}</button>)}
        </div>}
        {p.editing ? p.renderEditor() : agent && <Summary p={p} agent={agent} busy={busy} toggle={toggle} />}
      </div>
    </div>
  </div>;
}
