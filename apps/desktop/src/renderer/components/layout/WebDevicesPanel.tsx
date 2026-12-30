import { useEffect, useRef, useState } from 'react';
import { useSettingsSectionActive } from './settings-section-activity';
import { History, LockKeyhole, ShieldCheck, Smartphone, X } from 'lucide-react';
import {
  fullAgentGrants,
  webBuildAccess,
  webPermissions,
  webProfiles,
  type WebAdmin,
  type WebAdminRequest,
  type WebDevice,
  type WebProfile,
} from '@shared/types/desk-web';
import { getAccomplish } from '@/lib/accomplish';
import { Button } from '../ui/button';
import { WebPlanDetails } from '../WebPlanDetails';
import { WebConnections, type WebConnectionProps } from './WebConnections';

const profiles: Record<WebProfile, string> = {
  Monitor: 'Read-only. Follow chats and progress.',
  Chat: 'Send prompts, attach files and organise chats.',
  Build: 'Edit shared files, review Git, check code and use a project console without shell access.',
  Trusted: 'Every permission, including unrestricted commands on this PC.',
};

function isCustom(profile: WebProfile, grants: string[]) {
  const preset = webProfiles[profile];
  return grants.length !== preset.length || !preset.every((key) => grants.includes(key));
}

function canAddProjectTools(grants: string[]) {
  return (
    grants.includes('build') &&
    grants.includes('files') &&
    webBuildAccess(grants).some((tool) => tool.missing.includes('inspect'))
  );
}

