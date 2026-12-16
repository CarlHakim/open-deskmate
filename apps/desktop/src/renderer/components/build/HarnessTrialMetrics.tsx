import type { HarnessArmCost, HarnessArmTaskMetrics, HarnessLabTrial } from '@accomplish/shared';

function taskText(m:HarnessArmTaskMetrics, delegated:boolean) {
  const duration = (n:number|null) => n === null ? 'unreported' : n+' ms';
  return [m.verified+' of '+m.attempts+' verified', 'mean first visible answer '+duration(m.firstVisibleMs)+' ('+m.shownAnswers+' observed in the open lab)',
    'mean first displayable answer '+duration(m.firstAnswerMs)+' ('+m.timedAnswers+' timed)',
    'mean time to verified completion '+duration(m.verifiedMs), 'tokens per successful task '+(m.tokensPerSuccess ?? 'unavailable'),
    ...(delegated ? [m.children+' child runs',m.missedOutputs+' missed outputs',m.duplicateWrites+' duplicate writes',m.interrupted+' interruptions'] : [])].join(' · ');
}

function armText(c: HarnessArmCost) {
  const latency = c.p50Ms === null ? 'unreported latency' : 'p50 ' + c.p50Ms + ' ms, p95 ' + c.p95Ms + ' ms';
  return [c.calls + ' calls', c.tokens + ' reported tokens', c.cached + ' reported cached',
    c.cacheUnknown ? c.cacheUnknown + ' unknown cache counts' : '', c.missing ? c.missing + ' unknown usage totals' : '',
    c.toolRetries + ' tool-error retries', latency].filter(Boolean).join(' · ');
}
export function HarnessTrialMetrics({ trial }: {trial: HarnessLabTrial}) {
  const stats = trial.statistics;
  if (!stats) return null;
  const c = stats.confirmation;
  return <details>
    <summary>Cost, latency and matched outcomes</summary>
    <p>The local rule-based proposer used 0 model tokens and took {trial.proposalMs ?? 0} ms. Each model dispatch has zero automatic transport retries.</p>
    {stats.sealed && <p>Development scores are visible. Held-out scores are sealed until every confirmation pair finishes.</p>}
    {stats.taskMetrics && <><p>{trial.kind==='delegation' ? 'Solo' : 'Baseline'} · {taskText(stats.taskMetrics.baseline,trial.kind==='delegation')}</p>
      <p>{trial.kind==='delegation' ? 'Delegated' : 'Candidate'} · {taskText(stats.taskMetrics.candidate,trial.kind==='delegation')}</p>
      <p>Time starts before workspace setup. Visible timing requires the open lab to display the answer. Displayable timing records publication of a buffered public answer or report draft. Held-out answers stay sealed. Verified time includes grading. Tokens per success include unsuccessful work and every child call.</p></>}
    <p>{stats.attemptedCriteria} mandatory checks per arm in the displayed attempts. Incomplete and invalid pairs contribute zero passes.</p>
    {c && <p>Held-out families: {c.wins} gains, {c.losses} losses, {c.ties} ties. Exact one-sided sign-test p = {c.pValue.toPrecision(3)}.
      {c.winShare !== null && ' Among changed families, the observed win share was ' + (c.winShare*100).toFixed(1) + '%. Its one-sided 98.33% exact interval is ' + (c.lowerBound*100).toFixed(1) + '% to 100%.'}</p>}
    {stats.families.map(f => <details key={f.family}><summary>{f.family} · {f.scored} scored · {f.mandatory} required checks per arm</summary>
      <p>Whole tasks: {f.gains} gains, {f.losses} losses, {f.ties} ties. Individual checks: {f.gainedCriteria} gains, {f.lostCriteria} losses, {f.tiedCriteria} ties.</p>
      <p>Baseline · {armText(f.baseline)}</p><p>Candidate · {armText(f.candidate)}</p>
      {f.baseline.taskMetrics && <p>{trial.kind==='delegation' ? 'Solo' : 'Baseline'} · {taskText(f.baseline.taskMetrics,trial.kind==='delegation')}</p>}
      {f.candidate.taskMetrics && <p>{trial.kind==='delegation' ? 'Delegated' : 'Candidate'} · {taskText(f.candidate.taskMetrics,trial.kind==='delegation')}</p>}
    </details>)}
  </details>;
}
