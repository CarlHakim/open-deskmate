import { useState, type ReactNode } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CodeXml,
  Ellipsis,
  FileText,
  Globe,
  History,
  Layers,
  Lock,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Table2,
  TriangleAlert,
  Upload,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  formatIsoDateTime,
  type UserSkillEntry,
  type UserSkillDependencyStatusEntry,
  type UserSkillInstallOption,
} from './SettingsDialog.shared';

type Skill = UserSkillEntry | UserSkillDependencyStatusEntry;
type Action = (skill: Skill) => void;
interface Props {
  skills: Skill[];
  agents: { id: string; name: string }[];
  activeAgentId?: string | null;
  directory?: string;
  loading: boolean;
  error: string | null;
  dependencies: ReactNode;
  missingCount: number;
  history: ReactNode;
  help: ReactNode;
  installing: { skillId: string; installId: string } | null;
  rollingBack: string | null;
  visibility: (skill: Skill) => string;
  access: (skill: Skill) => string;
  learning: (skill: Skill) => { sourceTaskId?: string; confidence?: number; reason?: string };
  onRefresh: () => void;

  onAssistant: () => void;
  onEdit: Action;
  onShare: Action;
  onConfigure: Action;
  onDelete: Action;
  onRollback: Action;
  onInstall: (skill: UserSkillDependencyStatusEntry, option: UserSkillInstallOption) => void;
}

function statusOf(skill: Skill) {
  if (!('eligible' in skill)) return 'Unchecked';
  return skill.disabled ? 'Disabled' : skill.eligible ? 'Ready' : 'Setup needed';
}

function SkillIcon({ name }: { name: string }) {
  const [Icon, color] = /web|brows|site|search/i.test(name)
    ? ([Globe, 'bg-sky-300'] as const)
    : /code|test|build|git|debug/i.test(name)
      ? ([CodeXml, 'bg-amber-300'] as const)
      : /cost|sheet|budget|table|data|price/i.test(name)
        ? ([Table2, 'bg-emerald-300'] as const)
        : ([FileText, 'bg-violet-300'] as const);
  return (
    <span className={'grid size-12 shrink-0 place-items-center rounded-xl text-slate-950 ' + color}>
      <Icon strokeWidth={1.6} />
    </span>
  );
}

const requirements = {
  bins: 'Missing binaries',
  anyBins: 'Requires one of',
  env: 'Missing environment variables',
  config: 'Missing configuration',
  os: 'Unsupported OS',
};
function Requirements({ skill, p }: { skill: UserSkillDependencyStatusEntry; p: Props }) {
  return (
    <div className="space-y-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      {statusOf(skill) === 'Setup needed' &&
        (Object.keys(requirements) as (keyof typeof requirements)[]).map(
          (key) =>
            skill.missing[key].length > 0 && (
              <div key={key}>
                {requirements[key]} · <code>{skill.missing[key].join(', ')}</code>
              </div>
            ),
        )}
      {skill.install.map((option) => {
        const busy = p.installing?.skillId === skill.id && p.installing.installId === option.id;
        return (
          <Button
            key={option.id}
            className="mr-2 h-auto max-w-full whitespace-normal py-2"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => p.onInstall(skill, option)}
          >
            {busy ? 'Installing…' : option.label}
          </Button>
        );
      })}
    </div>
  );
}

