import { useState } from 'react';
import { Search } from 'lucide-react';
import type {
  GatewayConnectorExtensionState as Entry,
  GatewayConnectorRuntimeDiscoveryItem as Target,
  GatewayConnectorDiscoverySnapshot,
  MessagingContact,
  MessagingTargetKind,
  MessagingAccess,
  MessagingActionSpec,
} from '@accomplish/shared';
import { type Agent, button, card, field, Label, muted, pair, Toggle } from './MessagingControls';
import {
  type Change,
  type Form,
  guides,
  nativeBot,
  idsWith,
  splitIds,
  targetKind,
  targetNames,
  recipient,
} from './messaging-settings';
import { formatIsoDateTime } from './SettingsDialog.shared';

type Editor = { entry: Entry; form: Form; change: Change };
type Available = { agents: Agent[]; defaultAgentId: string };
type TargetControls = {
  targets: Target[];
  observed?: GatewayConnectorDiscoverySnapshot;
  add: (c: MessagingContact) => void;
  allow: (group: Scope, id: string) => void;
  poll?: (id: string) => void;
};
type Scope = 'users' | 'channels' | 'groups' | 'accounts';

export function IncomingAccess({
  entry,
  form,
  change,
  recordObservations,
  observed,
  targets,
  add,
  allow,
  clear,
}: Editor &
  TargetControls & {
    recordObservations: boolean;
    clear: (all: boolean) => void;
  }) {
  const { id } = entry.definition;
  const native = nativeBot(id),
    guide = guides[id];
  const controls: Array<[Scope, string]> = [
    ['users', native ? 'Allowed DM user IDs' : 'Allowed user IDs'],
    ['channels', 'Allowed channel IDs'],
    ['groups', id === 'discord' ? 'Allowed server IDs' : 'Allowed group IDs'],
  ];
  if (!native) controls.push(['accounts', 'Allowed account IDs']);
  const groups = [
    ['users', observed?.userIds],
    ['channels', observed?.channelIds],
    ['groups', observed?.groupIds],
    ['accounts', observed?.accountIds],
  ] as const;
  const any = groups.some(([, rows]) => rows?.length);
  return (
    <div className="space-y-3">
      <section className={card}>
        <h4 className="text-sm font-semibold">Who can start a conversation?</h4>
        {native ? (
          <Label text="Direct message policy">
            <select
              className={field}
              value={form.dmPolicy}
              onChange={(e) => change({ dmPolicy: e.target.value })}
            >
              <option value="pairing">Pairing · approve individual senders</option>
              <option value="open">Open · anyone unless restricted</option>
              <option value="disabled">Disable direct messages</option>
            </select>
          </Label>
        ) : (
          <Label text="Access policy">
            <select
              className={field}
              value={form.mode}
              onChange={(e) => change({ mode: e.target.value as Form['mode'] })}
            >
              <option value="open">Open · apply any listed restrictions</option>
              <option value="allowlist">Allowlist only</option>
              <option value="disabled">Disable direct messages</option>
            </select>
          </Label>
        )}
        <p className={muted}>
          {native
            ? 'For pairing, verify the sender’s user ID, add it to the DM list below and save. Restrict group access separately.'
            : 'Use one ID per line or separate with commas. Each applicable list restricts who or where can reach the agent. Leave an unused list blank. An account ID alone does not grant access in allowlist mode.'}
        </p>
        <div className={pair}>
          {controls.map(([key, label]) => (
            <Label key={key} text={label}>
              <textarea
                rows={2}
                className={field}
                value={form[key]}
                onChange={(e) => change({ [key]: e.target.value })}
              />
            </Label>
          ))}
        </div>
        <p className={muted}>
          ID restrictions also limit the destinations agents can use. Only direct messages from explicitly
          allowed user IDs can respond to an approval or question with a one-use code. For other
          conversations, use the desktop app.
        </p>
      </section>
      <section className={card}>
        <Toggle
          label="Require mention or command"
          checked={form.mention}
          set={(mention) => change({ mention })}
          help="Limit triggers in shared conversations. Providers vary in how they recognize mentions."
        />
        <div className={pair}>
          <Label text="Command prefix">
            <input
              className={field}
              value={form.prefix}
              placeholder={id === 'telegram' ? '/desk' : '!desk'}
              onChange={(e) => change({ prefix: e.target.value })}
            />
          </Label>
          {guide.poll && (
            <Label
              text="Monitored conversation IDs"
              help={
                id === 'matrix'
                  ? 'Use room IDs. If blank, the channel list or joined rooms apply.'
                  : 'Overrides the polling list. If blank, the connector monitors allowed channel IDs.'
              }
            >
              <textarea
                rows={2}
                className={field}
                value={form.pollTargets}
                onChange={(e) => change({ pollTargets: e.target.value })}
              />
            </Label>
          )}
        </div>
      </section>
      {!!targets.length && (
        <DiscoveredTargets
          {...{ targets, allow, add }}
          poll={
            guide.poll ? (target) => change({ pollTargets: idsWith(form.pollTargets, target) }) : undefined
          }
        />
      )}
      <section className={card}>
        <Toggle
          label="Record observed IDs"
          checked={form.recordObservedIds}
          set={(recordObservedIds) => change({ recordObservedIds })}
          help={
            recordObservations
              ? 'Identify senders and conversations seen by this account. Clear previously stored IDs separately.'
              : 'Turn on Record connector observed IDs in Gateway & Security before enabling it here.'
          }
        />
        <h4 className="text-sm font-medium">Recently observed IDs</h4>
        <p className={muted}>
          Confirm identity independently before allowing a sender. An observed ID does not prove a sender is
          trusted.
        </p>
        {!any && <p className={muted}>No observed IDs on this connection yet.</p>}
        {groups.map(([group, items]) =>
          items?.length ? (
            <details key={group} className="rounded-lg border border-border p-2 text-xs">
              <summary className="cursor-pointer capitalize">
                {group} ({items.length})
              </summary>
              <div className="max-h-64 overflow-auto">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center gap-2 border-t border-border py-2"
                  >
                    <div className="mr-auto">
                      <code>{item.id}</code>
                      <div className={muted}>
                        {item.count} seen · {formatIsoDateTime(item.lastSeenAt)}
                      </div>
                    </div>
                    {(!native || group !== 'accounts') && (
                      <button
                        type="button"
                        className={button}
                        disabled={splitIds(form[group]).includes(item.id)}
                        onClick={() => allow(group, item.id)}
                      >
                        Allow {group.slice(0, -1)}
                      </button>
                    )}
                    {group !== 'accounts' && (
                      <button
                        type="button"
                        className={button}
                        onClick={() =>
                          add({
                            kind: group === 'users' ? 'dm' : group === 'groups' ? 'group' : 'channel',
                            id: item.id,
                            name: '',
                          })
                        }
                      >
                        Add contact
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </details>
          ) : null,
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!any} className={button} onClick={() => clear(false)}>
            Clear this account’s IDs
          </button>
          <button type="button" className={button} onClick={() => clear(true)}>
            Clear IDs for all accounts
          </button>
        </div>
      </section>
    </div>
  );
}

function DiscoveredTargets({ targets, add, allow, poll }: TargetControls) {
  const [query, search] = useState('');
  const filtered = targets.filter((t) =>
    (t.id + ' ' + t.name + ' ' + t.kind).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className={card}>
      <h4 className="text-sm font-semibold">Discovered conversations ({targets.length})</h4>
      <p className={muted}>
        Choose individual IDs to monitor, allow or save. A DM conversation ID can differ from a sender’s user
        ID. Add verified user IDs separately.
      </p>
      <input
        value={query}
        type="search"
        aria-label="Filter discovered conversations"
        className={field}
        onChange={(e) => search(e.target.value)}
        placeholder="Search conversations"
      />
      <div className="max-h-72 overflow-y-auto">
        {!filtered.length && <span className={muted}>No conversations match.</span>}
        {filtered.map((t, index) => (
          <div
            key={t.kind + t.id + index}
            className="flex flex-wrap items-center gap-2 border-b border-border py-2"
          >
            <div className="mr-auto text-sm">
              <strong>{t.name || t.id}</strong>
              <div className={muted}>
                {t.kind} · {t.id}
              </div>
            </div>
            {poll && (
              <button className={button} type="button" onClick={() => poll(t.id)}>
                Monitor
              </button>
            )}
            {t.kind !== 'dm' && (
              <button
                className={button}
                type="button"
                onClick={() => allow(t.kind === 'group' ? 'groups' : 'channels', t.id)}
              >
                Allow {t.kind === 'group' ? 'group' : 'channel'}
              </button>
            )}
            <button
              type="button"
              className={button}
              onClick={() => add({ id: t.id, name: t.name || '', kind: targetKind(t.kind) })}
            >
              Add contact
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Contacts({ form, change }: Pick<Editor, 'form' | 'change'>) {
  const edit = (index: number, patch: Partial<MessagingContact>) => {
    const current = form.contacts[index];
    change({
      contacts: form.contacts.map((c, i) => (i === index ? { ...c, ...patch } : c)),
      defaultRecipient:
        form.defaultRecipient && current.name.trim() === form.defaultRecipient ? '' : form.defaultRecipient,
    });
  };
  return (
    <div className="space-y-3">
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">Saved recipients</h4>
          <button
            type="button"
            className={button}
            onClick={() => change({ contacts: [...form.contacts, { name: '', id: '', kind: 'dm' }] })}
          >
            Add contact
          </button>
        </div>
        <p className={muted}>
          Give each recipient a unique name. Use the actual conversation or recipient ID expected by this
          service. A saved name helps the agent select a destination. Incoming access is managed separately.
        </p>
        {form.contacts.map((c, index) => (
          <div key={index} className="space-y-2 border-t border-border pt-3">
            <div className={pair}>
              <Label text="Contact name">
                <input
                  maxLength={100}
                  className={field}
                  value={c.name}
                  placeholder="Project team"
                  onChange={(e) => edit(index, { name: e.target.value })}
                />
              </Label>
              <Label text="Recipient type">
                <select
                  value={c.kind}
                  className={field}
                  onChange={(e) => edit(index, { kind: e.target.value as MessagingTargetKind })}
                >
                  {Object.entries(targetNames).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </Label>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[140px] flex-1">
                <Label text="Recipient ID">
                  <input
                    maxLength={256}
                    className={field}
                    value={c.id}
                    onChange={(e) => edit(index, { id: e.target.value })}
                  />
                </Label>
              </div>
              <button
                type="button"
                className={button}
                onClick={() =>
                  change({
                    contacts: form.contacts.filter((_, i) => i !== index),
                    defaultRecipient: form.defaultRecipient === c.name.trim() ? '' : form.defaultRecipient,
                  })
                }
              >
                Remove
              </button>
            </div>
          </div>
        ))}
        <Label
          text="Default recipient"
          help="Leave blank to choose a destination each time. Editing this contact clears the default so you can review it again."
        >
          <select
            className={field}
            value={form.defaultRecipient}
            onChange={(e) => change({ defaultRecipient: e.target.value })}
          >
            <option value="">No default</option>
            {form.contacts.map((c, index) =>
              c.name.trim() && c.id.trim() ? (
                <option key={index} value={c.name.trim()}>
                  {c.name.trim()} · {recipient(c)}
                </option>
              ) : null,
            )}
          </select>
        </Label>
      </section>
      <section className={card}>
        <Label
          text="Proactive notifications"
          help="Choose when agents may send updates on their own. Explicit requests still follow sender permissions and approval rules."
        >
          <select
            className={field}
            value={form.notifications}
            onChange={(e) => change({ notifications: e.target.value as Form['notifications'] })}
          >
            <option value="off">Off · explicit requests only</option>
            <option value="away">While I’m away</option>
            <option value="always">Any time</option>
          </select>
        </Label>
      </section>
    </div>
  );
}

const policyNames: Record<MessagingAccess, string> = {
  disabled: 'Disabled',
  read: 'Read only',
  ask: 'Ask before changes',
  write: 'Full access',
  custom: 'Custom',
};
export function AgentAccess({ entry, form, change, agents, defaultAgentId }: Editor & Available) {
  const owner = form.agentId || defaultAgentId;
  return (
    <section className={card}>
      <h4 className="text-sm font-semibold">What can each agent do?</h4>
      <p className={muted}>
        The receiving agent can read and must ask before changes by default. Other agents start disabled.
        Explicit rules override ownership. Uploading files, images or voice always requires approval. These
        limits apply to agent tools, separate from incoming access.
      </p>
      {!agents.length && <p className={muted}>No agent profiles loaded.</p>}
      {agents.map((agent) => {
        const current = form.accessByAgent[agent.id],
          custom = form.allowedActionsByAgent[agent.id] ?? [];
        const normal = agent.id === owner ? 'ask' : 'disabled';
        return (
          <div key={agent.id} className="space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="mr-auto text-sm font-medium">
                {agent.name}
                {agent.id === owner && <div className={muted}>Receiving agent</div>}
              </div>
              <select
                aria-label={'Access for ' + agent.name}
                value={current ?? ''}
                className={field + ' max-w-[240px]'}
                onChange={(e) => {
                  const accessByAgent = { ...form.accessByAgent };
                  if (e.target.value) accessByAgent[agent.id] = e.target.value as MessagingAccess;
                  else delete accessByAgent[agent.id];
                  change({ accessByAgent });
                }}
              >
                <option value="">Default · {policyNames[normal]}</option>
                {Object.entries(policyNames).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            {current === 'custom' && (
              <div className="max-h-64 space-y-2 overflow-auto rounded-lg bg-muted/40 p-3">
                <p className={muted}>
                  Checked actions can run without further approval, except file, image and voice uploads.
                </p>
                {(entry.actions ?? []).map((spec) => (
                  <label key={spec.action} className="flex items-start gap-2 text-xs">
                    <input
                      className="mt-1"
                      type="checkbox"
                      checked={custom.includes(spec.action)}
                      onChange={(e) => {
                        const list = e.target.checked
                          ? [...custom, spec.action]
                          : custom.filter((a) => a !== spec.action);
                        change({
                          allowedActionsByAgent: { ...form.allowedActionsByAgent, [agent.id]: list },
                        });
                      }}
                    />
                    <span>
                      {spec.action.replaceAll('_', ' ')} · {spec.risk}
                      <span className={'block ' + muted}>{spec.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

type Input = {
  type?: string;
  description?: string;
  enum?: string[];
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  format?: string;
};
const samples: Record<string, string> = {
  get_contact: 'Show the profile for [contact or group].',
  get_attachment_chunk: 'Read the next part of the downloaded attachment [receipt ID].',
  get_delivery_status: 'Check the delivery status for [receipt ID].',
  cancel_schedule: 'Cancel my scheduled message [receipt ID].',
  send_choices: 'Ask [conversation] to choose between Monday or Tuesday for a review.',
  list_conversations: 'List conversations seen on this connection.',
  list_channels: 'Which channels or rooms can I access?',
  list_contacts: 'Show my permitted contacts.',
  search_contacts: 'Find contacts named Alex.',
  get_history: 'Summarize the last five messages in [conversation].',
  search_messages: 'Find recent messages about “release” in [conversation].',
  get_message: 'Show [message ID] in [conversation].',
  get_unread: 'Show unread activity in [conversation].',
  get_thread: 'Summarize the thread for [message ID] in [conversation].',
  download_attachment: 'Download [attachment ID] from [message ID] in [conversation].',
  send: 'Send “Meeting at 3” to [conversation].',
  reply: 'Reply “Thanks” to [message ID] in [conversation].',
  send_file: 'Send [document path] to [conversation].',
  send_image: 'Send [image path] to [conversation].',
  send_voice: 'Send [audio path] as a voice message to [conversation].',
  react: 'React to [message ID] in [conversation] with a thumbs up.',
  edit: 'Change my message [message ID] in [conversation] to “Updated time”.',
  delete: 'Delete my message [message ID] in [conversation].',
  forward: 'Forward [message ID] from [source conversation] to [conversation].',
  mark_read: 'Mark [conversation] as read up to [message ID].',
  schedule: 'Schedule “Meeting at 3” for [conversation] at [date, time and time zone].',
};
function Action({
  entry,
  spec,
  copy,
}: {
  entry: Entry;
  spec: MessagingActionSpec;
  copy: (text: string) => void;
}) {
  const inputs = (spec.inputSchema.properties ?? {}) as Record<string, Input>;
  const required = (spec.inputSchema.required ?? []) as string[];
  const example = samples[spec.action] ?? spec.description;
  const prompt = 'Use ' + entry.definition.name + ' (instance ' + entry.config.instanceId + '). ' + example;
  return (
    <details className={card}>
      <summary className="cursor-pointer text-sm font-medium">
        <span className="capitalize">{spec.action.replaceAll('_', ' ')}</span>
        <span className="ml-2 inline-flex rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          {spec.risk}
        </span>
        <span className={'mt-1 block ' + muted}>{spec.description}</span>
      </summary>
      <p className={muted}>
        {spec.targetRequired
          ? 'Choose a recipient by contact name, conversation ID or saved default.'
          : 'No recipient required.'}
      </p>
      {!!spec.inputSchema.oneOf && (
        <p className={muted}>Choose either filePath or base64. Maximum size 1 MiB.</p>
      )}
      {Object.entries(inputs).map(([name, value]) => (
        <div key={name} className="text-xs">
          <strong>{name}</strong> · {required.includes(name) ? 'required' : 'optional'} ·{' '}
          {value.enum?.join(' / ') || value.type || 'value'}
          {value.format && ' (' + value.format + ')'}
          {value.maximum !== undefined && ' (from ' + (value.minimum ?? 0) + ' to ' + value.maximum + ')'}
          {value.maxLength !== undefined && ' (up to ' + value.maxLength.toLocaleString() + ' characters)'}
          {value.maxItems !== undefined && ' (' + (value.minItems ?? 0) + ' to ' + value.maxItems + ' items)'}
          {value.description && <p className={muted}>{value.description}</p>}
        </div>
      ))}
      <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-xs">
        <p>{prompt}</p>
        <button type="button" className={button} onClick={() => copy(prompt)}>
          Copy example prompt
        </button>
      </div>
    </details>
  );
}
export function Actions({ entry, copy }: { entry: Entry; copy: (text: string) => void }) {
  const [query, search] = useState('');
  const actions = (entry.actions ?? []).filter((a) =>
    [a.action, a.action.replaceAll('_', ' '), a.description, a.risk]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <section className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-2.5 text-muted-foreground" size={16} />
        <input
          type="search"
          aria-label="Search actions"
          placeholder="Search actions"
          value={query}
          onChange={(e) => search(e.target.value)}
          className={field + ' pl-9'}
        />
      </div>
      <p className={muted}>
        Expand an action to see inputs and an example. Replace bracketed details before sending. Availability
        depends on provider permissions, the recipient and agent access.
      </p>
      {!actions.length && (
        <p className={muted}>
          {query ? 'No matching actions.' : 'No actions were reported for this account.'}
        </p>
      )}
      {actions.map((spec) => (
        <Action key={spec.action} {...{ entry, spec, copy }} />
      ))}
    </section>
  );
}
