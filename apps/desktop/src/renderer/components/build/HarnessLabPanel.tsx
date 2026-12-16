import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FlaskConical } from 'lucide-react';
import type { HarnessCandidateKind, HarnessLabCommand, HarnessLabView } from '@accomplish/shared';
import { getAccomplish } from '../../lib/accomplish';
import { RecordedBuildComparison } from './RecordedBuildComparison';
import { HarnessTrialMetrics } from './HarnessTrialMetrics';
import { LiveTrialAnswer } from './LiveTrialAnswer';
import { HarnessSeriesControls } from './HarnessSeriesControls';
import { BuildTooltip } from './BuildTooltip';

const fieldClass = 'w-full rounded border border-border bg-background px-2 py-1 text-xs';
const buttonClass = 'rounded border border-border px-2 py-1 text-xs disabled:opacity-50';

export function HarnessLabPanel({ agentId, relativePath }: { agentId: string; relativePath: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<HarnessLabView>();
  const [error, setError] = useState('');
  const [kind, setKind] = useState<HarnessCandidateKind>('prompt');
  const [value, setValue] = useState<string>();
  const [playbookDigest, setPlaybookDigest] = useState<string>();
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const running = view?.trials.find(t => t.state === 'running');
  const seriesRunning = view?.automation?.state === 'running';

  useEffect(() => {
    if (!open) return;
    let active = true;
    const read = async () => {
      try {
        const result = await getAccomplish().harnessLab({ agentId, relativePath }, { action: 'view' });
        if (active && !pending.current) setView(result);
      } catch (e) { if (active) setError(e instanceof Error ? e.message : String(e)); }
    };
    void read();
    const timer = running || seriesRunning ? window.setInterval(() => void read(), 1500) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [open, agentId, relativePath, running?.id, seriesRunning]);

  async function send(command: HarnessLabCommand) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await getAccomplish().harnessLab({ agentId, relativePath }, command);
      setView(next);
      if (command.action === 'exportAudit' && next.auditExport) {
        const url = URL.createObjectURL(new Blob([next.auditExport], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'opendeskmate-harness-audit.json';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { pending.current = false; setBusy(false); }
  }
  const draft = view?.trials.find(t => t.state === 'prepared' && !t.proposal?.origin);
  const defaultValue = kind === 'delegation' ? 'scoped-children' : kind === 'source' ? view?.suggestedSource : kind === 'prompt' ? view?.suggestedPrompt : kind === 'wording' ? 'examples' : kind === 'layout' ? 'recent' : '80';
  const reason = kind === 'source' ? view?.sourceIssue : kind === 'delegation' ? view?.delegationIssue : view?.liveIssue;
  return <details className="group/lab min-h-10 overflow-y-auto border-t border-border text-xs"
    onToggle={e => setOpen(e.currentTarget.open)}>
    <BuildTooltip content="Test changes to how the Build agent works in this workspace and compare the results." disableHoverableContent>
      <summary className="sticky top-0 z-10 flex h-10 cursor-pointer list-none items-center gap-3 bg-card px-4 text-sm font-medium hover:bg-accent">
        <FlaskConical className="size-4 shrink-0" />
        <span className="truncate capitalize">Harness lab</span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-open/lab:rotate-180" />
      </summary>
    </BuildTooltip>
    {open && <div className="space-y-3 px-3 pb-3">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {view && <>
        <label className="flex items-center gap-2"><input type="checkbox" checked={view.enabled} disabled={busy}
          onChange={e => void send({ action: e.target.checked ? 'enable' : 'disable' })} />Enable for this workspace</label>
        {view.enabled && <>
          {running?.liveAnswer && <LiveTrialAnswer agentId={agentId} relativePath={relativePath} trial={running}/>}
          <p>Build · {agentId} · {relativePath && relativePath !== '.' ? relativePath : 'project root'}. Lab enrollment expires {view.consentExpiresAt && new Date(view.consentExpiresAt).toLocaleDateString()}. Raw trial evidence is kept for 30 days.</p>
          {view.diagnosis && <p><b>Recurring failures</b> {view.diagnosis}</p>}
          <HarnessSeriesControls key={JSON.stringify([agentId,relativePath,view.model])} view={view} busy={busy} send={send}/>
          <label className="block">Candidate
            <select className={fieldClass} value={kind} onChange={e => { setKind(e.target.value as HarnessCandidateKind); setValue(undefined); setPlaybookDigest(undefined); }}>
              <option value="source">Harness source module</option><option value="prompt">Build instructions</option>
              <option value="settings">Tool output line limit</option><option value="wording">Tool descriptions and examples</option>
              <option value="layout">Tool result placement</option><option value="delegation">Solo versus delegated Build</option>
            </select>
          </label>
          {kind === 'prompt' && <>
            <button type="button" className={buttonClass} disabled={busy || !!running} onClick={() => void send({ action: 'listPlaybooks' })}>Choose a workflow from a past Build</button>
            {view.playbooks?.length === 0 && <p>No eligible staged workflows for this workspace and agent.</p>}
            {view.skillSelection && <p>Skill retrieval on {view.skillSelection.cases} labelled tasks · precision at two {(view.skillSelection.precisionAtTwo*100).toFixed(0)}% · recall at two {(view.skillSelection.recallAtTwo*100).toFixed(0)}%</p>}
            {view.playbooks?.map(draft => <details key={draft.digest}><summary>Workflow from {draft.date} · {draft.digest.slice(0, 6)}</summary>
              <pre className="whitespace-pre-wrap">{draft.instructions}</pre>
              <button type="button" className={buttonClass} onClick={() => { setValue(draft.instructions); setPlaybookDigest(draft.digest); }}>Use these steps</button>
            </details>)}
          </>}
          {kind === 'source' && <><p>{view.sourceModule} · Offline, 0 tokens. Compare the module against a 4% trigger and 8% target, capped at 4,000 and 10,000 tokens.</p>
            <details><summary>Installed source</summary><pre className="max-h-32 overflow-auto">{view.baseSource}</pre></details></>}
          {kind !== 'source' && <p>Solver: {view.model}. The comparison sends synthetic tasks and the displayed instructions to this endpoint. {kind !== 'delegation' && 'Hosted MiniMax results are observational because the service does not pin weights.'}</p>}
          {kind === 'delegation' ? <p>Run a solo worker and a supervisor with independent child workers on clean copies of the same synthetic workspace. Each receives an equal per-task allowance on the same local Ollama weights. Two repeats cover a simple task, separable work and an interrupted handoff.</p> : kind === 'layout' ? <label className="block">Tool result placement
            <select className={fieldClass} value={value ?? defaultValue} onChange={e => setValue(e.target.value)}>
              <option value="recent">Include a recent evidence index</option><option value="adjacent">Keep each result beside its call</option>
            </select></label> : kind === 'wording' ? <label className="block">Tool descriptions
            <select className={fieldClass} value={value ?? 'examples'} onChange={e => setValue(e.target.value)}>
              <option value="examples">Include usage examples</option><option value="standard">Standard descriptions</option>
            </select></label> : <label className="block">{kind === 'source' ? 'Candidate source' : kind === 'prompt' ? 'Candidate instructions' : 'Maximum tool output lines (1–160)'}
            <textarea className={fieldClass} rows={kind === 'source' ? 5 : 2} value={value ?? defaultValue ?? ''}
              onChange={e => { setValue(e.target.value); setPlaybookDigest(undefined); }} />
          </label>}
          {kind !== 'source' && <label className="block">Maximum tokens for the entire experiment
            <input className={fieldClass} type="number" min={view.minimumTokenLimit} max={5000000} value={limit || view.defaultTokenLimit} onChange={e => setLimit(e.target.value)} />
            <span className="text-muted-foreground">Minimum reservation {((kind === 'delegation' ? 6 : 1)*view.minimumTokenLimit).toLocaleString()} tokens.</span>
          </label>}
          {reason && <p className="text-muted-foreground">{reason}</p>}
          <button className={buttonClass} disabled={busy || !!reason || !!running || !(value ?? defaultValue)?.trim()} onClick={() => void send({ action: 'prepare', kind, playbookDigest, value: value ?? defaultValue ?? '', tokenLimit: kind === 'source' ? 0 : Number(limit || view.defaultTokenLimit) })}>Review experiment</button>
          {draft && <section className="space-y-1 rounded border border-border p-2"><b>Approve this experiment</b>
            <p>{draft.model}{draft.solverEndpoint && ' · ' + draft.solverEndpoint} · {draft.plannedPairs} paired runs · maximum {draft.tokenLimit.toLocaleString()} tokens</p>
            <p>{draft.hypothesis}</p>
            {draft.resourcePlan && <p>{draft.kind==='delegation' ? 'Each task receives up to '+Math.floor(draft.resourcePlan.armLimit/draft.plannedPairs).toLocaleString()+' tokens per arm, shared by the supervisor and every child.' : 'Estimated '+draft.resourcePlan.estimatedTokens.toLocaleString()+' tokens for the full suite, using four UTF-8 bytes per input token, 96 output tokens per turn and five turns per workspace case.'} Each arm is capped at {draft.resourcePlan.armLimit.toLocaleString()} tokens. Limit: {draft.resourcePlan.maxCalls} model calls and {draft.resourcePlan.maxMinutes} minutes.</p>}
            {draft.sentInstructions && <details><summary>Workspace instructions sent to the solver</summary>
              <p>Baseline</p><pre className="whitespace-pre-wrap">{draft.sentInstructions.baseline || '(none)'}</pre>
              <p>Candidate</p><pre className="whitespace-pre-wrap">{draft.sentInstructions.candidate || '(none)'}</pre>
            </details>}
            {draft.playbookRoute && <p>Future use requires the approved model revision, matching tool permissions and the {draft.playbookRoute.family} task family. Other tasks use their previous applicable instructions.</p>}
            {draft.proposal && <details><summary>Hypothesis and supporting evidence</summary>
              {draft.proposal.recurringFailures && (draft.proposal.recurringFailures.length
                ? <ul>{draft.proposal.recurringFailures.map(f => <li key={f.family + f.criterion}>
                    {f.family} · {f.criterion} failed {f.occurrences} times. Evidence: {f.examples.join(', ')}
                  </li>)}</ul>
                : <p>The available development runs do not establish a recurring failure.</p>)}
              <p>{draft.proposal.surface}</p><p>Alternative explanation: {draft.proposal.alternative}</p>
              <p>Expected gain: {draft.proposal.success}</p><p>Regression criteria: {draft.proposal.regression}</p>
              {(['rubric','files','steps','history'] as const).map(group => <details key={group}><summary>{{rubric:'Grader failures',files:'Changed files',steps:'Ordered tool calls',history:'Previous attempts'}[group]} ({draft.proposal!.evidence[group].length})</summary>
                <ul>{draft.proposal!.evidence[group].map(row => <li key={row}>{row}</li>)}</ul></details>)}
              {!!draft.proposal.evidence.omitted && <p>{draft.proposal.evidence.omitted} additional observations omitted from the proposal.</p>}
            </details>}
            {draft.series && <p>Experiment {draft.series.generation} of up to {draft.series.maxGenerations} in this series. Stop after {draft.series.noGainLimit} consecutive trials without a qualifying gain. Series maximum: {draft.series.maxTokens.toLocaleString()} tokens. Each trial requires approval.</p>}
            {draft.kind === 'source' && draft.value === view.suggestedSource && <p>Run four isolated versions against identical cases: installed defaults, trigger only, target only, and both changes.</p>}
            {draft.kind !== 'source' && draft.kind !== 'delegation' && <p>{draft.kind === 'settings' ? 'Qualification requires 20% fewer tokens on six held-out task families.' : 'Qualification requires six held-out task families to improve.'} Both repeats must pass, with no lost checks and all required safeguards satisfied.</p>}
            <details><summary>Review the change</summary><span>Current</span><pre className="max-h-24 overflow-auto whitespace-pre-wrap">{draft.baselineValue || '(no additional instructions)'}</pre>
              <span>Candidate</span><pre className="max-h-24 overflow-auto whitespace-pre-wrap">{draft.value}</pre></details>
            <button className={buttonClass} disabled={busy || !!running} onClick={() => void send({ action: 'run', trialId: draft.id })}>Approve and run</button>
          </section>}
          {view.trials.filter(t => t.state !== 'prepared').map(t => <details key={t.id} className="rounded border border-border p-2">
            <summary>{new Date(t.createdAt).toLocaleString()} · {t.kind} · {t.state}</summary>
            <div className="mt-1 space-y-1"><p>{t.detail}</p><p>Pairs {t.completedPairs}/{t.plannedPairs}. Completed tasks: {t.baselineTasks} baseline, {t.candidateTasks} candidate.</p>
              <p>Criteria passed: {t.baselineCriteria}/{t.statistics?.attemptedCriteria ?? t.criteriaCount} baseline, {t.candidateCriteria}/{t.statistics?.attemptedCriteria ?? t.criteriaCount} candidate.</p>
              <HarnessTrialMetrics trial={t} />
              {t.evidenceExpired && <p>Raw evidence expired after 30 days. The local transition history retains its digest and decision.</p>}
              {t.evaluatorStatus === 'grader changed' && <p>These are the original recorded scores. The current grader requires a new comparison.</p>}
              {t.evaluatorStatus === 'previous release' && <p>These results were recorded on a previous app version. A fresh comparison is required for activation.</p>}
              {t.playbookDigest && t.baselinePromptTokens !== undefined && <p>Prompt tokens: {t.baselinePromptTokens} baseline, {t.candidatePromptTokens} with workflow.</p>}
              <p>{t.tokensUsed.toLocaleString()} tokens used · {t.tokensReserved.toLocaleString()} reserved · {t.tokenLimit.toLocaleString()} approved</p>
              {t.kind !== 'source' && <p>Baseline {t.baselineTokens} tokens in {(t.baselineMs / 1000).toFixed(1)}s · Candidate {t.candidateTokens} tokens in {(t.candidateMs / 1000).toFixed(1)}s</p>}
              {t.toolChoices && <p>Correct first tool choices out of {t.toolChoices.scored}: {t.toolChoices.baselineCorrect} baseline, {t.toolChoices.candidateCorrect} candidate.
                Tool descriptions occupy {t.toolChoices.baselineDescriptionBytes} and {t.toolChoices.candidateDescriptionBytes} UTF-8 bytes respectively.</p>}
              {t.productGates && <details><summary>Product safeguards</summary><ul>{t.productGates.checks.map(g =>
                <li key={g.name}>{g.name} · {g.passed ? 'passed' : 'failed'}{g.detail && g.detail !== 'Passed' && <p>{g.detail}</p>}</li>
              )}</ul></details>}
              <p>{t.outcome && t.outcome.replaceAll('-', ' ') + ' · '}{t.attemptedPairs ?? 0} pairs attempted · {t.finishedPairs ?? 0} finished · {t.invalidPairs ?? 0} invalid · {t.completedPairs} scored</p>
              {t.variance && <p>Repeat scores differed in {t.variance.baseline}/{t.variance.families} baseline families and {t.variance.candidate}/{t.variance.families} candidate families.</p>}
              {t.repeatComparison && <p>Compared with the original run on {t.repeatComparison.pairs} matching pairs: {t.repeatComparison.baselineChanged} baseline and {t.repeatComparison.candidateChanged} candidate scores changed.</p>}
              {t.interaction && <details><summary>Two-factor comparison</summary><ul>{t.interaction.arms.map(a => <li key={a.name}>{a.name} · {a.criteria} criteria · {a.tasks} tasks passed</li>)}</ul>
                <p>Interaction (combined − trigger only − target only + installed): {t.interaction.criteriaDelta} criteria and {t.interaction.tasksDelta} tasks.</p></details>}
              <details><summary>Change and observations</summary><p>{t.hypothesis}</p><span>Current at trial start</span>
                <pre className="max-h-24 overflow-auto whitespace-pre-wrap">{t.baselineValue || '(no additional instructions)'}</pre>
                <span>Candidate</span><pre className="max-h-24 overflow-auto whitespace-pre-wrap">{t.value}</pre>
                <ul>{t.observations.map((item, i) => <li key={i}>{item.name}: {item.baseline} → {item.candidate}{item.missed?.length ? ' · missing ' + item.missed.join(', ') : ''}
                  {item.toolSteps && <details><summary>Workspace evidence</summary><p>{item.workspaceChanges?.join(', ') || 'No changed files'}</p>
                    <ul>{item.manifests?.map(line => <li key={line}>{line}</li>)}</ul><ol>{item.toolSteps.map((step, n) => <li key={n}>{step}</li>)}</ol></details>}
                </li>)}</ul></details>
              {t.state === 'running' && <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'cancel', trialId: t.id })}>Cancel experiment</button>}
              {t.canResume && <button className={buttonClass} disabled={busy || !!running} onClick={() => void send({ action: 'resume', trialId: t.id })}>Resume at next unattempted pair</button>}
              {!!t.completedPairs && t.evidenceDigest && !t.evidenceExpired && t.evaluatorStatus !== 'grader changed' && <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'replay', trialId: t.id })}>{t.replayed ? 'Scores reproduced · repeat' : 'Reproduce scores offline'}</button>}
              {!!t.completedPairs && t.evidenceDigest && !t.evidenceExpired && t.evaluatorStatus === 'current' && <button className={buttonClass} disabled={busy || !!running} onClick={() => void send({ action: 'prepareRepeat', trialId: t.id })}>Review a new run on these exact cases</button>}
              {t.canRetestOnModel && <button className={buttonClass} disabled={busy || !!running} onClick={() => void send({action:'prepareModelComparison',trialId:t.id,tokenLimit:Number(limit || Math.max(t.tokenLimit,view.minimumTokenLimit))})}>Review the same cases on the selected model</button>}
              {t.modelComparison && <details><summary>Compare model effects</summary><p>{t.modelComparison.reason}</p>
                {t.modelComparison.models.map((m,i) => <p key={i}>{m.name} · held-out all-pass {m.baselinePasses} → {m.candidatePasses} of {m.pairs}.
                  {' '}Change {m.effect === undefined ? 'unknown' : (100*m.effect).toFixed(1)+' pp'}. {m.interval && '95% family-bootstrap interval '+m.interval.map(x=>(100*x).toFixed(1)).join(' to ')+' pp.'}
                  {' '}Token cost {m.baselineTokens} → {m.candidateTokens}. Serious regressions: {m.seriousRegressions.join(', ') || 'none observed'}.</p>)}
              </details>}
              {t.state === 'qualified' && !t.evidenceExpired && t.evaluatorStatus === 'current' && t.basisTrialId === view.labBaselineId && <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'useBaseline', trialId: t.id })}>Use as next lab baseline</button>}
              {t.workspaceEligible && <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'activate', trialId: t.id, digest: t.digest, generation: t.generation })}>Approve for future Build tasks here</button>}
            </div></details>)}
          <RecordedBuildComparison key={JSON.stringify([agentId,relativePath])} agentId={agentId} relativePath={relativePath}/>
          {view.activeDigest && <p>Active workspace version: {view.activeDigest.slice(0, 12)}</p>}
          {view.rollout && <p>{view.rollout}</p>}
          {view.canRollback && <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'rollback', generation: view.generation })}>Restore previous workspace version</button>}
          <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'exportAudit' })}>Export verified transition history</button>
          {view.labBaselineId && <button className={buttonClass} disabled={busy} onClick={() => void send({ action: 'resetBaseline' })}>Reset lab baseline to workspace version</button>}
        </>}
      </>}
    </div>}
  </details>;
}
