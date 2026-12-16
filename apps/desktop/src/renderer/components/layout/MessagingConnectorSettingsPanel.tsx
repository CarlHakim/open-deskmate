import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type {
  GatewayConnectorExtensionState as Entry,
  GatewayConnectorRuntimeStatus as Status,
  GatewayConnectorDiscoverySnapshot as Observed,
  GatewayConnectorRuntimeDiscoveryItem as Target,
  GatewayConnectorRuntimeTestResult as Test,
  MessagingContact,
} from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';
import { ConnectorState, describeConnector, MessagingConnectorList } from './MessagingConnectorList';
import { Actions, AgentAccess, Contacts, IncomingAccess } from './MessagingConnectorAccess';
import { Activity } from './MessagingConnectorActivity';
import { Setup, Advanced } from './MessagingConnectorSetup';
import { type Agent, button, card, field, muted, primary, Toggle } from './MessagingControls';
import { buildConfig, editSettings, idsWith, nativeBot, type Change } from './messaging-settings';

type Props = {
  entries: Entry[];
  statuses: Map<string, Status>;
  observations: Observed[];
  agents: Agent[];
  defaultAgentId: string;
  recordObservations: boolean;
  icon: (id: string) => ReactNode;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  refreshBindings: () => Promise<void>;
  gatewayUrl: string;
};
const tabs = ['Setup', 'Access', 'Agent access', 'Contacts', 'Actions', 'Activity', 'Advanced'] as const;
type Tab = (typeof tabs)[number];
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : 'Unable to complete that action. Check the connection and try again.';

