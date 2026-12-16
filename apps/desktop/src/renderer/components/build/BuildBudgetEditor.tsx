import { useState } from 'react';
import { validBuildBudget, type BuildBudgetPolicy } from '@accomplish/shared';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { budgetDefaults, saveBudgetDefault, useBudgetPreferences, type BudgetScope } from '@/lib/build-budget-preferences';

const descriptions = {
  fixed: 'Pause before sending a request that could exceed this limit.',
  auto: 'Increase only when needed. Pause before exceeding your maximum.',
  warn: 'Notify at the threshold and keep working. Usage can exceed this amount.',
  unlimited: 'No task spending cap. Usage and costs are still tracked. Provider limits still apply.',
};
const selectClass = 'h-8 w-full rounded-md border border-border bg-background px-2 text-xs';
export function BudgetDestination({ scope, change, agent, workspace, defaults }: {
  scope: BudgetScope; change: (value: BudgetScope) => void; agent?: string; workspace?: string; defaults?: boolean;
}) {
  return <label className="block space-y-1">Apply to
    <select className={selectClass} value={scope} onChange={event => change(event.target.value as BudgetScope)}>
      {!defaults && <option value="task">This task only</option>}
      {workspace && <option value="workspace">This workspace</option>}
      {agent && <option value="agent">This agent</option>}
      <option value="all">All new Build tasks</option>
    </select>
    {scope === 'workspace' && <span className="block break-all text-muted-foreground">{workspace}</span>}
    {scope !== 'task' && <span className="block text-muted-foreground">{defaults ? '' : 'Also applies to this task. '}Workspace defaults override agent defaults, then global defaults.</span>}
  </label>;
}

export function BudgetForm({ initial, save, resume, disabled, destination, defaults }: {
  initial: BuildBudgetPolicy; save: (policy: BuildBudgetPolicy, resume: boolean) => Promise<void>;
  resume?: boolean; disabled?: boolean; destination?: React.ReactNode; defaults?: boolean;
}) {
  const [edit, setEdit] = useState<BuildBudgetPolicy>();
  const policy = edit ?? initial;
  const [error, setError] = useState('');
  function update(patch: Partial<BuildBudgetPolicy>) {
    setEdit({ ...policy, ...patch });
    setError('');
  }
  const submit = async (continueBuild: boolean) => {
    if (!validBuildBudget(policy)) {
      setError('Use positive whole numbers. The maximum must cover the starting limit.');
      return;
    }
    try { await save(policy, continueBuild); setEdit(undefined); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save your limit.'); }
  };
  const number = (label: string, field: 'limit' | 'increment' | 'maximum') =>
    <label className="block space-y-1">{label}
      <Input type="number" step={1} min={1} value={policy[field] || ''} disabled={disabled}
        onChange={event => update({ [field]: Number(event.target.value) })} />
    </label>;
  return <form className="space-y-2 text-xs" onSubmit={event => { event.preventDefault(); void submit(false); }}>
    <label className="block space-y-1">Limit mode
      <select className={selectClass} value={policy.mode} disabled={disabled} onChange={e => {
        const mode = e.target.value as BuildBudgetPolicy['mode'];
        update({ mode, limit: policy.limit || initial.limit, ...(mode === 'auto' ? {
          maximum: policy.maximum ?? Math.max(policy.limit, 2_000_000), increment: policy.increment ?? 250_000,
        } : {}) });
      }}>
        <option value="fixed">Fixed limit</option><option value="auto">Automatic increase</option>
        <option value="warn">Warn only</option><option value="unlimited">Unlimited</option>
      </select>
    </label>
    <p className="text-muted-foreground">{descriptions[policy.mode]}</p>
    {policy.mode !== 'unlimited' && number(policy.mode === 'warn' ? 'Warning threshold' : 'Task limit', 'limit')}
    {policy.mode === 'auto' && <>
      <div className="grid grid-cols-2 gap-2">{number('Increase by', 'increment')}{number('Maximum', 'maximum')}</div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={policy.notify !== false} onChange={e => update({ notify: e.target.checked })} />Notify on increases</label>
    </>}
    {policy.mode !== 'unlimited' && <label className="flex items-center gap-2"><input type="checkbox" checked={policy.warnings !== false} onChange={e => update({ warnings: e.target.checked })} />Early warnings at the indicator thresholds</label>}
    {destination}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" disabled={disabled}>{defaults ? 'Save default' : 'Save limit'}</Button>
      {resume && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => void submit(true)}>Save and resume</Button>}
    </div>
  </form>;
}

export function BuildBudgetDefaults({ agent, name }: { agent?: string; name?: string }) {
  const preferences = useBudgetPreferences();
  const workspace = preferences.agentId === agent ? preferences.workspace : undefined;
  const [choice, setChoice] = useState<BudgetScope>('all');
  const scope = choice === 'workspace' && !workspace || choice === 'agent' && !agent ? 'all' : choice;
  const [notice, setNotice] = useState('');
  return <div className="space-y-2 border-b border-border pb-4 text-xs">
    <h3 className="text-sm font-semibold">Build token limit</h3>
    <p>New Build tasks count all agents and cached history. Existing tasks keep their own limits.</p>
    <BudgetDestination defaults scope={scope} agent={agent} workspace={workspace} change={value => { setChoice(value); setNotice(''); }} />
    {scope === 'agent' && <p>{name || agent}</p>}
    {!workspace && <p className="text-muted-foreground">Open a Build workspace to configure its own default.</p>}
    <BudgetForm defaults key={JSON.stringify([scope, agent, workspace, preferences.revision])}
      initial={budgetDefaults(agent, workspace, scope)}
      save={async policy => { saveBudgetDefault(scope, policy, agent, workspace); setNotice('Default saved.'); }} />
    <button className="text-primary underline" onClick={() => {
      try { saveBudgetDefault(scope, null, agent, workspace); setNotice('Default removed.'); }
      catch { setNotice('Could not clear this default.'); }
    }}>Clear this default</button>
    <span role="status" className="ml-2">{notice}</span>
  </div>;
}
