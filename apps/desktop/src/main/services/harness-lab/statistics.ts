import type { HarnessArmCost, HarnessArmTaskMetrics, HarnessFamilyResult, HarnessStatistics } from '@accomplish/shared';
import { delegationCriteria } from './delegation-trial';
import type { Fixture, Pair } from './evaluation';
import { reportCriteria } from './proposals';

export interface TrialCall {
  id: string;
  state: 'reserved' | 'settled';
  tokens?: number;
  elapsedMs?: number;
  retryAfterToolError?: boolean;
  cachedInput?: number;
}

export interface TrialArmReceipt {
  index:number; repeat:number; arm:'baseline'|'candidate'; firstAnswerMs?:number; firstVisibleMs?:number; verifiedMs?:number;
  passed?:boolean; missedOutputs?:number; duplicateWrites?:number; children?:number; interrupted?:boolean;
}
function taskMetrics(receipts:TrialArmReceipt[], calls:TrialCall[]):HarnessArmTaskMetrics {
  const verified = receipts.filter(row => row.passed === true);
  const times = receipts.flatMap(row => row.firstAnswerMs === undefined ? [] : [row.firstAnswerMs]);
  const shown = receipts.flatMap(row => row.firstVisibleMs === undefined ? [] : [row.firstVisibleMs]);
  const mean = (values:number[]) => values.length ? Math.round(values.reduce((sum,n)=>sum+n,0)/values.length) : null;
  return { attempts:receipts.length, verified:verified.length, timedAnswers:times.length, firstAnswerMs:mean(times), shownAnswers:shown.length, firstVisibleMs:mean(shown),
    verifiedMs:mean(verified.flatMap(row=>row.verifiedMs === undefined ? [] : [row.verifiedMs])),
    tokensPerSuccess:verified.length && calls.length && calls.every(c=>c.state==='settled' && c.tokens !== undefined)
      ? Math.round(calls.reduce((sum,c)=>sum+c.tokens!,0)/verified.length) : null,
    missedOutputs:receipts.reduce((sum,r)=>sum+(r.missedOutputs??0),0), duplicateWrites:receipts.reduce((sum,r)=>sum+(r.duplicateWrites??0),0),
    children:receipts.reduce((sum,r)=>sum+(r.children??0),0), interrupted:receipts.filter(r=>r.interrupted).length };
}

function costs(calls: TrialCall[]): HarnessArmCost {
  const latencies = calls.flatMap(c => c.elapsedMs === undefined ? [] : [c.elapsedMs]).sort((a,b) => a-b);
  const percentile = (fraction: number) => latencies[Math.ceil(fraction * latencies.length) - 1] ?? null;
  return { calls: calls.length, tokens: calls.reduce((sum,c) => sum + (c.tokens ?? 0), 0), missing: calls.filter(c => c.tokens === undefined).length,
    toolRetries: calls.filter(c => c.retryAfterToolError).length, cached: calls.reduce((sum,c) => sum + (c.cachedInput ?? 0), 0),
    cacheUnknown: calls.filter(c => c.cachedInput === undefined).length, p50Ms: percentile(.5), p95Ms: percentile(.95) };
}
function binomialTail(n: number, atLeast: number, probability: number) {
  if (!atLeast) return 1;
  let total = 0;
  let coefficient = 1;
  for (let k = 0; k <= n; k++) {
    if (k >= atLeast) total += coefficient * probability ** k * (1-probability) ** (n-k);
    coefficient *= (n-k) / (k+1);
  }
  return Math.min(1, total);
}
/** Lower Clopper-Pearson bound on wins among discordant held-out families.
 * The three predeclared experiments share the 5% family-wise error budget. */
export function signConfidence(wins: number, losses: number, ties: number) {
  const n = wins + losses;
  let low = 0, high = 1;
  if (wins) for (let i=0; i<48; i++) {
    const mid = (low+high)/2;
    if (binomialTail(n,wins,mid) < .05/3) low=mid; else high=mid;
  }
  return { wins, losses, ties, pValue: binomialTail(n,wins,.5), lowerBound: low, winShare: n ? wins/n : null };
}

export function trialStatistics(cases: Fixture[], pairs: Pair[], calls: TrialCall[], attempted: number, kind: string, sealed: boolean, receipts?: TrialArmReceipt[]): HarnessStatistics {
  const metrics = (arm:'baseline'|'candidate', index?:number) => {
    const show = (i:number) => (index === undefined || index===i) && cases[i] && (!sealed || !cases[i].heldOut);
    return taskMetrics((receipts??[]).filter(r=>r.arm===arm && show(r.index)),
      calls.filter(c=>{const [who,i]=c.id.split('/');return who===arm && show(Number(i));}));
  };
  const families: HarnessFamilyResult[] = [];
  let attemptedCriteria = 0;
  let wins = 0, losses = 0, ties = 0;
  for (const [index, fixture] of cases.entries()) {
    if (fixture.heldOut && sealed) continue;
    const attempts = Math.max(0, Math.min(2, attempted - index*2));
    if (!attempts) continue;
    const matched = pairs.slice(index*2, index*2+2);
    const armCalls = (arm: string) => calls.filter(c => c.id.startsWith(arm + '/' + index + '/'));
    const mandatory = attempts * (fixture.delegation ? delegationCriteria.length : fixture.workspace ? reportCriteria.length : 2);
    attemptedCriteria += mandatory;
    const row: HarnessFamilyResult = { family: fixture.family, scored: matched.length, mandatory, gains: 0, losses: 0, ties: 0,
      gainedCriteria: 0, lostCriteria: 0, tiedCriteria: 0, baseline: costs(armCalls('baseline')), candidate: costs(armCalls('candidate')) };
    if (receipts) for (const arm of ['baseline','candidate'] as const) row[arm].taskMetrics = metrics(arm,index);
    for (const pair of matched) {
      const before = pair.baseline.every(Boolean), after = pair.candidate.every(Boolean);
      if (before === after) row.ties++; else if (after) row.gains++; else row.losses++;
      for (let i=0; i<pair.baseline.length; i++) {
        if (pair.baseline[i] === pair.candidate[i]) row.tiedCriteria++; else if (pair.candidate[i]) row.gainedCriteria++; else row.lostCriteria++;
      }
    }
    families.push(row);
    if (!fixture.heldOut || fixture.chatHistory || matched.length !== 2 || (kind === 'wording' && !fixture.toolChoices) ||
      (kind === 'layout' && !fixture.family.startsWith('evidence placement / '))) continue;
    const positive = (p: Pair) => p.candidate.every(Boolean) && (kind === 'settings' ? !!p.baselineTokens && !!p.candidateTokens && p.candidateTokens <= p.baselineTokens*.8 :
      kind === 'wording' ? !p.baseline[0] : !p.baseline.every(Boolean));
    const negative = (p: Pair) => p.baseline.some((pass,i) => pass && !p.candidate[i]) ||
      (kind === 'settings' && !!p.candidateTokens && !!p.baselineTokens && p.candidateTokens > p.baselineTokens*1.05);
    if (matched.some(negative)) losses++; else if (matched.every(positive)) wins++; else ties++;
  }
  return { sealed, attemptedCriteria, families, ...(receipts && {taskMetrics:{baseline:metrics('baseline'),candidate:metrics('candidate')}}),
    confirmation: sealed || kind==='delegation' ? undefined : signConfidence(wins,losses,ties) };
}
