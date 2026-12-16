import { useState } from 'react';
import type { ProviderConfig, SelectedModel } from '@accomplish/shared';
import { getAccomplish } from '@/lib/accomplish';

import { ProviderConnection } from './ProviderConnection';

export const subscriptionPlans = [
  { id: 'chatgpt-plan', name: 'ChatGPT Plus / Pro', note: 'Uses your ChatGPT plan allowance.' },
  { id: 'google-ai-plan', name: 'Gemini · Google AI Ultra', note: 'Ultra pilot only. Google logs prompts, code, tool calls and responses for model improvement, including human review.' },
];

export function SubscriptionAccounts({ providers, onChange, selected }: {
  providers: ProviderConfig[];
  selected?: string;
  onChange: (providers: ProviderConfig[], selection?: SelectedModel) => void;
}) {
  const [expanded, setExpanded] = useState('');
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [message, setMessage] = useState('');
  const [choice, setChoice] = useState<Record<string, string>>({});
  const api = getAccomplish();
  async function change(id: string, action: 'connect' | 'refresh' | 'disconnect' | 'use', model?: string) {
    setFailed('');
    setBusy(id);
    setMessage(action === 'connect' ? 'Preparing OpenCode. Complete sign-in in your browser…' : 'Updating…');
    try {
      if (action !== 'use') await api.manageSubscription(id, action);
      const next = await api.listModelProviders();
      const plan = next.find(p => p.id === id);
      const selection = action === 'use' && model && plan?.models.some(m => m.fullId === model)
        ? { provider: id, model } : undefined;
      if (selection) await api.setSelectedModel(selection);
      onChange(next, selection);
      setMessage(action === 'disconnect' ? 'Disconnected. Choose another model if this was your default.'
        : selection ? 'Default model updated. Start a new chat with an agent using the default model.'
        : 'Connected. Choose a model and select Use model to change your default.');
    } catch (error) {
      if (action === 'connect') setFailed(id);
      setMessage(error instanceof Error ? error.message : 'Could not update this account.');
    } finally { setBusy(''); }
  }

  return (
    <section aria-label="Subscriptions">
      {subscriptionPlans.map(({ id, name, note }) => {
        const plan = providers.find(p => p.id === id);
        const model = [choice[id], selected].find(value => plan?.models.some(m => m.fullId === value)) || plan?.models[0]?.fullId;
        return (
          <ProviderConnection key={id} id={id} name={id === 'chatgpt-plan' ? 'ChatGPT' : 'Google Gemini'}
            kind="Subscription" connected={!!plan} expanded={expanded === id} disabled={!!busy}
            onToggle={() => setExpanded(expanded === id ? '' : id)}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{name}</span>
              <button type="button" className="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-50"
                disabled={!!busy} onClick={() => void change(id, plan ? 'disconnect' : 'connect')}>
                {plan ? 'Disconnect' : 'Sign in'}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{note} Sign in through your browser for Chat and Build Mode.</p>
            {plan && <div className="flex flex-wrap items-center gap-2">
              <select aria-label={name + ' model'} className="min-w-0 flex-1 rounded-md border border-input bg-background p-1 text-xs"
                value={model} onChange={event => setChoice({ ...choice, [id]: event.target.value })}>
                {plan.models.map(m => <option key={m.fullId} value={m.fullId}>{m.id}</option>)}
              </select>
              <button type="button" className="text-xs text-primary" disabled={!!busy} onClick={() => void change(id, 'use', model)}>Use model</button>
              <button type="button" className="text-xs text-muted-foreground" disabled={!!busy} onClick={() => void change(id, 'refresh')}>Refresh</button>
            </div>}
          </ProviderConnection>
        );
      })}
      {message && <div role="status" className="border-t border-border p-3 text-xs">{message} {failed && <button type="button" className="underline" onClick={() => void change(failed, 'disconnect')}>Clear sign-in</button>} {busy && <button type="button" className="underline" onClick={() => void api.manageSubscription(busy, 'cancel')}>Cancel</button>}</div>}
    </section>
  );
}
