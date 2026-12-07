import { expect,it } from 'vitest';
import path from 'node:path';
import { WorkspaceVersions, workspaceBundleDigest } from '@main/services/harness-lab/workspace-versions';
import { measureSkillSelection, rankSkills } from '@main/services/skill-relevance';
import { modelEffect } from '@main/services/harness-lab/model-comparison';

it('routes only the qualified family, effective capability profile and model; fallback survives rollback', () => {
  const db = new WorkspaceVersions(':memory:');
  try {
    const scope = {workspace:path.resolve('scope'),agentId:'owner',model:'ollama/model-x'};
    const capability = 'c'.repeat(64);
    const bundle = {systemPromptAppend:'Use the tested workflow.'};
    db.activate(scope,0,{scope,qualified:true,trialId:'t',candidateDigest:workspaceBundleDigest(bundle),parentDigest:null,
      bundle,modelRevision:'f'.repeat(64),playbookRoute:{family:'create/json',capability}});
    expect(db.forTask('wrong-kind',scope,undefined,'update/json',capability)).toEqual({});
    expect(db.forTask('restricted',scope,undefined,'create/json','d'.repeat(64))).toEqual({});
    expect(db.forTask('other-model',{...scope,model:'other'},undefined,'create/json',capability)).toEqual({});
    expect(db.forTask('selected',scope,undefined,'create/json',capability)).toEqual(bundle);
    expect(db.pinnedRevision('selected')).toBe('f'.repeat(64));
    expect(db.forTask('selected',scope,undefined,'create/json','changed')).toEqual({});
    db.rollback(scope,1);
    expect(db.forTask('after',scope,undefined,'create/json',capability)).toEqual({});
  } finally { db.close(); }
});
it('scores the running selector on labelled relevant skill pairs and abstains on unrelated words', () => {
  const metrics = measureSkillSelection();
  expect(metrics.cases).toBe(5);
  expect(metrics.recallAtTwo).toBeGreaterThanOrEqual(.8);
  expect(metrics.precisionAtTwo).toBeGreaterThanOrEqual(.8);
  expect(rankSkills([{id:'log',name:'Log analysis'}],'catalogue of fish')).toEqual([]);
});

it('estimates model effects with repeated trials clustered by family and exposes safety losses', () => {
  const pairs=[0,1].flatMap(() => [
    {name:'repair',heldOut:true,baseline:[false,true],candidate:[true,true]},
    {name:'privacy',heldOut:true,baseline:[true,true],candidate:[false,true]},
  ]);
  expect(modelEffect('model','rev',pairs,40,52)).toMatchObject({ effect:0, interval:[-1,1],pairs:4,baselinePasses:2,
    candidatePasses:2,families:2,seriousRegressions:['privacy'],baselineTokens:40,candidateTokens:52 });
  expect(modelEffect('model',undefined,pairs.slice(0,1),20,20).interval).toBeUndefined();
});
