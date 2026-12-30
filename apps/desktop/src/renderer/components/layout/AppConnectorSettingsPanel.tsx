import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  ExternalLink,
  KeyRound,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AppConnectorExtensionState as Entry,
  AppConnectorRuntimeStatus as Runtime,
} from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import './AppConnectorSettingsPanel.css';

type Agent = { id: string; name: string };
type Access = NonNullable<Entry['config']['accessByAgent']>[string];
type Action = NonNullable<Entry['actions']>[number];
type Props = {
  entries: Entry[];
  statuses: Map<string, Runtime>;
  agents: Agent[];
  defaultAgentId: string;
  loading: boolean;
  error: string | null;
  publicCallback: string;
  localCallback?: string;
  refresh: () => Promise<void>;
  icon: (id: string) => ReactNode;
};
const field =
  'w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-muted-foreground';
const card = 'space-y-3 rounded-xl border border-border bg-background/50 p-3';
const muted = 'text-xs leading-relaxed text-muted-foreground';
const health = {
  verified: ['Verified', 'text-emerald-700 dark:text-emerald-300'],
  unverified: ['Unverified', 'text-amber-700 dark:text-amber-300'],
  failed: ['Test failed', 'text-destructive'],
  expired: ['Sign in again', 'text-destructive'],
  unconfigured: ['Setup needed', 'text-amber-700 dark:text-amber-300'],
  disabled: ['Off', 'text-muted-foreground'],
};
function stateFor(entry: Entry, status?: Runtime) {
  if (!entry.config.enabled) return 'disabled';
  return status?.health ?? (status?.configured ? 'unverified' : 'unconfigured');
}
function Health({ state }: { state: keyof typeof health }) {
  const [label, color] = health[state];
  return (
    <span className={'inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ' + color}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}
function Hint({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="max-w-64 text-xs leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}
function Switch({
  label,
  checked,
  onChange,
  help,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  help: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className="font-medium">{label}</p>
        <p className={muted}>{help}</p>
      </div>
      <Hint text={help}>
        <button
          type="button"
          aria-label={label}
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={
            'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ' +
            (checked ? 'bg-primary' : 'bg-muted-foreground/40')
          }
        >
          <span
            className={
              'h-4 w-4 rounded-full bg-white shadow transition-transform ' +
              (checked ? 'translate-x-6' : 'translate-x-1')
            }
          />
        </button>
      </Hint>
    </div>
  );
}
function labelOf(entry: Entry) {
  return (
    entry.config.name ||
    entry.config.accountId ||
    (entry.config.instanceId === 'default' ? 'Default' : entry.config.instanceId)
  );
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Refresh and try again.';
}

export default function AppConnectorSettingsPanel(props: Props) {
  const { entries, loading, statuses, icon, refresh } = props;
  const [choice, select] = useState('');
  const [search, query] = useState('');
  const [filter, show] = useState('all');
  const [adding, add] = useState(false);
  const [kind, pick] = useState('');
  const [name, rename] = useState('');
  const [busy, lock] = useState(false);
  const [error, setError] = useState('');
  const [dirty, markDirty] = useState(false);
  const [revision, reset] = useState(0);
  const [confirm, request] = useState<(() => void) | null>(null);
  const selected =
    entries.find((e) => e.runtimeKey === choice) ?? entries.find((e) => e.config.enabled) ?? entries[0];
  useEffect(() => {
    if (selected) select(selected.runtimeKey);
  }, [selected?.runtimeKey]);
  const definitions = Array.from(new Map(entries.map((e) => [e.definition.id, e.definition])).values());
  const statusOf = (e: Entry) => stateFor(e, statuses.get(e.runtimeKey));
  const needsSetup = (e: Entry) => e.config.enabled && statusOf(e) !== 'verified';
  const visible = entries.filter(
    (e) =>
      (filter === 'all' || (filter === 'enabled' ? e.config.enabled : needsSetup(e))) &&
      [
        e.definition.name,
        e.config.name,
        e.config.instanceId,
        e.config.accountId,
        e.definition.description,
        ...(e.actions ?? []).map((a) => a.action.replaceAll('_', ' ')),
      ]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  function leaving(next: () => void) {
    if (dirty) request(() => next);
    else next();
  }
  function switchAccount(key: string) {
    request(null);
    markDirty(false);
    select(key);
    setError('');
    add(false);
  }
  async function create() {
    lock(true);
    setError('');
    try {
      const result = await getAccomplish().createAppConnectorExtensionInstance(kind, name.trim() || undefined);
      await refresh();
      query('');
      show('all');
      rename('');
      switchAccount(result.state.runtimeKey);
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock(false);
    }
  }
  return (
    <TooltipProvider delayDuration={180}>
      <div className="app-connections min-w-0 space-y-3 text-sm text-foreground">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold">
              {definitions.length} apps · {entries.filter((e) => statusOf(e) === 'verified').length} verified
            </div>
            <p className={muted}>
              Choose an app to set up its first account. Add an account for a separate workspace or login.
            </p>
          </div>
          <div className="flex gap-2">
            <Hint text="Reload connection checks and recent agent activity.">
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Refresh app connectors"
                disabled={busy || loading}
                onClick={() => void refresh()}
              >
                <RefreshCw className={loading ? 'animate-spin' : ''} />
              </Button>
            </Hint>
            <Button
              size="sm"
              disabled={busy || loading || !selected}
              onClick={() =>
                leaving(() => {
                  request(null);
                  pick(selected.definition.id);
                  add(true);
                  setError('');
                })
              }
            >
              <Plus />
              Add account
            </Button>
          </div>
        </div>
        {confirm && (
          <div role="alert" className={card}>
            <p>Discard unsaved account changes?</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => request(null)}>
                Keep editing
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  markDirty(false);
                  reset((r) => r + 1);
                  confirm();
                }}
              >
                Discard changes
              </Button>
            </div>
          </div>
        )}
        {adding && (
          <div className={card}>
            <h3 className="font-medium">New account</h3>
            <div className="app-fields">
              <label>
                App
                <select className={field} value={kind} onChange={(e) => pick(e.target.value)}>
                  {definitions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Account label
                <input
                  className={field}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  placeholder="e.g. Work or Personal"
                />
              </label>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  add(false);
                  setError('');
                }}
              >
                Cancel
              </Button>
              <Button size="sm" disabled={busy || !kind} onClick={() => void create()}>
                Create account
              </Button>
            </div>
          </div>
        )}
        {(error || props.error) && (
          <p role="alert" className="text-sm text-destructive">
            {error || props.error}
          </p>
        )}
        {!selected ? (
          <p role="status">{loading ? 'Loading apps…' : 'No apps available. Refresh to try again.'}</p>
        ) : (
          <div className="app-split">
            <div className="min-w-0 space-y-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <input
                  className={field + ' pl-8'}
                  type="search"
                  aria-label="Search apps and actions"
                  value={search}
                  onChange={(e) => query(e.target.value)}
                  placeholder="Find an app or action"
                />
              </div>
              <select
                aria-label="Filter app accounts"
                className={field}
                value={filter}
                onChange={(e) => show(e.target.value)}
              >
                <option value="all">All accounts ({entries.length})</option>
                <option value="enabled">Enabled ({entries.filter((e) => e.config.enabled).length})</option>
                <option value="attention">Needs attention ({entries.filter(needsSetup).length})</option>
              </select>
              <div className="app-list space-y-1">
                {visible.map((e) => {
                  const active = selected.runtimeKey === e.runtimeKey;
                  return (
                    <button
                      type="button"
                      key={e.runtimeKey}
                      aria-pressed={active}
                      disabled={busy || adding || !!confirm}
                      className={
                        'flex w-full items-center gap-2 rounded-xl border p-2 text-left transition-colors ' +
                        (active ? 'border-primary/60 bg-primary/10' : 'border-transparent hover:bg-muted/70')
                      }
                      onClick={() => {
                        if (!active) leaving(() => switchAccount(e.runtimeKey));
                      }}
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border bg-background">
                        {icon(e.definition.id)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <strong className="block truncate text-[13px] font-semibold">{e.definition.name}</strong>
                        <span className="flex flex-wrap items-center gap-x-1.5">
                          <span className="truncate text-xs text-muted-foreground">{labelOf(e)}</span>
                          <Health state={statusOf(e)} />
                        </span>
                      </span>
                      {active && <ChevronRight className="h-4 w-4 shrink-0 text-primary" />}
                    </button>
                  );
                })}
                {!visible.length && <p className={muted}>No matching accounts.</p>}
              </div>
            </div>
            <fieldset className="min-w-0" disabled={loading || adding || !!confirm}>
              <Account
                key={selected.runtimeKey + ':' + revision}
                entry={selected}
                status={statuses.get(selected.runtimeKey)}
                {...props}
                busy={busy}
                lock={lock}
                markDirty={markDirty}
                dirty={dirty}
                removed={() => {
                  switchAccount('');
                  reset((r) => r + 1);
                }}
              />
            </fieldset>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}

const riskLabels = { read: 'Read', write: 'Write', send: 'Send', delete: 'Delete' };
function ActionList({
  actions,
  allowed,
  change,
}: {
  actions: Action[];
  allowed?: string[];
  change?: (actions: string[]) => void;
}) {
  return (
    <div className="divide-y divide-border">
      {actions.map((a) => (
        <label key={a.action} className="flex min-w-0 items-start gap-2 py-2">
          {change && (
            <input
              type="checkbox"
              className="mt-1 accent-primary"
              aria-label={a.action}
              checked={allowed?.includes(a.action) ?? false}
              onChange={(e) =>
                change(
                  e.target.checked
                    ? [...(allowed ?? []), a.action]
                    : (allowed ?? []).filter((n) => n !== a.action),
                )
              }
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block font-medium first-letter:uppercase">{a.action.replaceAll('_', ' ')}</span>
            <span className={muted}>{a.description}</span>
          </span>
          <span
            className={
              'rounded-md bg-muted px-2 py-1 text-[11px] font-medium ' +
              (a.risk === 'delete'
                ? 'text-destructive'
                : a.risk === 'read'
                  ? 'text-muted-foreground'
                  : 'text-foreground')
            }
          >
            {riskLabels[a.risk]}
          </span>
        </label>
      ))}
      {!actions.length && <p className={muted}>No matching actions.</p>}
    </div>
  );
}

function RecentActivity({ entry, agents }: { entry: Entry; agents: Agent[] }) {
  const activity = entry.activity ?? [];
  const counts = (outcome: string) => activity.filter((e) => e.outcome === outcome).length;
  return (
    <div className="space-y-2">
      <p className={muted}>Last 50 agent attempts this session. Refresh to see new activity.</p>
      <div className="grid grid-cols-3 gap-2">
        {(['success', 'failed', 'denied'] as const).map((key) => (
          <div key={key} className="rounded-lg border border-border p-2 text-xs capitalize text-muted-foreground">
            <strong className="block text-lg text-foreground">{counts(key)}</strong>
            {key === 'success' ? 'Succeeded' : key}
          </div>
        ))}
      </div>
      {!activity.length && <p className={muted}>No agent has used this account in this session.</p>}
      <div className="max-h-96 divide-y divide-border overflow-y-auto">
        {[...activity]
          .sort((a, b) => b.at.localeCompare(a.at))
          .map((item, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 py-2">
              <div className="mr-auto">
                <div className="font-medium">{item.action.replaceAll('_', ' ')}</div>
                <div className={muted}>
                  {agents.find((a) => a.id === item.agentId)?.name || item.agentId} ·{' '}
                  {new Date(item.at).toLocaleString()}
                </div>
              </div>
              <span className={muted}>{item.durationMs} ms</span>
              <strong
                className={
                  'text-xs capitalize ' +
                  (item.outcome === 'success' ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive')
                }
              >
                {item.outcome}
              </strong>
            </div>
          ))}
      </div>
    </div>
  );
}
type Redirect = 'auto' | 'desktop' | 'loopback' | 'public';
const builtInKeys = ['oauth_client_id', 'oauth_scopes', 'oauth_redirect_mode', 'webhook_url'];
function initialForm(entry: Entry) {
  const { config: c } = entry;
  const metadata = Object.entries(c.metadata ?? {});
  const get = (key: string) => metadata.find(([k]) => k.toLowerCase() === key)?.[1] ?? '';
  const mode = get('oauth_redirect_mode');
  return {
    enabled: c.enabled,
    autoBindTools: c.autoBindTools !== false,
    name: c.name ?? '',
    agentId: c.agentId ?? '',
    accountId: c.accountId ?? '',
    baseUrl: c.baseUrl ?? '',
    notes: c.notes ?? '',
    accessByAgent: c.accessByAgent ?? {},
    allowedActionsByAgent: c.allowedActionsByAgent ?? {},
    metadata: metadata
      .filter(([k]) => !builtInKeys.includes(k.toLowerCase()))
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
    clientId: get('oauth_client_id'),
    scopes: get('oauth_scopes'),
    webhook: get('webhook_url'),
    redirect: (mode === 'desktop' || mode === 'loopback' || mode === 'public' ? mode : 'auto') as Redirect,
  };
}
type Form = ReturnType<typeof initialForm>;
function parseMetadata(form: Form) {
  const pairs = form.metadata
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf('=');
      const key = line.slice(0, i).trim();
      const value = line.slice(i + 1).trim();
      if (i < 1 || !key || !value) throw new Error('Use one key=value pair per line in Advanced settings.');
      if (builtInKeys.includes(key.toLowerCase()))
        throw new Error('Use the dedicated setup field for ' + key + '.');
      if (/secret|password|token$|api_key$/i.test(key))
        throw new Error('Keep credentials in secure storage. Remove them from Advanced settings.');
      return [key, value];
    });
  const result: Record<string, string> = Object.fromEntries(pairs);
  if (form.clientId.trim()) result.oauth_client_id = form.clientId.trim();
  if (form.scopes.trim()) result.oauth_scopes = form.scopes.trim();
  if (form.redirect !== 'auto') result.oauth_redirect_mode = form.redirect;
  if (form.webhook.trim()) result.webhook_url = form.webhook.trim();
  return result;
}
const tabs = [
  ['Setup', KeyRound],
  ['Agent access', ShieldCheck],
  ['Actions', ListChecks],
  ['Activity', Activity],
] as const;
function AccessMatrix({
  form,
  change,
  agents,
  defaultAgentId,
  entry,
}: Pick<Props, 'agents' | 'defaultAgentId'> & {
  form: Form;
  change: (patch: Partial<Form>) => void;
  entry: Entry;
}) {
  const owner = form.agentId || defaultAgentId;
  return (
    <div className="space-y-3">
      <div className={card}>
        <Switch
          label="Auto-bind tools"
          checked={form.autoBindTools}
          onChange={(autoBindTools) => change({ autoBindTools })}
          help="Let permitted agents discover this account automatically. When off, specify its instance ID in the request."
        />
        <p className={muted}>
          Instance ID <code className="select-all rounded bg-muted p-1">{entry.config.instanceId}</code>
        </p>
        <label className="block space-y-1">
          <span>Account owner</span>
          <select className={field} value={form.agentId} onChange={(e) => change({ agentId: e.target.value })}>
            <option value="">Default agent</option>
            {form.agentId && !agents.some((a) => a.id === form.agentId) && (
              <option value={form.agentId}>{form.agentId} (unavailable)</option>
            )}
            {agents.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <p className={muted}>
          The owner can read and must ask before making changes. Other agents start disabled. Individual rules
          override ownership.
        </p>
      </div>
      <div className={card}>
        <h4 className="font-semibold">Access by agent</h4>
        <p className={muted}>
          Full access permits all named actions, including sending and deleting. Custom permits only the actions
          you select. Generic API requests always require approval.
        </p>
        {!agents.length && <p className={muted}>No agents available. Check Agents in Settings.</p>}
        {agents.map((agent) => {
          const explicit = form.accessByAgent[agent.id];
          const owns = owner === agent.id;
          const custom = form.allowedActionsByAgent[agent.id] ?? [];
          return (
            <div key={agent.id} className="space-y-2 border-t border-border pt-3">
              <div className="app-fields items-center">
                <div className="font-medium">
                  {agent.name}
                  {owns && <div className="text-xs text-primary">Owner</div>}
                </div>
                <select
                  className={field}
                  aria-label={'Access for ' + agent.name}
                  value={explicit ?? ''}
                  onChange={(e) => {
                    const accessByAgent = { ...form.accessByAgent };
                    if (e.target.value) accessByAgent[agent.id] = e.target.value as Access;
                    else delete accessByAgent[agent.id];
                    change({ accessByAgent });
                  }}
                >
                  <option value="">Default · {owns ? 'Ask first' : 'Disabled'}</option>
                  <option value="disabled">Disabled</option>
                  <option value="read">Read only</option>
                  <option value="ask">Ask before changes</option>
                  <option value="write">Full access</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              {explicit === 'custom' && (
                <div className="max-h-72 overflow-y-auto rounded-lg bg-muted/40 p-2">
                  <p className={muted}>
                    {custom.length} selected. Checked actions run without asking, except generic API requests.
                  </p>
                  <ActionList
                    actions={entry.actions ?? []}
                    allowed={custom}
                    change={(list) =>
                      change({ allowedActionsByAgent: { ...form.allowedActionsByAgent, [agent.id]: list } })
                    }
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

type AccountProps = Props & {
  entry: Entry;
  status?: Runtime;
  busy: boolean;
  lock: (value: boolean) => void;
  dirty: boolean;
  markDirty: (value: boolean) => void;
  removed: () => void;
};
function Account(props: AccountProps) {
  const { entry, status, busy, lock, refresh, markDirty, dirty } = props;
  const { definition: d, config } = entry;
  const { id } = d;
  const { instanceId } = config;
  const oauth = d.authMethod === 'oauth2';
  const local = d.authMethod === 'local';
  const webhook = d.authMethod === 'webhook';
  const needsClientSecret = id === 'notion' || id === 'slack';
  const [form, setForm] = useState(() => initialForm(entry));
  const [tab, go] = useState<(typeof tabs)[number][0]>('Setup');
  const [secret, setSecret] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [stored, remember] = useState(false);
  const [flow, start] = useState<{ flowId: string; authorizeUrl: string } | null>(null);
  const [message, notify] = useState('');
  const [failure, fail] = useState('');
  const [search, query] = useState('');
  const [pending, confirm] = useState<{ text: string; action: () => Promise<void> } | null>(null);
  const api = getAccomplish();
  const loopback = props.localCallback || 'http://127.0.0.1:18888/api/opendeskmate/callback';
  const desktop = 'accomplish://callback';
  const customRedirect = form.metadata.match(/^oauth_redirect_uri=(.+)$/im)?.[1]?.trim();
  const publicBase = form.metadata.match(/^oauth_public_base_url=(.+)$/im)?.[1]?.trim();
  const publicCallback = publicBase
    ? publicBase.replace(/\/+$/, '') + '/api/opendeskmate/callback'
    : props.publicCallback;
  const callback =
    customRedirect ||
    { loopback, desktop, public: publicCallback, auto: publicCallback || loopback }[form.redirect];
  const change = (patch: Partial<Form>) => {
    markDirty(true);
    setForm((prev) => ({ ...prev, ...patch }));
    notify('');
    fail('');
  };
  const reset = () => {
    setForm(initialForm(entry));
    setSecret('');
    setClientSecret('');
    markDirty(false);
    notify('');
    fail('');
  };
  // Reload saved settings without overwriting an in-progress edit.
  useEffect(() => {
    if (!dirty) setForm(initialForm(entry));
  }, [entry, dirty]);
  useEffect(() => {
    if (!oauth) return;
    let active = true;
    void api
      .getAppConnectorOAuthClientSecretStatus(id, instanceId)
      .then((r) => {
        if (active) remember(r.secretSet);
      })
      .catch(() => {
        if (active) fail('Unable to check your saved client secret.');
      });
    return () => {
      active = false;
    };
  }, [api, id, instanceId, oauth, config.updatedAt]);
  useEffect(() => {
    if (!flow) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check(flowId: string) {
      try {
        const result = await api.getAppConnectorOAuthFlowStatus(flowId);
        if (!active) return;
        if (result?.status === 'pending') {
          timer = setTimeout(() => void check(flowId), 2000);
          return;
        }
        start(null);
        if (result?.status === 'completed') {
          notify('Sign-in complete. Test the connection to verify access.');
          await refresh();
        } else fail(result?.detail || 'Sign-in expired. Start a new connection.');
      } catch (e) {
        if (active) {
          start(null);
          fail(errorText(e));
        }
      }
    }
    timer = setTimeout(() => void check(flow.flowId), 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [flow, api, refresh]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail('');
    notify('');
    confirm(null);
    try {
      await task();
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock(false);
    }
  }
  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
    notify('Copied to clipboard.');
  }
  async function storeClient() {
    if (!clientSecret.trim()) throw new Error('Enter your OAuth client secret.');
    await api.setAppConnectorOAuthClientSecret(id, clientSecret.trim(), instanceId);
    setClientSecret('');
    remember(true);
    notify('Client secret saved in secure storage.');
  }
  async function storeSecret() {
    if (!secret.trim()) throw new Error('Enter a credential to save.');
    if (id === 'trello' && !/^[^:]+:[^:]+$/.test(secret.trim()))
      throw new Error('Use the Trello format apiKey:token.');
    await api.setAppConnectorExtensionSecret(id, secret.trim(), instanceId);
    setSecret('');
    notify('Credential saved in secure storage.');
  }
  async function save() {
    const metadata = parseMetadata(form);
    if (oauth && clientSecret.trim()) await storeClient();
    if (secret.trim()) await storeSecret();
    const { enabled, autoBindTools, agentId, accessByAgent, allowedActionsByAgent } = form;
    const saved = await api.setAppConnectorExtensionConfig({
      id,
      instanceId,
      name: form.name.trim(),
      enabled,
      autoBindTools,
      agentId,
      accessByAgent,
      allowedActionsByAgent,
      accountId: form.accountId.trim(),
      baseUrl: form.baseUrl.trim(),
      notes: form.notes.trim(),
      metadata,
    });
    setForm(initialForm({ ...entry, config: saved.config }));
    markDirty(false);
    notify(
      enabled
        ? 'Account settings saved. Test the connection to verify access.'
        : 'Account settings saved. This account is off.',
    );
    await refresh();
  }
  async function connect() {
    if (!form.clientId.trim()) throw new Error('Enter the client ID from your provider.');
    if (needsClientSecret && !stored && !clientSecret.trim())
      throw new Error('This provider requires a client secret.');
    if (!callback) throw new Error('Choose a local callback or set up a public gateway URL.');
    if (secret.trim()) throw new Error('Clear the manual token field before connecting with OAuth.');
    if (dirty) await save();
    const result = await api.startAppConnectorOAuthFlow({
      connectorId: id,
      connectorInstanceId: instanceId,
      clientId: form.clientId.trim(),
      scopes: form.scopes.trim() || undefined,
      redirectMode: form.redirect,
      redirectUri: form.redirect === 'public' ? callback : undefined,
    });
    start(result);
    notify('Finish signing in through your browser.');
  }
  async function test() {
    if (dirty) await save();
    const result = await api.testAppConnectorRuntime(id, instanceId);
    await refresh();
    if (!result.ok) throw new Error(result.detail);
    notify(result.detail || 'Connection test passed.');
  }
  const credentialLabel =
    id === 'trello'
      ? 'API key and token'
      : d.authMethod === 'pat'
        ? 'Personal access token'
        : d.authMethod === 'api-key'
          ? 'API key'
          : 'Access token';
  const tokenFields = (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span>{credentialLabel}</span>
        <input
          type="password"
          autoComplete="new-password"
          className={field}
          placeholder={
            id === 'trello'
              ? 'apiKey:token'
              : entry.secretSet
                ? 'Saved · enter a replacement'
                : 'Paste your credential'
          }
          value={secret}
          onChange={(e) => {
            setSecret(e.target.value);
            markDirty(true);
          }}
        />
      </label>
      <p className={muted}>
        {entry.secretSet
          ? 'A credential is saved securely for this account.'
          : 'Credentials are stored separately from account settings.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!secret.trim()}
          onClick={() =>
            void run(async () => {
              await storeSecret();
              await refresh();
            })
          }
        >
          Save secret
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!entry.secretSet}
          onClick={() =>
            confirm({
              text: 'Clear the saved credential for this account?',
              action: async () => {
                await api.clearAppConnectorExtensionSecret(id, instanceId);
                setSecret('');
                notify('Credential cleared.');
                await refresh();
              },
            })
          }
        >
          Clear secret
        </Button>
        <Hint text="Generate and copy a random shared secret. This cannot create a provider-issued API key.">
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              confirm({
                text: 'Replace this credential with a random shared secret and copy it to your clipboard? Provider-issued keys must come from the provider.',
                action: async () => {
                  const result = await api.generateAppConnectorExtensionSecret(id, instanceId);
                  setSecret('');
                  await refresh();
                  await copy(result.secret);
                  notify('New shared secret saved and copied.');
                },
              })
            }
          >
            Generate secret
          </Button>
        </Hint>
      </div>
    </div>
  );
  const baseField = (
    <label className="block space-y-1">
      <span>{local ? 'Vault folder' : id === 'supabase' ? 'Project URL' : 'API base URL'}</span>
      <div className="flex min-w-0 items-center gap-2">
        <input
          className={field}
          value={form.baseUrl}
          onChange={(e) => change({ baseUrl: e.target.value })}
          placeholder={local ? 'Choose your Obsidian vault' : d.defaultBaseUrl || 'https://…'}
        />
        {local && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void run(async () => {
                const path = await api.selectFolder();
                if (path) change({ baseUrl: path });
              })
            }
          >
            Browse
          </Button>
        )}
      </div>
    </label>
  );
  const setup = (
    <div className="space-y-3">
      <div className={card}>
        <Switch
          label="Enable connector"
          checked={form.enabled}
          onChange={(enabled) => change({ enabled })}
          help="Save to apply. When off, no agent can use this account."
        />
        <div className="app-fields">
          <label>
            Account label
            <input
              className={field}
              value={form.name}
              placeholder="Personal or work"
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <label>
            Account ID (optional)
            <input
              className={field}
              value={form.accountId}
              placeholder="Account or workspace ID"
              onChange={(e) => change({ accountId: e.target.value })}
            />
          </label>
        </div>
        <p className={muted}>
          Choose distinct labels for multiple accounts. Review{' '}
          <button className="text-primary underline" onClick={() => go('Agent access')}>
            agent access
          </button>{' '}
          before enabling.
        </p>
      </div>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">
            {oauth
              ? 'Sign in with OAuth'
              : local
                ? 'Connect a local vault'
                : webhook
                  ? 'Set up a webhook'
                  : 'Connect with credentials'}
          </h4>
          <button
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            onClick={() => void run(() => api.openExternal(d.docsUrl))}
          >
            Provider guide <ExternalLink size={13} />
          </button>
        </div>
        {oauth ? (
          <>
            <p className={muted}>
              Open the provider guide, register your app and add the callback below to its allowed redirect URLs.
              Enter the client details, then sign in through your browser.
            </p>
            <label className="block space-y-1">
              <span>Callback method</span>
              <select
                className={field}
                value={form.redirect}
                onChange={(e) => change({ redirect: e.target.value as Redirect })}
              >
                <option value="auto">Automatic · public or local</option>
                <option value="loopback">Local · loopback HTTP</option>
                <option value="public">Public · HTTPS</option>
                <option value="desktop">Desktop · app link</option>
              </select>
            </label>
            {callback ? (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 p-2">
                <code className="min-w-0 select-all break-all text-xs">{callback}</code>
                <Hint text="Copy the callback URL to the provider’s app settings.">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Copy callback URL"
                    onClick={() => void run(() => copy(callback))}
                  >
                    <Copy />
                  </Button>
                </Hint>
              </div>
            ) : (
              <p className="text-xs text-destructive">
                No public URL found. Use a local callback or set up a public gateway URL.
              </p>
            )}
            <div className="app-fields">
              <label>
                Client ID
                <input
                  className={field}
                  value={form.clientId}
                  placeholder="Client ID"
                  onChange={(e) => change({ clientId: e.target.value })}
                />
              </label>
              <label>
                Client secret {needsClientSecret ? '(required)' : '(if issued)'}
                <input
                  type="password"
                  autoComplete="new-password"
                  className={field}
                  value={clientSecret}
                  placeholder={stored ? 'Saved securely' : 'Client secret'}
                  onChange={(e) => {
                    setClientSecret(e.target.value);
                    markDirty(true);
                  }}
                />
              </label>
            </div>
            <details>
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                Scopes, callbacks and client secret
              </summary>
              <div className="mt-2 space-y-2">
                <label>
                  OAuth scopes
                  <input
                    className={field}
                    value={form.scopes}
                    placeholder="Leave blank for default scopes"
                    onChange={(e) => change({ scopes: e.target.value })}
                  />
                </label>
                {d.oauthScopesHint && (
                  <p className={muted + ' break-all'}>Suggested scopes · {d.oauthScopesHint}</p>
                )}
                {id === 'slack' && (
                  <p className={muted}>
                    Default scopes are chat:write and channels:read. To read public channel messages, include
                    channels:history. For reactions, include reactions:write. Message search requires a user
                    token with search:read. Reconnect after changing scopes.
                  </p>
                )}
                {id === 'youtube' && (
                  <p className={muted}>
                    Caption downloads and playlist changes require account access and
                    https://www.googleapis.com/auth/youtube.force-ssl.
                  </p>
                )}
                {id === 'canva' && (
                  <p className={muted}>
                    For folders and brand templates add folder:read folder:write brandtemplate:meta:read
                    brandtemplate:content:read. Autofill requires eligible designs and a supported plan.
                  </p>
                )}
                {id === 'google-photos' && (
                  <p className={muted}>Access is limited to items created by this integration.</p>
                )}
                <p className={muted}>
                  Set oauth_redirect_uri in Advanced settings to override the callback. Public callbacks require a
                  gateway URL.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void run(() =>
                        copy(
                          [...new Set([loopback, desktop, publicCallback, callback].filter(Boolean))].join('\n'),
                        ),
                      )
                    }
                  >
                    Copy redirect URIs
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void run(storeClient)}
                    disabled={!clientSecret.trim()}
                  >
                    Save client secret
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!stored}
                    onClick={() =>
                      confirm({
                        text: 'Remove the saved client secret? You may need to sign in again.',
                        action: async () => {
                          await api.clearAppConnectorOAuthClientSecret(id, instanceId);
                          remember(false);
                          setClientSecret('');
                          notify('Saved client secret cleared.');
                          await refresh();
                        },
                      })
                    }
                  >
                    Clear saved secret
                  </Button>
                </div>
              </div>
            </details>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!!flow || !callback} onClick={() => void run(connect)}>
                {flow ? 'Waiting for sign-in…' : dirty ? 'Save & connect' : 'Connect OAuth'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!entry.secretSet && !flow}
                onClick={() =>
                  confirm({
                    text: 'Disconnect this account and request token revocation?',
                    action: async () => {
                      start(null);
                      const result = await api.disconnectAppConnectorOAuth({
                        connectorId: id,
                        connectorInstanceId: instanceId,
                        remoteRevoke: true,
                      });
                      notify(result.detail || 'Account disconnected.');
                      await refresh();
                    },
                  })
                }
              >
                Disconnect OAuth
              </Button>
            </div>
            {flow && (
              <div className="space-y-2">
                <p className={muted}>Waiting for browser sign-in · {flow.flowId}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void run(() => api.openExternal(flow.authorizeUrl))}
                  >
                    Open OAuth URL
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void run(() => copy(flow.authorizeUrl))}>
                    Copy OAuth URL
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      start(null);
                      notify('Stopped checking for a callback.');
                    }}
                  >
                    Stop checking
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : local ? (
          <>
            <p className={muted}>
              Choose the folder containing your notes. Agents with write access can change files in this vault.
            </p>
            {baseField}
          </>
        ) : webhook ? (
          <>
            <p className={muted}>
              Enter your automation’s webhook URL, enable and save this account, then send a test event to confirm
              delivery.
            </p>
            <label>
              Webhook URL
              <input
                type="url"
                className={field}
                value={form.webhook}
                placeholder="https://…"
                onChange={(e) => change({ webhook: e.target.value })}
              />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={dirty || !entry.config.enabled || !form.webhook.trim()}
              onClick={() =>
                void run(async () => {
                  try {
                    await api.executeAppConnector({
                      connectorId: id,
                      connectorInstanceId: instanceId,
                      action: 'send_test_event',
                      args: { subject: 'Settings test event' },
                    });
                  } finally {
                    await refresh();
                  }
                  notify('Test event sent. Check the receiving workflow.');
                })
              }
            >
              Send test event
            </Button>
          </>
        ) : (
          <>
            <p className={muted}>
              {id === 'trello'
                ? 'Create a Trello API key and token. Paste both with a colon between them, for example apiKey:token.'
                : id === 'supabase'
                  ? 'Use your project URL and a key restricted to the tables this agent needs.'
                  : 'Use the provider guide to create a credential with only the permissions needed for your chosen actions.'}
            </p>
            {id === 'supabase' && baseField}
            {tokenFields}
          </>
        )}
      </div>
      <details className={card}>
        <summary className="cursor-pointer font-medium">Advanced settings</summary>
        {!local && id !== 'supabase' && baseField}
        {(oauth || webhook || local) && (
          <>
            <p className={muted}>
              Manual credential storage. Replacing an OAuth token can interrupt automatic refresh.
            </p>
            {tokenFields}
          </>
        )}
        <label className="block space-y-1">
          <span>Metadata · one key=value per line</span>
          <textarea
            rows={3}
            className={field}
            value={form.metadata}
            placeholder="api_key_location=header"
            onChange={(e) => change({ metadata: e.target.value })}
          />
        </label>
        <label className="block space-y-1">
          <span>Private notes</span>
          <textarea
            rows={2}
            className={field}
            value={form.notes}
            placeholder="How you use this account"
            onChange={(e) => change({ notes: e.target.value })}
          />
        </label>
        <button
          className="inline-flex items-center gap-2 text-sm text-destructive"
          onClick={() =>
            confirm({
              text: 'Delete this account’s settings and credentials? This cannot be undone.',
              action: async () => {
                await api.deleteAppConnectorExtensionInstance(id, instanceId);
                await refresh();
                props.removed();
              },
            })
          }
        >
          <Trash2 size={15} />
          Delete instance
        </button>
      </details>
    </div>
  );
  return (
    <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid h-10 w-10 place-items-center rounded-xl border border-border bg-background [&_svg]:h-6 [&_svg]:w-6">
          {props.icon(id)}
        </span>
        <div className="mr-auto">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">{d.name}</h3>
            <Health state={stateFor(entry, status)} />
          </div>
          <p className={muted}>
            {labelOf(entry)} · {d.authMethod.toUpperCase()}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void run(test)}
          disabled={busy || !form.enabled || !!flow || !!pending}
        >
          {dirty ? 'Save & test' : 'Test connection'}
        </Button>
      </div>
      <p className={muted}>
        {d.description}{' '}
        {status?.lastCheckAt && 'Last checked ' + new Date(status.lastCheckAt).toLocaleString() + '.'}
      </p>
      {status?.lastError && !failure && <p className="text-xs text-destructive">{status.lastError}</p>}
      {status?.detail && !status.lastError && <p className={muted}>{status.detail}</p>}
      <div role="group" aria-label="Account settings" className="flex flex-wrap gap-1 rounded-xl bg-muted/60 p-1">
        {tabs.map(([label, Icon]) => (
          <button
            type="button"
            className={
              'flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-semibold ' +
              (tab === label
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground')
            }
            key={label}
            aria-pressed={tab === label}
            onClick={() => go(label)}
          >
            <Icon size={14} />
            {label}
            {label === 'Actions' && ' (' + (entry.actions?.length ?? 0) + ')'}
          </button>
        ))}
      </div>
      {busy && (
        <p role="status" className={muted}>
          Working…
        </p>
      )}
      {failure && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">
          <CircleAlert className="mr-1 inline" size={14} />
          {failure}
        </p>
      )}
      {message && !failure && (
        <p role="status" className="rounded-lg bg-primary/10 p-2 text-xs text-foreground">
          <Check className="mr-1 inline text-primary" size={14} />
          {message}
        </p>
      )}
      <fieldset disabled={busy || !!pending} className="min-w-0">
        {tab === 'Setup' ? (
          setup
        ) : tab === 'Agent access' ? (
          <AccessMatrix {...props} form={form} change={change} />
        ) : tab === 'Activity' ? (
          <RecentActivity entry={entry} agents={props.agents} />
        ) : (
          <>
            <p className={muted}>Supported actions depend on agent access and permissions granted by {d.name}.</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-2 text-xs">
              <span>Ask an allowed agent which actions it can use for this account.</span>
              <Button
                size="sm"
                variant="outline"
                disabled={!entry.config.enabled}
                onClick={() =>
                  void run(() =>
                    copy(
                      `Which actions are available to you for ${id} instance "${instanceId}"? Use app_connector_discover and list the actions that need my approval. Do not change anything.`,
                    ),
                  )
                }
              >
                <Copy />
                Copy example prompt
              </Button>
            </div>
            <input
              type="search"
              className={field + ' my-2'}
              aria-label="Search this app’s actions"
              placeholder="Find an action"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
            <ActionList
              actions={(entry.actions ?? []).filter((a) =>
                (a.action + ' ' + a.description)
                  .replaceAll('_', ' ')
                  .toLowerCase()
                  .includes(search.trim().toLowerCase()),
              )}
            />
          </>
        )}
      </fieldset>
      {pending ? (
        <div role="alert" className={card}>
          <p>{pending.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => confirm(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="destructive" onClick={() => void run(pending.action)}>
              Confirm
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {dirty && (
            <>
              <span className={'mr-auto ' + muted}>Unsaved changes</span>
              <Button variant="outline" size="sm" disabled={busy} onClick={reset}>
                Discard
              </Button>
            </>
          )}
          <Button size="sm" disabled={busy || !dirty} onClick={() => void run(save)}>
            Save connector settings
          </Button>
        </div>
      )}
    </div>
  );
}