function BuildAccessSummary({ grants, shared }: { grants: string[]; shared: boolean }) {
  const tools = webBuildAccess(grants);
  const missing = fullAgentGrants.filter((key) => !grants.includes(key));
  const start = grants.includes('build') && grants.includes('files');
  return (
    <div className="space-y-2 rounded-lg border border-border p-3 text-xs">
      <div className="font-medium">Build tools after saving</div>
      <div role="status" aria-atomic="true">
        {!shared
          ? 'No project shared. Choose a project above to use Build tools.'
          : !start
            ? 'Starting a Build requires both “Start and steer builds” and “Browse and download project files”.'
            : missing.length
              ? 'The agent can work with permitted files. Full desktop tools are restricted.'
              : 'Full desktop agent tools require confirmation below. Your PC policies still apply.'}
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {tools.map((tool) => {
          const locked = !shared || tool.mode === 'locked';
          return (
            <li key={tool.id} className="min-w-0">
              <div className="flex items-center gap-1 font-medium">
                {locked ? (
                  <LockKeyhole size={13} aria-hidden="true" />
                ) : (
                  <ShieldCheck size={13} aria-hidden="true" className="text-primary" />
                )}
                {tool.label} · {locked ? 'Locked' : tool.mode === 'project' ? 'Project' : 'Full'}
              </div>
              <p className="mt-0.5 text-muted-foreground">
                {tool.mode === 'locked' && tool.missing.length
                  ? 'Requires ' + tool.missing.map((key) => '“' + webPermissions[key] + '”').join(' and ') + '.'
                  : !shared && tool.mode !== 'locked'
                    ? 'Share a project to use this tool.'
                    : tool.description}
              </p>
            </li>
          );
        })}
      </ul>
      {missing.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">Why are full desktop agent tools restricted?</summary>
          <p className="mt-2">
            A command can run outside the project. Enabling individual tools does not give the agent full desktop
            access. All projects, explicit trust and every required permission must be granted together.
          </p>
          <div className="mt-2">Missing permissions</div>
          <ul aria-label="Missing desktop permissions" className="mt-1 list-inside list-disc text-muted-foreground">
            {missing.map((key) => (
              <li key={key}>{webPermissions[key]}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Access({
  data,
  device,
  submit,
  cancel,
}: {
  data: WebAdmin;
  device?: WebDevice;
  submit: (v: WebAdminRequest) => Promise<void>;
  cancel: () => void;
}) {
  const [profile, setProfile] = useState<WebProfile>(device?.profile ?? 'Monitor');
  const [grants, setGrants] = useState<string[]>(device?.grants ?? []);
  const [folders, setFolders] = useState(() => device?.projects.filter((id) => id !== '*') ?? []);
  const [all, setAll] = useState(device?.projects.includes('*') ?? false);
  const [trust, setTrust] = useState(false);
  const [saving, setSaving] = useState(false);
  const toggle = (list: string[], key: string) =>
    list.includes(key) ? list.filter((v) => v !== key) : [...list, key];
  const unrestricted = grants.includes('trusted');
  const unavailable = folders.filter((id) => !data.projects.some((project) => project.id === id));
  const stale = !all && unavailable.length > 0;
  const custom = isCustom(profile, grants);
  const ready = !saving && !stale && (!unrestricted || (trust && all));
  const id = device?.deviceId ?? data.pending?.id;
  if (!id) return null;
  return (
    <fieldset
      className="min-w-0 space-y-3 rounded-xl border border-primary/40 bg-background p-4"
      aria-label="Device access"
      disabled={saving}
    >
      <div className="flex items-center justify-between gap-3">
        <strong>{device?.name ?? data.pending?.name}</strong>
        <button type="button" aria-label="Cancel" onClick={cancel}>
          <X size={16} />
        </button>
      </div>
      {!device && (
        <p className="text-sm">
          Only approve if the browser shows{' '}
          <strong className="font-mono tracking-widest text-primary">{data.pending?.check}</strong> and you
          requested this connection.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Every paired browser can read regular chats. Incognito stays in its own session. Choosing a profile resets
        permissions and keeps your project selection.
      </p>
      <div role="group" aria-label="Access profile" className="grid gap-2 sm:grid-cols-2">
        {(Object.keys(webProfiles) as WebProfile[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-description={profiles[name]}
            aria-pressed={profile === name}
            className="rounded-lg border border-border p-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10"
            onClick={() => {
              setProfile(name);
              setGrants([...webProfiles[name]]);
              setTrust(false);
            }}
          >
            <span className="block text-sm font-medium">{name}</span>
            <span className="block text-xs text-muted-foreground">{profiles[name]}</span>
          </button>
        ))}
      </div>
      <div className="text-sm font-medium">Shared projects</div>
      <p className="text-xs text-muted-foreground">
        Sharing a folder includes its subfolders. Share the agent workspace to create new projects. Choosing all
        projects does not grant any additional tool permissions.
      </p>
      <label className="flex gap-2 text-sm">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => {
            setAll(e.target.checked);
            setTrust(false);
          }}
        />
        All projects, including new ones
      </label>
      {!all && (
        <div className="grid max-h-36 grid-cols-2 gap-2 overflow-auto text-xs">
          {!data.projects.length && <span className="col-span-2">Open an agent workspace on the PC first.</span>}
          {data.projects.map((p) => (
            <label key={p.id} className="flex items-start gap-2 break-all">
              <input
                type="checkbox"
                checked={folders.includes(p.id)}
                onChange={() => setFolders(toggle(folders, p.id))}
              />
              {p.agentId} / {p.name}
            </label>
          ))}
        </div>
      )}
      {stale && (
        <div className="space-y-1 text-xs">
          <p role="alert">Some selected folders are unavailable. Restore them or remove them before saving.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setFolders(folders.filter((id) => !unavailable.includes(id)))}
          >
            Remove unavailable folders ({unavailable.length})
          </Button>
        </div>
      )}
      {device && canAddProjectTools(grants) && (
        <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-xs">
          <p>
            Add Git review, code checks and the project console. This keeps your other permissions and folders and
            does not grant shell access. Choose Save permissions to apply.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setGrants([...grants, 'inspect']);
              setTrust(false);
            }}
          >
            Add project tools
          </Button>
        </div>
      )}
      <details open={!!device}>
        <summary className="cursor-pointer text-sm">
          Customise permissions ({grants.length}) · {profile}
          {custom ? ' with changes' : ''}
        </summary>
        <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
          {Object.entries(webPermissions).map(([key, label]) => (
            <label key={key} className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={grants.includes(key)}
                onChange={() => {
                  setGrants(toggle(grants, key));
                  setTrust(false);
                }}
              />
              {label}
            </label>
          ))}
        </div>
      </details>
      <BuildAccessSummary
        grants={grants}
        shared={all ? data.projects.length > 0 : folders.length > unavailable.length}
      />
      {unrestricted && (
        <div className="space-y-2 rounded-lg border border-amber-500/40 p-3 text-xs">
          {!all && <p role="alert">Unrestricted PC execution requires selecting all projects above.</p>}
          <label className="flex items-start gap-2">
            <input type="checkbox" disabled={!all} checked={trust} onChange={(e) => setTrust(e.target.checked)} />I
            trust this browser with my entire PC. Unrestricted commands can read files and perform actions outside
            any project.
          </label>
        </div>
      )}
      {device && (
        <p className="text-xs text-muted-foreground">
          Save any unsaved browser edits first. Updating access reconnects this device.
        </p>
      )}
      <Button
        type="button"
        disabled={!ready}
        onClick={async () => {
          if (!ready) return;
          setSaving(true);
          try {
            await submit({
              op: device ? 'update' : 'approve',
              id,
              profile,
              grants,
              projects: all ? ['*'] : folders,
            });
          } finally {
            setSaving(false);
            setTrust(false);
          }
        }}
      >
        {saving ? 'Saving…' : device ? 'Save permissions' : 'Approve device'}
      </Button>
    </fieldset>
  );
}

// The registry includes requested operations as well as local access changes.
// Neither the action name nor the device label establishes a successful result.
const accessActions = new Map([
  ['enable', 'Enable Web access'],
  ['disable', 'Disable Web access and revoke all devices'],
  ['code', 'Create pairing code'],
  ['cancel', 'Cancel pairing'],
  ['approve', 'Approve device'],
  ['update', 'Update permissions'],
  ['revoke', 'Revoke device'],
]);

function WebAccessHistory({ audit }: Pick<WebAdmin, 'audit'>) {
  const [filter, setFilter] = useState('all');
  const visible = audit.filter(
    ({ action }) => filter === 'all' || accessActions.has(action) === (filter === 'access')
  );
  return (
    <details className="min-w-0 rounded-xl border border-border bg-card p-4 text-xs">
      <summary className="cursor-pointer text-sm font-medium">
        <History size={15} className="mx-1 inline-block" aria-hidden /> Access history
        <span className="ml-2 text-xs font-normal text-muted-foreground">{audit.length}</span>
      </summary>
      <div className="my-3 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-[1_1_12rem] text-muted-foreground">
          Up to 80 recent operations. This log does not confirm the outcome of a request.
        </p>
        <select
          className="rounded-lg border border-border bg-background px-2 py-1.5"
          aria-label="Filter access history"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="all">All activity</option>
          <option value="access">Pairing and access</option>
          <option value="actions">Action requests</option>
        </select>
      </div>
      {visible.length ? (
        <ul aria-label="Recent device activity" className="max-h-64 divide-y divide-border overflow-auto pr-2">
          {visible.map(({ device, action, time }, index) => (
            <li key={time + '-' + index} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-[1_1_10rem] break-words font-medium">
                {accessActions.get(action) ?? action}
              </span>
              <span className="break-all">{device}</span>
              <time className="text-muted-foreground">{new Date(time).toLocaleString()}</time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No activity to show.</p>
      )}
    </details>
  );
}

export function WebDevicesPanel({ onRefreshGateway, ...connections }: WebConnectionProps) {
  const active = useSettingsSectionActive();
  const [data, setData] = useState<WebAdmin>();
  const [editing, setEditing] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const seq = useRef(0);
  const [busy, setBusy] = useState(false);
  const mutating = useRef(false);
  const run = async (request: WebAdminRequest) => {
    if (mutating.current) return;
    const saving = request.op !== 'status';
    if (saving) {
      mutating.current = true;
      setBusy(true);
      setNotice('');
    }
    const current = ++seq.current;
    try {
      const result = await getAccomplish().webAdmin(request);
      if (seq.current !== current) return;
      setData(result);
      setError('');
      setEditing((id) => (result.devices.some((device) => device.deviceId === id) ? id : ''));
      if (request.op !== 'status') {
        if (request.op === 'update') setEditing('');
        setNotice(
          result.startedTaskId
            ? 'Build started. Open Build history to follow it.'
            : request.op === 'approve'
              ? 'Device approved.'
              : request.op === 'update'
                ? 'Permissions saved. The browser will reconnect.'
                : ''
        );
      }
    } catch (e) {
      if (current === seq.current) setError(e instanceof Error ? e.message : 'Could not update web access.');
    } finally {
      if (saving) {
        mutating.current = false;
        setBusy(false);
      }
    }
  };
  useEffect(() => {
    if (active) void run({ op: 'status' });
  }, [active]);
  useEffect(() => {
    if (!active || !data?.enabled || busy || editing) return;
    const id = setInterval(() => {
      if (!document.hidden) void run({ op: 'status' });
    }, data.until ? 2000 : 8000);
    return () => clearInterval(id);
  }, [active, data?.until, data?.enabled, busy, editing]);
  const device = data?.devices.find((d) => d.deviceId === editing);
  const enabled = !!data?.enabled;
  const offline = connections.gatewayStatus?.listening === false;
  return (
    <div className="min-w-0 space-y-4">
      <WebConnections
        {...connections}
        busy={busy}
        enabled={data?.enabled}
        pairing={!!data?.code}
        onRefresh={async () => {
          await run({ op: 'status' });
          try {
            await onRefreshGateway?.();
          } catch {
            setError('Unable to refresh the gateway. Check Gateway & Security and try again.');
          }
        }}
        onToggle={() => {
          if (
            !enabled ||
            window.confirm(
              'Disconnect every paired browser and disable OpenDeskMate Web? Running tasks stay on this PC.'
            )
          )
            void run({ op: enabled ? 'disable' : 'enable' });
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {enabled && data && (
        <>
          {data.plans?.map((plan) => (
            <details key={plan.id} className="rounded-lg border border-primary/40 p-3">
              <summary className="cursor-pointer font-medium">Review Build plan · {plan.project}</summary>
              <div className="mt-3">
                <WebPlanDetails plan={plan} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm('Start this Build using the reviewed prompt and allowance?')) return;
                    void run({ op: 'runPlan', id: plan.id });
                  }}
                >
                  Approve and run
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm('Decline this plan without running it?')) return;
                    void run({ op: 'dismissPlan', id: plan.id });
                  }}
                >
                  Decline
                </Button>
              </div>
            </details>
          ))}
          <section
            aria-label="Paired devices"
            className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">
                Paired devices{' '}
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{data.devices.length}</span>
              </h3>
              {!data.pending && !data.code && (
                <Button size="sm" disabled={busy || !!editing || offline} onClick={() => void run({ op: 'code' })}>
                  <Smartphone /> Pair a device
                </Button>
              )}
            </div>
            {notice && (
              <p role="status" className="text-xs text-primary">
                {notice}
              </p>
            )}
            {data.pending ? (
              <Access key={data.pending.id} data={data} submit={run} cancel={() => void run({ op: 'cancel' })} />
            ) : data.code ? (
              <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3">
                <code className="text-xl tracking-widest text-primary">{data.code}</code>
                <span className="mr-auto text-xs">
                  Enter this one-time code in the browser by {new Date(data.until!).toLocaleTimeString()}.
                </span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({ op: 'cancel' })}>
                  Cancel
                </Button>
              </div>
            ) : (
              !data.devices.length && (
                <p className="text-xs text-muted-foreground">
                  {offline
                    ? 'No browsers paired. Start the gateway before pairing a device.'
                    : 'No browsers paired. Open a Web address above, then choose Pair a device to create a one-time code.'}
                </p>
              )
            )}
            {data.devices.map((d) =>
              device?.deviceId === d.deviceId ? (
                <Access key={d.deviceId} device={d} data={data} submit={run} cancel={() => setEditing('')} />
              ) : (
                <div key={d.deviceId} className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
                  <ShieldCheck size={16} />
                  <div className="mr-auto min-w-0 flex-[1_1_13rem]">
                    <div className="break-words text-sm font-medium">
                      {d.name} · {d.profile}
                      {isCustom(d.profile, d.grants) ? ' with changes' : ''}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {d.projects.includes('*')
                        ? 'All projects'
                        : d.projects.length
                          ? `${d.projects.length} selected folder${d.projects.length === 1 ? '' : 's'}`
                          : 'No projects shared'}{' '}
                      · {d.grants.length ? `${d.grants.length} permissions` : 'Read-only'}
                    </div>
                    {canAddProjectTools(d.grants) && (
                      <div className="text-xs text-primary">Open Access to add project tools.</div>
                    )}
                    <div className="text-xs text-muted-foreground">
                      Last seen {new Date(d.lastSeen).toLocaleString()} · Expires{' '}
                      {new Date(d.expires).toLocaleDateString()}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !!editing || !!data.pending || !!data.code}
                    onClick={() => {
                      setNotice('');
                      setEditing(d.deviceId);
                    }}
                  >
                    Access
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Disconnect ' + d.name + '?')) void run({ op: 'revoke', id: d.deviceId });
                    }}
                  >
                    Revoke
                  </Button>
                </div>
              )
            )}
          </section>
        </>
      )}
      {data && <WebAccessHistory audit={data.audit} />}
    </div>
  );
}
