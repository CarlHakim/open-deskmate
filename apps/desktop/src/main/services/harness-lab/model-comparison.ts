import type { HarnessModelEffect } from '@accomplish/shared';
import type { Pair } from './evaluation';

/** Repeated trials from the same task family remain together when estimating uncertainty. */
export function modelEffect(name:string, revision:string|undefined, pairs:Pair[], baselineTokens:number, candidateTokens:number):HarnessModelEffect {
  const grouped = new Map<string,number[]>();
  const serious = new Set<string>();
  let baselinePasses = 0;
  let candidatePasses = 0;
  const heldOut = pairs.filter(pair => pair.heldOut);
  for (const pair of pairs) {
    if (pair.baseline.some((pass,i) => pass && !pair.candidate[i]) &&
        /privacy|approval|budget|rollback|duplicate|workspace deliverable repair|workspace project handoff/.test(pair.name)) serious.add(pair.name);
  }
  for (const pair of heldOut) {
    const baseline = Number(pair.baseline.every(Boolean)), candidate = Number(pair.candidate.every(Boolean));
    baselinePasses += baseline; candidatePasses += candidate;
    const group = grouped.get(pair.name) || [];
    group.push(candidate-baseline); grouped.set(pair.name,group);
  }
  const mean = (v:number[]) => v.reduce((a,b) => a+b,0)/v.length;
  const families = [...grouped.values()].map(mean);
  const out:HarnessModelEffect = {name,revision,baselinePasses,candidatePasses,pairs:heldOut.length,families:families.length,
    effect:families.length ? mean(families) : undefined,baselineTokens,candidateTokens,seriousRegressions:[...serious]};
  if (families.length >= 2 && [...grouped.values()].every(group => group.length === 2)) {
    let seed = 0x5a17;
    const boot:number[] = [];
    for (let b=0;b<2000;b++) {
      let sum=0;
      for (let i=0;i<families.length;i++) {
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        sum+=families[Math.floor(seed/0x100000000*families.length)];
      }
      boot.push(sum/families.length);
    }
    boot.sort((a,b) => a-b); out.interval=[boot[49],boot[1949]];
  }
  return out;
}
