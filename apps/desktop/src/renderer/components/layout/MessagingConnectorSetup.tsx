import { useState } from 'react';
import type { GatewayConnectorExtensionState as Entry } from '@accomplish/shared';
import { type Agent, button, card, field, Label, muted, pair, primary, Toggle } from './MessagingControls';
import {
  type Change,
  type Form,
  bridgeConnector,
  externalBridge,
  nativeBot,
  guides,
  masked,
  optionLabel,
  parseOptions,
  secretKey,
  templateFor,
} from './messaging-settings';
import { CONNECTOR_METADATA_TEMPLATE_BY_ID } from './SettingsDialog.shared';

type Editor = {
  entry: Entry;
  form: Form;
  change: Change;
  run: (fn: () => Promise<void>) => void;
  copy: (value: string) => void;
};
type SetupProps = Editor & {
  agents: Agent[];
  defaultAgentId: string;
  secret: string;
  setSecret: (value: string) => void;
  updateSecret: (op: 'save' | 'clear' | 'generate') => void;
  generated: string;
  dismiss: () => void;
  access: () => void;
};
function Options({
  names,
  entry,
  form,
  change,
}: { names: string[] } & Pick<Editor, 'form' | 'entry' | 'change'>) {
  const template = CONNECTOR_METADATA_TEMPLATE_BY_ID[entry.definition.id];
  return (
    <div className={pair}>
      {names.map((key) => {
        const hidden = secretKey(key);
        const saved = hidden && form.options[key] === masked;
        const hint = template?.lines.find(([name]) => name === key)?.[1];
        return (
          <div className="space-y-2" key={key}>
            <Label
              text={optionLabel(key)}
              help={saved ? 'Saved securely. Enter a replacement or clear it.' : undefined}
            >
              <input
                type={hidden ? 'password' : 'text'}
                autoComplete="off"
                className={field}
                value={saved ? '' : (form.options[key] ?? '')}
                placeholder={saved ? 'Saved' : hidden ? 'Enter a value' : hint}
                onChange={(e) => change({ options: { ...form.options, [key]: e.target.value } })}
              />
            </Label>
            {saved && (
              <button
                type="button"
                className={button}
                onClick={() => change({ options: { ...form.options, [key]: '' } })}
              >
                Clear {optionLabel(key)}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Setup({
  entry,
  form,
  change,
  agents,
  defaultAgentId,
  secret,
  setSecret,
  updateSecret,
  generated,
  dismiss,
  copy,
  access,
}: SetupProps) {
  const { id } = entry.definition;
  const guide = guides[id];
  const bridge = bridgeConnector(id);
  const external = externalBridge(id, form.bridgeUrl);
  const native = nativeBot(id);
  const allowGenerate = external && form.bridgeUrl.trim() === entry.config.bridgeUrl?.trim();
  return (
    <div className="space-y-3">
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">1. Connect your account</h4>
          <span className={muted}>
            {external
              ? 'External bridge'
              : bridge
                ? 'Built-in bridge'
                : native
                  ? 'Native bot'
                  : 'Provider API'}
          </span>
        </div>
        <p className={muted}>
          {external
            ? 'Use the shared secret configured on your bridge. The worker must support the OpenDeskMate events, health, targets and send endpoints.'
            : guide.instructions}
        </p>
        <div className={pair}>
          <Label text="Account label">
            <input
              className={field}
              maxLength={64}
              placeholder="Work or Personal"
              value={form.name}
              onChange={(e) => change({ name: e.target.value })}
            />
          </Label>
          <Label text="Account scope">
            <input
              className={field}
              maxLength={128}
              placeholder="Optional account ID"
              value={form.accountId}
              onChange={(e) => change({ accountId: e.target.value })}
            />
          </Label>
        </div>
        {(bridge || guide.address) && (
          <Label
            text={guide.address || 'External bridge URL'}
            help={
              bridge
                ? 'Leave blank for the built-in bridge. Enter a trusted bridge URL only if you operate a separate worker.'
                : undefined
            }
          >
            <input
              type="url"
              className={field}
              value={form.bridgeUrl}
              placeholder={
                bridge
                  ? 'Built-in bridge'
                  : id === 'matrix'
                    ? 'https://matrix-client.matrix.org'
                    : 'https://chat.example.com'
              }
              onChange={(e) => change({ bridgeUrl: e.target.value })}
            />
          </Label>
        )}
        {!external && guide.options && <Options names={guide.options} {...{ entry, form, change }} />}
        {bridge && !external && (
          <div className="rounded-lg bg-muted/40 p-3">
            <p className="text-xs font-medium">Incoming webhook path</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <code className="text-xs">/connector/{id}/webhook</code>
              <button type="button" className={button} onClick={() => copy('/connector/' + id + '/webhook')}>
                Copy path
              </button>
            </div>
            <p className={muted}>
              The local bridge listens on 127.0.0.1, port 9231 by default. Some providers need a publicly
              reachable HTTPS callback for this path. Keep the rest of the bridge private.
            </p>
          </div>
        )}
        <Label text={external ? 'Bridge shared secret' : guide.token}>
          <input
            type="password"
            autoComplete="off"
            className={field}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={native ? guide.token : 'Connector token / shared secret'}
          />
        </Label>
        <p className={muted}>
          {entry.secretSet
            ? 'A credential is saved. Enter a new value only to replace it.'
            : 'No credential saved.'}{' '}
          Credentials are saved separately. Changes invalidate pending messages.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={button}
            disabled={!secret.trim()}
            onClick={() => updateSecret('save')}
          >
            {native ? 'Save token' : 'Save secret'}
          </button>
          {entry.secretSet && (
            <button type="button" className={button} onClick={() => updateSecret('clear')}>
              {native ? 'Clear token' : 'Clear secret'}
            </button>
          )}
          {allowGenerate && (
            <button type="button" className={button} onClick={() => updateSecret('generate')}>
              Generate bridge secret
            </button>
          )}
        </div>
        {generated && (
          <div className="rounded-lg border border-border p-3 text-xs">
            <p>Copy this new secret to your bridge before leaving this account.</p>
            <div className="mt-2 flex gap-2">
              <button type="button" className={button} onClick={() => copy(generated)}>
                Copy bridge secret
              </button>
              <button type="button" className={button} onClick={dismiss}>
                Dismiss
              </button>
            </div>
          </div>
        )}
      </section>
      <section className={card}>
        <h4 className="text-sm font-semibold">2. Route incoming messages</h4>
        <Label text="Receiving agent">
          <select
            className={field}
            value={form.agentId}
            onChange={(e) => change({ agentId: e.target.value })}
          >
            <option value="">
              Use default agent
              {agents.find((a) => a.id === defaultAgentId)?.name
                ? ' · ' + agents.find((a) => a.id === defaultAgentId)?.name
                : ''}
            </option>
            {form.agentId && !agents.some((a) => a.id === form.agentId) && (
              <option value={form.agentId}>Unavailable · {form.agentId}</option>
            )}
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Label>
        <Toggle
          label="Auto-bind gateway routing"
          checked={form.autoBindRouting}
          set={(autoBindRouting) => change({ autoBindRouting })}
          help="Maintain a gateway rule for this connection. More specific routes can take priority. Turning this off keeps the receiving agent as the fallback."
        />
      </section>
      <section className={card}>
        <h4 className="text-sm font-semibold">3. Review access and test</h4>
        <p className={muted}>
          Choose who can contact this agent, then enable and save the connector. Test checks saved settings.
          Send a command from a permitted account to verify an actual reply.
        </p>
        <button type="button" className={primary} onClick={access}>
          Review incoming access
        </button>
      </section>
    </div>
  );
}

export function Advanced({
  entry,
  form,
  change,
  run,
  copy,
  gatewayUrl,
  remove,
  refreshBindings,
}: Editor & {
  gatewayUrl: string;
  remove: () => void;
  refreshBindings: () => Promise<void>;
}) {
  const { id } = entry.definition;
  const guide = guides[id];
  const sensitive = Object.keys(form.options).filter((k) => secretKey(k) && !guide.options?.includes(k));
  const [privateKey, setPrivateKey] = useState('');
  const template = templateFor(id);
  const apply = (replace: boolean) =>
    run(async () => {
      if (
        replace &&
        !window.confirm('Replace advanced metadata in this draft? Dedicated fields and credentials are kept.')
      )
        return;
      const next = replace ? template : { ...template, ...parseOptions(id, form.extra) };
      change({
        extra: Object.entries(next)
          .map(([k, v]) => k + '=' + v)
          .join('\n'),
      });
    });
  const rpc = gatewayUrl + '/gateway/rpc';
  return (
    <div className="space-y-3">
      <section className={card}>
        <h4 className="text-sm font-semibold">Connection details</h4>
        <div className={muted}>
          Instance <code>{entry.config.instanceId}</code> · Binding <code>{entry.bindingId}</code>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={button} type="button" onClick={() => copy(entry.config.instanceId)}>
            Copy instance ID
          </button>
          <button type="button" className={button} onClick={() => run(refreshBindings)}>
            Refresh bindings
          </button>
        </div>
        {nativeBot(id) && (
          <Toggle
            label="Receive attachments"
            checked={form.receiveAttachments}
            set={(receiveAttachments) => change({ receiveAttachments })}
            help="Only direct messages from explicitly allowed users. Text, Markdown, JPEG and PNG files up to 3 MiB."
          />
        )}
        {!nativeBot(id) && (
          <Label
            text="Polling interval in milliseconds"
            help="Choose between 1,000 and 60,000. A blank field uses the provider default."
          >
            <input
              type="number"
              min={1000}
              max={60000}
              className={field}
              placeholder={id === 'matrix' ? '7000' : '5000'}
              value={form.interval}
              onChange={(e) => change({ interval: e.target.value })}
            />
          </Label>
        )}
        {gatewayUrl && (
          <details className={muted}>
            <summary className="cursor-pointer">Gateway RPC</summary>Use <code>chat.send</code> with channel{' '}
            <code>{id}</code> at <code>{rpc}</code>.
          </details>
        )}
      </section>
      <section className={card}>
        <h4 className="text-sm font-semibold">Advanced metadata</h4>
        <p className={muted}>
          Use one key=value pair per line. Edit common options in Setup or Access and use private fields below
          for secrets.
        </p>
        {!!Object.keys(template).length && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => apply(false)}>
              Merge template
            </button>
            <button type="button" className={button} onClick={() => apply(true)}>
              Replace template
            </button>
          </div>
        )}
        {externalBridge(id, form.bridgeUrl) && (
          <p className={muted}>
            Only add bridge_actions supported by your worker. List action names separated by commas.
          </p>
        )}
        <Label text="Additional settings">
          <textarea
            rows={5}
            className={field + ' font-mono'}
            value={form.extra}
            onChange={(e) => change({ extra: e.target.value })}
          />
        </Label>
        <Options {...{ entry, form, change }} names={sensitive} />
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[140px] flex-1">
            <Label text="Private field name">
              <input
                className={field}
                value={privateKey}
                placeholder="provider_token"
                onChange={(e) => setPrivateKey(e.target.value)}
              />
            </Label>
          </div>
          <button
            type="button"
            className={button}
            onClick={() =>
              run(async () => {
                const key = privateKey.trim().toLowerCase();
                if (!secretKey(key) || !/^[a-z0-9._-]{1,64}$/.test(key))
                  throw Error('Use a private field name such as provider_token or api_key.');
                if (guide.options?.includes(key) || Object.hasOwn(form.options, key))
                  throw Error('That field already exists. Edit it in Setup or Advanced.');
                change({ options: { ...form.options, [key]: '' } });
                setPrivateKey('');
              })
            }
          >
            Add private field
          </button>
        </div>
        <Label text="Notes">
          <textarea
            className={field}
            rows={3}
            value={form.notes}
            placeholder="Internal notes without secrets"
            onChange={(e) => change({ notes: e.target.value })}
          />
        </Label>
      </section>
      <button type="button" className={button + ' text-destructive'} onClick={remove}>
        Delete instance
      </button>
    </div>
  );
}
