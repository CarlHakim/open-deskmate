import type { HarnessArmCost, HarnessLabTrial } from '@accomplish/shared';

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
    <p>{stats.attemptedCriteria} mandatory checks per arm in the displayed attempts. Incomplete and invalid pairs contribute zero passes.</p>
    {c && <p>Held-out families: {c.wins} gains, {c.losses} losses, {c.ties} ties. Exact one-sided sign-test p = {c.pValue.toPrecision(3)}.
      {c.winShare !== null && ' Among changed families, the observed win share was ' + (c.winShare*100).toFixed(1) + '%. Its one-sided 98.33% exact interval is ' + (c.lowerBound*100).toFixed(1) + '% to 100%.'}</p>}
    {stats.families.map(f => <details key={f.family}><summary>{f.family} · {f.scored} scored · {f.mandatory} required checks per arm</summary>
      <p>Whole tasks: {f.gains} gains, {f.losses} losses, {f.ties} ties. Individual checks: {f.gainedCriteria} gains, {f.lostCriteria} losses, {f.tiedCriteria} ties.</p>
      <p>Baseline · {armText(f.baseline)}</p><p>Candidate · {armText(f.candidate)}</p>
    </details>)}
  </details>;
}
