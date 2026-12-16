import { useState } from 'react';
import type { HarnessLabCommand, HarnessLabView } from '@accomplish/shared';

const field = 'rounded border border-border bg-background px-2 py-1 text-xs';
export function HarnessSeriesControls({ view, busy, send }: { view: HarnessLabView; busy: boolean; send: (command: HarnessLabCommand) => Promise<void> }) {
  const [cap, setCap] = useState('');
  const [generations, setGenerations] = useState('3');
  const [noGain, setNoGain] = useState('2');
  const series = view.automation;
  const active = series?.state === 'running';
  return <details className="space-y-2 rounded border border-border p-2"><summary>Automated experiments</summary>
    <p>Each generation tests a different change. A qualifying winner becomes the baseline for the next experiment. One token allowance covers both versions and every generation.</p>
    <p>Solver: {view.model}. It receives synthetic tasks and the baseline and candidate instructions. The local proposer uses development results and counters from Build runs you opted to record.</p>
    {!!view.discovery?.length && <details><summary>Candidate hypotheses</summary><ul>{view.discovery.map(h =>
      <li key={h.title}><details><summary>{h.title} · {h.origin}</summary>
        <p>{h.kind}</p><pre className="max-h-24 overflow-auto whitespace-pre-wrap">{h.value}</pre>
        {h.references.length > 0 && <p>Evidence {h.references.join(', ')}</p>}</details></li>)}</ul></details>}
    <div className="grid gap-1">
      <label>Total token limit <input className={field} type="number" min={view.minimumTokenLimit} max={5000000} value={cap || String(view.defaultTokenLimit)} onChange={e => setCap(e.target.value)} /></label>
      <label>Maximum generations <input className={field} type="number" min={1} max={8} value={generations} onChange={e => setGenerations(e.target.value)} /></label>
      <label>Stop after consecutive generations without a gain <input className={field} type="number" min={1} max={Number(generations)} value={noGain} onChange={e => setNoGain(e.target.value)} /></label>
    </div>
    <button className={field} disabled={busy || active || !!view.liveIssue || series?.state === 'paused'} onClick={() => void send({ action: 'prepareSeries', maxTokens: Number(cap || view.defaultTokenLimit), maxGenerations: Number(generations), noGainLimit: Number(noGain) })}>Review series</button>
    <label className="block"><input type="checkbox" checked={!!view.deploymentGranted} disabled={busy || !!view.liveIssue}
      onChange={e => void send({ action: 'grantSeriesDeployment', enabled: e.target.checked })} /> Automatically apply qualified prompt and settings changes for this workspace, agent and pinned model until enrollment expires</label>
    {series && <section aria-label="Experiment series" className="space-y-1">
      <p>{series.state} · {series.steps.length}/{series.maxGenerations} generations · {series.noGains}/{series.noGainLimit} consecutive generations without a gain</p>
      <p>{series.spent.toLocaleString()} used + {series.reserved.toLocaleString()} reserved of {series.maxTokens.toLocaleString()} total tokens. {series.reason}</p>
      <ol>{series.steps.map(step => <li key={step.trialId}>{step.hypothesis} · {step.state}{step.promoted && ' · selected as baseline'}{step.applied && ' · applied to workspace'}</li>)}</ol>
      {series.state === 'prepared' && <button className={field} disabled={busy} onClick={() => void send({ action: 'runSeries', seriesId: series.id })}>Approve up to {series.maxTokens.toLocaleString()} tokens and start</button>}
      {series.state === 'paused' && <button className={field} disabled={busy} onClick={() => void send({ action: 'resumeSeries', seriesId: series.id })}>Resume with remaining allowance</button>}
      {['running', 'paused', 'prepared'].includes(series.state) && <button className={field} disabled={busy} onClick={() => void send({ action: 'cancelSeries', seriesId: series.id })}>Cancel series</button>}
    </section>}
  </details>;
}
