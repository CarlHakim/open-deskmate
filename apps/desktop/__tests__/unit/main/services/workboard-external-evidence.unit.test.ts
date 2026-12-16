import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { currentExternalProof, refreshExternalProof } from '@main/services/workboard-external-evidence';

vi.setConfig({testTimeout:60_000,hookTimeout:30_000});

// Only GitHub's transport is replaced. Repository origin, HEAD, dirtiness, and cache invalidation use real git processes.
vi.mock('node:child_process',async original=>({
  ...await original<typeof import('node:child_process')>(),
  execFile:(name:string,_args:string[],_options:unknown,cb:(error:Error)=>void)=>{
    if (name!=='gh') throw new Error('Unexpected external command');
    cb(new Error('Use test transport'));
  },
}));
const origin='https://github.com/example/workboard';
const actionUrl=origin+'/actions/runs/50', prUrl=origin+'/pull/8';
let root:string, revision:string;
const git=(cwd:string,...args:string[])=>execFileSync('git',['-c','commit.gpgsign=false','-c','core.hooksPath=unused-hooks','-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim();
const review=(id:number,state:string,who='reviewer',commit=revision)=>({id,state,user:{login:who},commit_id:commit});
function transport(responses:Record<string,unknown>) {
  const fetch=vi.fn(async (url:string)=>{
    const key=url.replace('https://api.github.com/repos/example/workboard/','');
    return new Response(JSON.stringify(responses[key]??{}),{status: key in responses?200:404});
  });
  vi.stubGlobal('fetch',fetch);
  return fetch;
}
const run=()=>({id:50,repository:{full_name:'example/workboard'},head_sha:revision,status:'completed',conclusion:'success',run_attempt:2});
function pr(reviews:unknown[]) {
  return transport({'pulls/8':{number:8,base:{repo:{full_name:'example/workboard'}},head:{sha:revision},draft:false,state:'open'},
    'pulls/8/reviews?per_page=100&page=1':reviews});
}
beforeEach(()=>{
  root=mkdtempSync(path.join(os.tmpdir(),'odm-workboard-proof-'));
  git(root,'init','--quiet');git(root,'remote','add','origin',origin+'.git');
  writeFileSync(path.join(root,'proof.txt'),'content');
  git(root,'add','proof.txt');git(root,'commit','--quiet','-m','Initial proof');revision=git(root,'rev-parse','HEAD');
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();rmSync(root,{recursive:true,force:true});});
it('matches a successful Actions run to the clean repository and the current revision, then invalidates dirty, changed-origin or expired proof',async()=>{
  transport({'actions/runs/50':run()});
  const refresh=()=>refreshExternalProof('p','test',actionUrl,[root]);
  const current=()=>currentExternalProof('p','test',actionUrl);
  await refresh();
  expect(current()).toBe(revision+'/run/50/2');
  expect(currentExternalProof('other-project','test',actionUrl)).toBeUndefined();
  writeFileSync(path.join(root,'proof.txt'),'edited');expect(current()).toBeUndefined();
  git(root,'restore','proof.txt');await refresh();
  git(root,'remote','set-url','origin','https://github.com/other/project.git');expect(current()).toBeUndefined();
  git(root,'remote','set-url','origin',origin);await refresh();
  const time=Date.now();vi.spyOn(Date,'now').mockReturnValue(time+120_001);expect(current()).toBeUndefined();
});
it('rejects forged repository, run ID and revision, unfinished or failed Actions as well as a mismatched URL',async()=>{
  for (const fields of [{repository:{full_name:'example/fake'}},{id:51},{head_sha:'a'.repeat(40)},{status:'in_progress'},{conclusion:'failure'}]) {
    transport({'actions/runs/50':{...run(),...fields}});
    await refreshExternalProof('p','test',actionUrl,[root]);expect(currentExternalProof('p','test',actionUrl)).toBeUndefined();
  }
  const fetch=transport({});
  await refreshExternalProof('p','review',actionUrl,[root]);
  await refreshExternalProof('p','test','https://github.com.evil.invalid/example/workboard/actions/runs/50',[root]);
  expect(fetch).not.toHaveBeenCalled();
});
it('requires a current-head approval, rejects dismissed and outstanding requested changes and revokes an earlier cached green review',async()=>{
  const refresh=()=>refreshExternalProof('p','review',prUrl,[root]);
  const current=()=>currentExternalProof('p','review',prUrl);
  pr([review(8,'APPROVED'),review(9,'COMMENTED')]);await refresh();expect(current()).toBe(revision+'/review/8');
  for (const reviews of [[review(11,'APPROVED','maintainer','b'.repeat(40))],
    [review(12,'APPROVED'),review(13,'DISMISSED')],[review(15,'CHANGES_REQUESTED','alice'),review(16,'APPROVED','bob')]]) {
    pr(reviews);await refresh();expect(current()).toBeUndefined();
  }
  pr([review(20,'CHANGES_REQUESTED'),review(21,'APPROVED')]);await refresh();expect(current()).toBe(revision+'/review/21');
});
it('invalidates project evidence if another matched workspace changes after verification',async()=>{
  const second=mkdtempSync(path.join(os.tmpdir(),'odm-workboard-sibling-'));
  try {
    git(root,'worktree','add','--detach',second,'HEAD');
    transport({'actions/runs/50':run()});
    await refreshExternalProof('multi','test',actionUrl,[root,second]);
    expect(currentExternalProof('multi','test',actionUrl)).toBe(revision+'/run/50/2');
    writeFileSync(path.join(second,'proof.txt'),'different worktree');
    expect(currentExternalProof('multi','test',actionUrl)).toBeUndefined();
  } finally { rmSync(second,{recursive:true,force:true}); }
});
