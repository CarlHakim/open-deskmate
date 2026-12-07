import { beforeEach,afterEach,expect,it,vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BuildTokenBudgetStatus, SubagentRunRecord, TaskConfig } from '@accomplish/shared';
import { RecordedBuilds,compareBuildRuns } from '@main/services/harness-lab/recorded-builds';
import { saveWorkspaceCheckpoint } from '@main/services/build-mode/workspace-checkpoint';
import { saveBuildScope } from '@main/services/build-mode/task-scope';

const state = vi.hoisted(() => ({ dir:'', ledger:{} as BuildTokenBudgetStatus, children:[] as SubagentRunRecord[] }));
vi.mock('electron',() => ({app:{getPath:() => state.dir}}));
vi.mock('@main/services/build-mode/token-budget',() => ({getBuildTokenBudget:() => ({...state.ledger})}));
vi.mock('@main/store/subagentRegistry',() => ({listSubagentRuns:(parent?:string) => state.children.filter(run => !parent || run.parentTaskId === parent)}));
let db:RecordedBuilds;
let project:string;
beforeEach(async () => {
  state.dir = await fs.mkdtemp(path.join(os.tmpdir(),'recorded-builds-'));
  project = path.join(state.dir,'app');
  await fs.mkdir(project);
  db = new RecordedBuilds(path.join(state.dir,'records.sqlite'));
  state.children=[];
  state.ledger={limit:1000,remaining:1000,used:0,reserved:0,cachedInput:0};
});
afterEach(async () => { db.close(); await fs.rm(state.dir,{recursive:true,force:true}); });
async function config(scope:string):Promise<TaskConfig> {
  const checkpoint=randomUUID();
  await saveWorkspaceCheckpoint({id:checkpoint,agentId:'owner',scopeId:scope,workspaceRoot:project,workspaceRelativePath:'.',
    createdAt:'now',totalBytes:0,files:new Map()});
  saveBuildScope(checkpoint,scope,project,{objective:'Produce the private analysis',sourceFiles:[],outputs:['result.txt']});
  return {prompt:'Sensitive prompt',agentId:'owner',workingDirectory:project,buildMode:true,buildBudgetScopeId:scope,buildBaselineId:checkpoint,
    buildDeliverables:[{path:'result.txt',operation:'create'}]};
}
const result = {status:'success' as const,buildDeliverableChecks:[{path:'result.txt',passed:true,detail:'Verified',sha256:'f'.repeat(64)}]};
it('compares equivalent approved tasks with actual child-inclusive/cached usage without exposing prompt or output text', async () => {
  const rev='a'.repeat(64);
  const direct = await config('budget-a');
  db.begin('a',direct,'model',rev);
  expect(db.list(project,'owner')).toEqual([]);
  db.enable(project,'owner',true,Date.now()+60_000);
  db.begin('private',{...direct,privacyMode:'incognito'},'model',rev);
  expect(db.list(project,'owner')).toEqual([]);
  db.begin('a',direct,'model',rev);
  state.ledger.used=90; state.ledger.cachedInput=30;
  db.finish('a',result);
  state.ledger.used=0; state.ledger.cachedInput=0;
  const parallel=await config('budget-b');
  db.begin('b',parallel,'model',rev);
  state.children=[{runId:'child-run',parentTaskId:'b',childTaskId:'c',createdAt:new Date().toISOString(),status:'done'} as SubagentRunRecord];
  db.begin('c',{...parallel,parentTaskId:'b',agentId:'specialist'},'model',rev);
  state.ledger.used=150; state.ledger.cachedInput=70;
  db.finish('b',result);
  const [delegated,single]=db.list(project,'owner');
  expect(compareBuildRuns(single,delegated)).toMatchObject({matched:true,left:{shape:'direct',totalTokens:90,cachedTokens:30},
    right:{shape:'delegated',totalTokens:150,cachedTokens:70,children:1,allPassed:true}});
  expect(JSON.stringify(delegated)).not.toMatch(/sensitive prompt|private analysis|result.txt/i);
  expect(db.list(project,'another-agent')).toEqual([]);
  expect(compareBuildRuns(single,{...delegated,revision:undefined,allowance:200})).toMatchObject({matched:false,reasons:expect.arrayContaining([
    expect.stringContaining('revision'),expect.stringContaining('allowances')])});
});
it('withholds matching when an allowance changes, a recovery has no verified failure condition or a helper model differs',async () => {
  const rev='b'.repeat(64);
  db.enable(project,'owner',true,Date.now()+60_000);
  const run=await config('budget');
  db.begin('parent',run,'model',rev);
  const child = {runId:'run',parentTaskId:'parent',childTaskId:'child',createdAt:new Date().toISOString(),status:'done',recoveryHistory:[{action:'resume'}]} as SubagentRunRecord;
  state.children=[child];
  db.begin('child',{...run,agentId:'other',parentTaskId:'parent'},'different-model',rev);
  state.ledger.used=50;
  db.recoveryStarted(child);
  state.ledger.used=82;state.ledger.limit=2000;
  db.finish('parent',result);
  const [observed]=db.list(project,'owner');
  expect(observed).toMatchObject({shape:'recovered',recoveryTokens:32});
  expect(observed.revision).toBeUndefined(); expect(observed.allowance).toBeUndefined();
  expect(compareBuildRuns(observed,{...observed,id:'fresh',shape:'fresh restart'}).matched).toBe(false);
  expect(() => compareBuildRuns(observed,observed)).toThrow('distinct');
});

it('expires before recording resumes after restart and never backfills an expired observation', async () => {
  const task = await config('old');
  const expires = Date.now()+60_000;
  db.enable(project,'owner',true,expires);
  db.begin('old',task,'model');
  db.close();
  db = new RecordedBuilds(path.join(state.dir,'records.sqlite'));
  const now = vi.spyOn(Date,'now').mockReturnValue(expires);
  try {
    expect(db.interested(task)).toBe(false);
    expect(db.interested({...task,parentTaskId:'old'})).toBe(false);
    db.finish('old',result);
    db.enable(project,'owner',true,expires+60_000);
    db.finish('old',result);
    expect(db.list(project,'owner')[0].complete).toBe(false);
    db.begin('new',await config('new'),'model');
    db.finish('new',result);
    expect(db.list(project,'owner')[0].complete).toBe(true);
  } finally { now.mockRestore(); }
});