export default function MessagingConnectorSettingsPanel(props: Props) {
  const { entries, loading, error, refresh } = props;
  const [choice, choose] = useState('');
  const [adding, showAdd] = useState(false);
  const [type, setType] = useState('');
  const [name, setName] = useState('');
  const [busy, lock] = useState(false);
  const [failure, fail] = useState('');
  const dirty = useRef(false);
  const rows = entries.map((e) => describeConnector(e, props.statuses));
  const selected =
    rows.find((row) => row.entry.runtimeKey === choice) ??
    rows.find((row) => row.entry.config.enabled) ??
    rows[0];
  const selectedKey = selected?.entry.runtimeKey;
  useEffect(() => {
    // Keep the first account selected even if the user disables it while another is enabled.
    if (!choice && selectedKey) choose(selectedKey);
  }, [choice, selectedKey]);
  const definitions = [...new Map(entries.map((e) => [e.definition.id, e.definition])).values()];
  const discard = () => !dirty.current || window.confirm('Discard unsaved account changes?');
  function select(key: string) {
    dirty.current = false;
    choose(key);
    showAdd(false);
    fail('');
  }
  const create = async () => {
    if (!type || !discard()) return;
    lock(true);
    fail('');
    try {
      const result = await getAccomplish().createGatewayConnectorExtensionInstance(
        type,
        name.trim() || undefined,
      );
      await refresh();
      select(result.state.runtimeKey);
      setName('');
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock(false);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto text-xs">
          <strong>{definitions.length} services</strong> · {rows.filter((r) => r.running).length} running ·{' '}
          {rows.filter((r) => r.attention).length} need attention
          <p className={muted}>
            Choose an app to set up its first account. Add an instance for another login or bot.
          </p>
        </div>
        <button
          type="button"
          className={button}
          aria-label="Refresh connectors"
          title="Refresh connectors"
          disabled={busy || loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
        <button
          type="button"
          className={primary + ' flex items-center gap-1'}
          aria-expanded={adding}
          disabled={busy || !selected}
          onClick={() => {
            setType(selected.entry.definition.id);
            showAdd(!adding);
          }}
        >
          <Plus size={15} />
          Add connector
        </button>
      </div>
      {adding && (
        <div className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Connector type"
              className={field + ' max-w-[190px]'}
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {definitions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="New instance name"
              className={field + ' flex-1 min-w-[145px]'}
              maxLength={64}
              placeholder="New instance name (optional)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button className={button} type="button" onClick={() => showAdd(false)}>
              Close
            </button>
            <button className={primary} type="button" onClick={() => void create()} disabled={busy || !type}>
              Add instance
            </button>
          </div>
        </div>
      )}
      {(error || failure) && (
        <p role="alert" className="text-sm text-destructive">
          {error || failure}
        </p>
      )}
      {!selected ? (
        <p className={muted}>{loading ? 'Loading messaging connectors…' : 'No connectors available.'}</p>
      ) : (
        <div className="grid min-w-0 items-start gap-4 min-[1100px]:grid-cols-[230px_minmax(0,1fr)]">
          <MessagingConnectorList
            rows={rows}
            selected={selected.entry.runtimeKey}
            icon={props.icon}
            busy={busy || loading}
            onSelect={(key) => {
              if (key !== selected.entry.runtimeKey && discard()) select(key);
            }}
          />
          <Editor
            key={selected.entry.runtimeKey}
            {...props}
            row={selected}
            lock={lock}
            busy={busy}
            dirty={dirty}
            removeSelection={() => select('')}
          />
        </div>
      )}
    </div>
  );
}

type EditorProps = Props & {
  row: ReturnType<typeof describeConnector>;
  busy: boolean;
  lock: (value: boolean) => void;
  dirty: { current: boolean };
  removeSelection: () => void;
};
function Editor({
  row,
  agents,
  defaultAgentId,
  observations,
  recordObservations,
  refresh,
  refreshBindings,
  icon,
  lock,
  busy,
  dirty,
  removeSelection,
  gatewayUrl,
}: EditorProps) {
  const api = getAccomplish();
  const { entry, status } = row;
  const { id, name } = entry.definition,
    { instanceId } = entry.config;
  const [draft, setDraft] = useState<ReturnType<typeof editSettings> | null>(null);
  const form = draft ?? editSettings(entry);
  const [secret, setSecret] = useState('');
  const [generated, generate] = useState('');
  const [tab, go] = useState<Tab>('Setup');
  const [notice, notify] = useState('');
  const [failure, fail] = useState('');
  const [test, setTest] = useState<Test>();
  const [targets, list] = useState<Target[]>([]);
  const [revision, invalidate] = useState(0);
  const observed = observations.find((o) =>
    o.runtimeKey
      ? o.runtimeKey === entry.runtimeKey
      : o.connectorId === id && (o.instanceId ?? 'default') === instanceId,
  );
  const change: Change = (patch) => {
    setDraft({ ...form, ...patch });
    notify('');
    fail('');
  };
  useEffect(() => {
    dirty.current = draft !== null;
  }, [draft, dirty]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail('');
    notify('');
    try {
      await task();
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock(false);
    }
  }
  const copy = (value: string) =>
    void run(async () => {
      await navigator.clipboard.writeText(value);
      notify('Copied to clipboard.');
    });
  function cancel() {
    setSecret('');
    setDraft(null);
    notify('');
    fail('');
    generate('');
  }
  function resetStatus() {
    setTest(undefined);
    list([]);
    invalidate((x) => x + 1);
  }
  function destinationChanged() {
    // Credential changes restart the saved runtime immediately.
    if (form.bridgeUrl.trim() !== (entry.config.bridgeUrl ?? '').trim()) return true;
    return Object.entries(form.options).some(
      ([key, value]) =>
        key.endsWith('_base_url') && value.trim() !== (entry.config.metadata?.[key] ?? '').trim(),
    );
  }
  const save = () =>
    run(async () => {
      if (secret.trim()) throw Error('Save or clear the credential in Setup before saving account changes.');
      const config = buildConfig(entry, form);
      if (config.enabled && !entry.secretSet && !status?.configured)
        throw Error('Save a credential in Setup before enabling this account.');
      if (
        destinationChanged() &&
        entry.secretSet &&
        !window.confirm(
          'This changes the server that receives the saved credential. Continue only if this is the correct trusted server. To use a different credential, clear the existing one first.',
        )
      )
        return;
      await api.setGatewayConnectorExtensionConfig(config);
      setDraft(null);
      resetStatus();
      await Promise.all([refresh(), refreshBindings()]);
      notify(
        form.enabled
          ? 'Account saved. Test the connection and verify a reply.'
          : 'Account saved. This connection is disabled.',
      );
    });
  const updateSecret = (op: 'save' | 'clear' | 'generate') =>
    void run(async () => {
      if (op !== 'clear' && entry.config.enabled && destinationChanged())
        throw Error(
          'Save the new server address before replacing the credential. Clear the saved credential and disable this account first if changing providers.',
        );
      if (
        op === 'generate' &&
        !window.confirm(
          'Generate and save a new shared secret? Replace the matching secret on your external bridge.',
        )
      )
        return;
      if (
        op === 'clear' &&
        !window.confirm('Remove this account’s saved credential and stop its connection?')
      )
        return;
      if (op === 'save' && entry.secretSet && !window.confirm('Replace this account’s saved credential?'))
        return;
      if (op === 'save') {
        await api.setGatewayConnectorExtensionSecret(id, secret.trim(), instanceId);
        generate('');
      } else if (op === 'clear') {
        await api.clearGatewayConnectorExtensionSecret(id, instanceId);
        generate('');
      } else {
        const result = await api.generateGatewayConnectorExtensionSecret(id, instanceId);
        generate(result.secret);
      }
      setSecret('');
      resetStatus();
      await refresh();
      notify(
        op === 'clear' ? 'Credential removed.' : 'Credential saved. Account settings are saved separately.',
      );
    });
  const check = () =>
    run(async () => {
      const result = await api.testGatewayConnectorRuntime(id, instanceId);
      setTest(result);
      if (result.ok) notify(name + ' runtime test passed.');
      else fail(result.detail);
      await refresh();
    });
  const discover = () =>
    run(async () => {
      list([]);
      const found = await api.discoverGatewayConnectorRuntimeTargets(id, instanceId);
      list(found);
      go('Access');
      notify(
        found.length
          ? 'Review discovered conversations in Access.'
          : 'No targets found. Check the saved token, account, provider permissions and whether this account is enabled.',
      );
    });
  const restart = () =>
    run(async () => {
      await api.restartGatewayConnectorRuntime(id, instanceId);
      await refresh();
      notify('Restart requested. Review the current status in Activity.');
    });
  const clear = (all: boolean) =>
    void run(async () => {
      if (
        !window.confirm(
          all ? 'Clear observed IDs for every messaging connector?' : 'Clear observed IDs for this account?',
        )
      )
        return;
      await api.clearGatewayConnectorDiscovery(all ? undefined : id, all ? undefined : instanceId);
      await refresh();
      notify('Observed IDs cleared.');
    });
  const remove = () =>
    void run(async () => {
      if (
        !window.confirm(
          'Delete ' +
            name +
            ' instance “' +
            (entry.config.name || instanceId) +
            '” and its settings and credentials? This cannot be undone.',
        )
      )
        return;
      const result = await api.deleteGatewayConnectorExtensionInstance(id, instanceId);
      if (!result.ok) throw Error('This instance could not be removed.');
      cancel();
      resetStatus();
      go('Setup');
      await Promise.all([refresh(), refreshBindings()]);
      removeSelection();
    });
  const add = (c: MessagingContact) => {
    if (form.contacts.some((contact) => contact.kind === c.kind && contact.id === c.id)) {
      go('Contacts');
      notify('This recipient is already in your contacts.');
      return;
    }
    change({ contacts: [...form.contacts, c] });
    go('Contacts');
    notify('Verify the name, recipient type and destination ID before saving.');
  };
  const settings = { form, change, entry, run, copy };
  return (
    <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid h-10 w-10 place-items-center rounded-xl border border-border bg-background [&_svg]:h-6 [&_svg]:w-6">
          {icon(id)}
        </span>
        <div className="mr-auto">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">{name}</h3>
            <ConnectorState row={row} />
          </div>
          <p className={muted}>
            {entry.config.name || instanceId} ·{' '}
            {row.bridge ? 'Bridge' : nativeBot(id) ? 'Native bot' : 'Provider API'}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={button} disabled={busy} onClick={() => void check()}>
            Test
          </button>
          {!nativeBot(id) && (
            <button type="button" className={button} disabled={busy} onClick={() => void discover()}>
              Discover
            </button>
          )}
          <button type="button" className={button} disabled={busy} onClick={() => void restart()}>
            Restart
          </button>
        </div>
      </div>
      {row.needsTargets && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Choose conversations in Access before polling can receive messages.
        </p>
      )}
      {status?.lastError && tab !== 'Activity' && (
        <p className="text-xs text-destructive">{status.lastError}</p>
      )}
      {draft && (
        <p className={muted}>
          Unsaved changes · Test, Discover and Restart use the saved account. Saving invalidates pending
          scheduled messages.
        </p>
      )}
      <div
        className="flex flex-wrap gap-1 rounded-xl bg-muted/60 p-1"
        role="group"
        aria-label="Connector settings"
      >
        {tabs.map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            className="rounded-lg px-2.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
            onClick={() => go(t)}
          >
            {t}
            {t === 'Actions' ? ' (' + (entry.actions?.length ?? 0) + ')' : ''}
          </button>
        ))}
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      )}
      <fieldset className="min-w-0 space-y-3" disabled={busy}>
        <div hidden={tab !== 'Setup'} className="space-y-3">
          <Toggle
            label="Enable connector"
            checked={form.enabled}
            set={(enabled) => change({ enabled })}
            help="Save changes to start or stop this account."
          />
          <Setup
            {...settings}
            {...{ agents, defaultAgentId, secret, setSecret, updateSecret, generated }}
            dismiss={() => generate('')}
            access={() => go('Access')}
          />
        </div>
        {tab === 'Access' && (
          <IncomingAccess
            {...settings}
            {...{ recordObservations, observed, targets, add, clear }}
            allow={(group, id) => {
              change({ [group]: idsWith(form[group], id) });
              notify('Added to the draft list. Review access before saving.');
            }}
          />
        )}
        {tab === 'Agent access' && <AgentAccess {...settings} {...{ agents, defaultAgentId }} />}
        {tab === 'Contacts' && <Contacts {...settings} />}
        {tab === 'Actions' && <Actions {...{ entry, copy }} />}
        {tab === 'Activity' && <Activity {...{ entry, status, test, agents, revision, run, refresh }} />}
        {tab === 'Advanced' && <Advanced {...settings} {...{ gatewayUrl, remove, refreshBindings }} />}
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
        <button type="button" disabled={busy} className={button} onClick={cancel}>
          Cancel
        </button>
        <button type="button" disabled={busy || !draft} className={primary} onClick={() => void save()}>
          Save changes
        </button>
      </div>
    </div>
  );
}
