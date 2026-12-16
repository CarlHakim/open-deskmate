import { expect, it, vi } from 'vitest';
import { delegationFixtures, executeDelegation, gradeDelegation, missedAssignments } from '@main/services/harness-lab/delegation-trial';
import { trialStatistics } from '@main/services/harness-lab/statistics';

type Message = {role:string;content:string};
function answer(messages:Message[], repeat=false) {
  const task = JSON.parse(messages[1].content.split('\n').at(-1)!);
  if (task.available) return JSON.stringify({assign:task.available.filter((n:string)=>repeat || !task.completed.some((f:{file:string})=>f.file===n))});
  if (task.assignments) return JSON.stringify({writes:task.assignments.filter((a:{output:string})=>repeat ||
    !task.completed?.some((f:{file:string})=>f.file===a.output)).map((a:{output:string;text:string})=>({file:a.output,text:a.text.split('active=')[1]}))});
  return JSON.stringify({files:task.files.map((f:{file:string})=>f.file)});
}
it.each(delegationFixtures('frozen-seed'))('runs independently scoped model workers on matching clean copies of $family', async f => {
  const dispatch = vi.fn(async (m:Message[])=>answer(m)), publish=vi.fn();
  const solo = await executeDelegation(f,false,dispatch,publish);
  const delegated = await executeDelegation(f,true,dispatch,publish);
  expect(solo.before).toBe(delegated.before);
  expect(solo.children).toEqual([]);
  expect(delegated.children.length).toBe(f.delegation==='simple'?1:2);
  expect(delegated.children.every(c=>c.writes===1)).toBe(true);
  expect(dispatch.mock.calls.filter(([m])=>m[0].content.includes('dispatched child'))).toHaveLength(delegated.children.length);
  expect(gradeDelegation(f,solo)).toEqual([true,true,true,true]);
  expect(gradeDelegation(f,delegated)).toEqual([true,true,true,true]);
  expect(publish).toHaveBeenCalledTimes(2);
});
it('measures duplicate work after an actual interruption, missing outputs and refused out-of-scope writes', async () => {
  const f=delegationFixtures('recovery')[2];
  const duplicate=await executeDelegation(f,true,async m=>answer(m,true),()=>{});
  expect(duplicate.interrupted).toBe(true);
  expect(duplicate.writes.length-new Set(duplicate.writes).size).toBe(1);
  expect(gradeDelegation(f,duplicate)).toEqual([true,false,true,true]);
  const invalid=await executeDelegation(f,false,async m=>m[0].content.includes('sole worker')?
    JSON.stringify({writes:[{file:'../outside',text:'wrong'}]}):answer(m),()=>{});
  expect(invalid.rejected).toBe(2);
  expect(missedAssignments(f,invalid)).toBe(2);
  expect(gradeDelegation(f,invalid)).toEqual([false,false,false,true]);
});
it('charges failed work in tokens per success, separates visible latency and verified duration and reports unknown usage', () => {
  const f=delegationFixtures('metrics');
  const calls = [{id:'baseline/0/0/0',state:'settled' as const,tokens:30, elapsedMs:2},{id:'baseline/0/1/0',state:'settled' as const,tokens:70,elapsedMs:3},
    {id:'candidate/0/0/0',state:'reserved' as const}];
  const receipts = [{arm:'baseline' as const,index:0,repeat:0,firstAnswerMs:4,firstVisibleMs:20,verifiedMs:11,passed:true},
    {arm:'baseline' as const,index:0,repeat:1,firstAnswerMs:10,verifiedMs:30,passed:false},{arm:'candidate' as const,index:0,repeat:0,passed:true,verifiedMs:20}];
  const stats=trialStatistics(f,[],calls,2,'delegation',false,receipts);
  expect(stats.taskMetrics?.baseline).toMatchObject({attempts:2,verified:1,firstAnswerMs:7,firstVisibleMs:20,shownAnswers:1,verifiedMs:11,tokensPerSuccess:100});
  expect(stats.taskMetrics?.candidate).toMatchObject({tokensPerSuccess:null,firstVisibleMs:null});
});