function SkillCard({ skill, p }: { skill: Skill; p: Props }) {
  const [expanded, setExpanded] = useState(false);
  const status = statusOf(skill);
  const setup = status === 'Setup needed';
  const manage = !skill.visibilityOwnerAgentId || skill.visibilityOwnerAgentId === p.activeAgentId;
  const edit = manage && skill.editable;
  const busy = p.rollingBack === skill.source + ':' + skill.id;
  const learning = p.learning(skill);
  const description = skill.description || skill.bodyPreview || 'Skill playbook';
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 text-foreground">
      <div className="flex flex-1 items-start gap-3">
        <SkillIcon name={skill.name} />
        <button
          type="button"
          className="min-w-0 flex-1 text-left [overflow-wrap:anywhere]"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="block font-semibold">{skill.name}</span>
          <span className={'mt-1 text-sm text-muted-foreground ' + (expanded ? 'block' : 'line-clamp-2')}>
            {description}
          </span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              className="-mr-2 -mt-2"
              variant="ghost"
              aria-label={'Actions for ' + skill.name}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setExpanded(!expanded)}>
              {expanded ? 'Hide details' : 'Show details'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => p.onConfigure(skill)}>Configure</DropdownMenuItem>
            <DropdownMenuItem disabled={!manage} onSelect={() => p.onShare(skill)}>
              Share
            </DropdownMenuItem>
            {edit && <DropdownMenuItem onSelect={() => p.onEdit(skill)}>Edit</DropdownMenuItem>}
            {edit && !!skill.manifest?.versions?.length && (
              <DropdownMenuItem disabled={busy} onSelect={() => p.onRollback(skill)}>
                {busy ? 'Rolling back…' : 'Rollback'}
              </DropdownMenuItem>
            )}
            {edit && skill.source !== 'bundled' && (
              <DropdownMenuItem className="text-destructive" onSelect={() => p.onDelete(skill)}>
                Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {expanded && (
        <div className="space-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <p>
            {skill.source} {skill.originLabel} {skill.manifest && ' · v' + skill.manifest.version}
          </p>
          {skill.generatedByAgentName && <p>Created by {skill.generatedByAgentName}</p>}
          <p>{p.access(skill)}</p>
          {skill.manifest && (
            <p>
              Created {formatIsoDateTime(skill.manifest.createdAt)} · Updated{' '}
              {formatIsoDateTime(skill.manifest.updatedAt)}
            </p>
          )}
          {learning.sourceTaskId && <p>Source task · {learning.sourceTaskId}</p>}
          {learning.confidence !== undefined && <p>Confidence {Math.round(learning.confidence * 100)}%</p>}
          {learning.reason && <p>{learning.reason}</p>}
          {'eligible' in skill && <Requirements skill={skill} p={p} />}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
        <span
          className={
            'flex items-center gap-1 font-medium ' +
            (setup ? 'text-warning' : status === 'Ready' ? 'text-success' : '')
          }
        >
          {setup ? <TriangleAlert size={15} /> : status === 'Ready' ? <CheckCircle2 size={15} /> : null}
          {status}
        </span>
        <span title={p.access(skill)} className="flex min-w-0 items-center gap-1 border-l border-border pl-2">
          {skill.visibilityScope === 'private' ? <Lock size={14} /> : <Users size={14} />}
          <span className="truncate">{p.visibility(skill)}</span>
        </span>
        {setup || !edit || status === 'Disabled' ? (
          <Button
            size="sm"
            variant="ghost"
            className={'ml-auto h-7 px-1 text-xs ' + (setup ? 'text-warning' : '')}
            onClick={() => p.onConfigure(skill)}
          >
            Configure <ArrowRight />
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 px-1 text-xs text-foreground"
            onClick={() => p.onEdit(skill)}
          >
            <Pencil /> Edit
          </Button>
        )}
      </div>
    </article>
  );
}

const tabs = [
  ['Skill library', Layers],
  ['Dependencies', Network],
  ['Learning history', History],
] as const;
export function SkillActions(p: { onImport: () => void; onNew: () => void }) {
  return (
    <div className="ml-auto flex flex-wrap justify-end gap-2">
      <Button variant="outline" className="border-primary/60" size="sm" onClick={p.onImport}>
        <Upload /> Import ZIP
      </Button>
      <Button size="sm" onClick={p.onNew}>
        <Plus /> New skill
      </Button>
    </div>
  );
}

export function SkillsPanel(p: Props) {
  const [tab, setTab] = useState<string>('Skill library');
  const [search, setSearch] = useState('');
  const [agent, setAgent] = useState('');
  const [status, setStatus] = useState('');
  const needsSetup = p.skills.filter(
    (s): s is UserSkillDependencyStatusEntry => 'eligible' in s && statusOf(s) === 'Setup needed',
  );
  const count = needsSetup.length + p.missingCount;
  const query = search.trim().toLowerCase();
  const filtered = p.skills.filter(
    (s) =>
      (!status || status === statusOf(s)) &&
      (!agent ||
        !s.visibilityScope ||
        s.visibilityScope === 'all' ||
        s.visibilityOwnerAgentId === agent ||
        (s.visibilityScope === 'selected' && s.visibilitySharedWithAgentIds?.includes(agent))) &&
      [s.name, s.description, s.bodyPreview, s.originLabel, s.source].some((value) =>
        value?.toLowerCase().includes(query),
      ),
  );
  const refresh = (
    <Button
      variant="outline"
      size="icon-sm"
      aria-label="Refresh skills"
      title="Refresh skills"
      disabled={p.loading}
      onClick={p.onRefresh}
    >
      <RefreshCw className={p.loading ? 'animate-spin' : ''} />
    </Button>
  );
  return (
    <div className="space-y-5">
      <div
        className="flex flex-wrap items-center gap-x-3 border-b border-border"
        role="group"
        aria-label="Skills sections"
      >
        {tabs.map(([label, Icon]) => (
          <button
            type="button"
            key={label}
            aria-pressed={tab === label}
            onClick={() => setTab(label)}
            className={
              'flex items-center gap-2 border-b-2 px-2 pb-3 pt-1 text-sm font-medium ' +
              (tab === label
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground')
            }
          >
            <Icon size={17} />
            {label}
            {label === 'Dependencies' && count > 0 && (
              <span className="rounded-full bg-amber-300 px-2 text-xs text-slate-950">{count}</span>
            )}
          </button>
        ))}
        <span className="ml-auto pb-2">{p.help}</span>
      </div>
      {p.error && (
        <p role="alert" className="text-sm text-destructive">
          {p.error}
        </p>
      )}
      {tab === 'Skill library' && (
        <>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/70 bg-primary/5 p-4">
            <Sparkles className="text-primary" />
            <div className="mr-auto">
              <h3 className="font-semibold">Skill Assistant</h3>
              <p className="text-sm text-muted-foreground">
                Describe a workflow and turn it into a reusable skill.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="border-primary/70 text-primary"
              onClick={p.onAssistant}
            >
              Create with AI <ArrowRight />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex h-9 min-w-40 flex-1 items-center gap-2 rounded-lg border border-border bg-card px-3 focus-within:ring-1 focus-within:ring-primary">
              <Search size={16} className="text-muted-foreground" />
              <input
                type="search"
                aria-label="Search skills"
                placeholder="Search skills"
                className="min-w-0 flex-1 bg-transparent outline-none"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select
              aria-label="Agent with access"
              className="h-9 max-w-48 rounded-lg border border-border bg-card px-2"
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
            >
              <option value="">All agents</option>
              {p.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Skill status"
              className="h-9 rounded-lg border border-border bg-card px-2"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {['Ready', 'Setup needed', 'Disabled', 'Unchecked'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {refresh}
          </div>
          {filtered.length > 0 ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(25rem,50%_-_0.5rem)),1fr))] gap-4">
              {filtered.map((skill) => (
                <SkillCard key={skill.source + ':' + skill.id} skill={skill} p={p} />
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {p.loading
                ? 'Loading skills…'
                : p.skills.length
                  ? 'No skills match these filters.'
                  : p.error
                    ? 'Could not load skills. Try refreshing.'
                    : 'No skills yet. Create a skill or import a ZIP to get started.'}
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <span>
              {filtered.length} {filtered.length === 1 ? 'skill' : 'skills'}
            </span>
            <span>Select a skill name for details and installers.</span>
            {p.directory && <code className="w-full break-all">{p.directory}</code>}
          </div>
        </>
      )}
      {tab === 'Dependencies' && (
        <>
          <div className="flex items-center justify-between">
            <h3 className="font-medium">Playbook requirements</h3>
            {refresh}
          </div>
          {needsSetup.map((skill) => (
            <div
              key={skill.source + ':' + skill.id}
              className="space-y-2 rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="break-all text-sm">{skill.name}</strong>
                <Button size="sm" variant="outline" onClick={() => p.onConfigure(skill)}>
                  Configure
                </Button>
              </div>
              <Requirements skill={skill} p={p} />
            </div>
          ))}
          {!needsSetup.length && (
            <p className="text-sm text-muted-foreground">
              {p.loading
                ? 'Checking skills…'
                : p.error
                  ? 'Requirements unavailable.'
                  : 'No playbooks need setup.'}
            </p>
          )}
          {p.dependencies}
        </>
      )}
      {tab === 'Learning history' && p.history}
    </div>
  );
}
