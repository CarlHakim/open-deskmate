import { expect, it } from 'vitest';
import { isObservationTool, observedToolOutcome } from '@main/opencode/tool-outcome';
import { directAssignmentReason } from '@main/services/subagents/subagent-assignment';
import type { SubagentAssignment } from '@accomplish/shared';

const item = { id:'item-1', usageProjectId:'project-1', title:'New app' };
const project = { id:'project-1' };
const request = { itemId:item.id };
const run = { runId:'run-1', status:'running' };
const done = { runId:'run-2', status:'done' };
const digest = '2'.repeat(64);
const expected = { runId:run.runId };
function outcome(name:string, input:unknown, payload:unknown, wrapped=true) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const output = wrapped ? JSON.stringify([{type:'text',text:raw}]) : raw;
  return observedToolOutcome({status:'completed',input,output},'node-tools_'+name);
}
it.each([
  ['list', {}, {projects:[{...project,items:[item]}]}],
  ['show', request, {project,item}],
  ['show', {projectId:project.id}, {project,columns:[],items:[]}],
  ['create', {}, {project,item}],
  ['update', {workItemId:item.id}, {project,item}],
  ['comment', request, {item,note:{id:'note-1'}}],
  ['complete', request, {item:{...item,completedAt:'2026-02-01T10:00:00Z'}}],
  ['block', request, {item:{...item,blocked:true}}],
  ['unblock', request, {item:{...item,blocked:false}}],
  ['link', request, {item,document:{id:'file-1'}}],
  ['link', request, {item,source:{id:'source-1'}}],
  ['heartbeat', request, {item,timestamp:'2026-02-01T10:00:00Z'}],
  ['heartbeat', {}, {project,timestamp:'2026-02-01T10:00:00Z'}],
] as const)('checks the actual Workboard %s payload in flattened and MCP wrapped returns', (action,input,fields)=>{
  for (const wrapped of [true,false]) {
    expect(outcome('workboard_'+action,input,{ok:true,action,...fields},wrapped).status).toBe('completed');
    expect(outcome('workboard_'+action,input,{ok:true,action},wrapped).failure).toBe('result-error');
    expect(outcome('workboard_'+action,input,'The Workboard request succeeded.',wrapped).failure).toBe('result-error');
  }
});
it('rejects a receipt for the wrong card, project, operation, or requested transition',()=>{
  const accepted={ok:true,action:'complete',item:{...item,completedAt:'now'}};
  for (const [input,value] of [
    [{itemId:'wrong'},accepted], [{projectId:'wrong'},accepted], [request,{...accepted,action:'update'}], [request,{...accepted,item}],
  ]) expect(outcome('workboard_complete',input,value).failure).toBe('result-error');
});

it.each([
  ['spawn', {}, {status:'accepted',targetAgentId:'reviewer',runId:'child',childTaskId:'task'}],
  ['targets', {}, {ok:true,parentAgentId:'parent',subagentsEnabled:true,targets:[{id:'reviewer'}]}],
  ['list', {}, {runs:[run],tree:[],activeCount:1}],
  ['get', expected, run],
  ['get', {...expected,reportOffset:0,reportDigest:digest}, {...expected,start:0,end:2,length:5,digest,text:'hi'}],
  ['archive', expected, {...run,archivedAt:'now'}],
  ['archive', {...expected,archived:false}, run],
  ['close', expected, {...run,closedAt:'now'}],
  ['wait', expected, {completed:false,run,waitedMs:1}],
  ['wait', {runId:done.runId}, {completed:true,run:{...done,status:'error'},waitedMs:1}],
  ['wait_many', {runIds:[run.runId,done.runId]}, {completed:false,runs:[run,done],completedRuns:[done],pendingRuns:[run],waitedMs:0}],
  ['progress', expected, {ok:true,run,progressEvents:[]}],
  ['diagnose', expected, {ok:true,run,diagnosis:{stalled:false}}],
  ['recover', expected, {ok:true,run,recoveryId:'receipt'}],
  ['replace', expected, {ok:true,originalRun:run,replacement:{status:'accepted',runId:'different'},replacementRunId:'different'}],
] as const)('requires the structured result for subagent %s', (action,input,value)=>{
  expect(outcome('subagent_'+action,input,value).status).toBe('completed');
  for (const missing of [null,'','{}','Error: missing result']) expect(outcome('subagent_'+action,input,missing).failure).toBe('result-error');
});
it('distinguishes direct assignment advice, explicit stop and send confirmations, and error diagnostics',()=>{
  for (const [shape,allowance,stopped] of [['simple',100,false],['dependent',100,false],['separable',0,false],['separable',100,true]] as const) {
    const reason=directAssignmentReason({shape} as SubagentAssignment,[],allowance,stopped);
    expect(outcome('subagent_spawn',{},reason).status).toBe('completed');
  }
  expect(outcome('subagent_stop',expected,'Stopped subagent run-1.').status).toBe('completed');
  expect(outcome('subagent_send',expected,'Sent follow-up to subagent run-1.').status).toBe('completed');
  expect(outcome('subagent_send',expected,'Sent follow-up to subagent different.').failure).toBe('result-error');
  expect(outcome('subagent_spawn',{},'Error: no worker accepted').failure).toBe('result-error');
  expect(observedToolOutcome({status:'completed',output:JSON.stringify({isError:true,content:[{type:'text',text:JSON.stringify(run)}]})},'mcp__node_tools__subagent_get').failure).toBe('result-error');
});
it('rejects inconsistent run, completion, pagination, and wait-many membership receipts',()=>{
  expect(outcome('subagent_get',expected,done).failure).toBe('result-error');
  expect(outcome('subagent_wait',expected,{completed:true,waitedMs:0,run}).failure).toBe('result-error');
  expect(outcome('subagent_get',{...expected,reportOffset:0,reportDigest:digest},{...expected,start:0,end:2,length:2,text:'x',digest}).failure).toBe('result-error');
  const wait={completed:false,runs:[run,done],completedRuns:[done],pendingRuns:[run],waitedMs:0};
  for (const invalid of [{...wait,runs:[run]}, {...wait,pendingRuns:[]},{...wait,completedRuns:[run],pendingRuns:[done]}]) {
    expect(outcome('subagent_wait_many',{runIds:[run.runId,done.runId]},invalid).failure).toBe('result-error');
  }
});
it('keeps ongoing calls and first-party observations distinct from failed mutable operations',()=>{
  for (const name of ['workboard_show','workboard_list','subagent_wait','subagent_get','subagent_list','subagent_targets','subagent_wait_many','subagent_diagnose']) {
    expect(isObservationTool('mcp__node_tools__'+name)).toBe(true);
    expect(observedToolOutcome({status:'running'},'node-tools_'+name).failure).toBeUndefined();
  }
  expect(isObservationTool('node-tools_subagent_progress',expected)).toBe(true);
  expect(isObservationTool('node-tools_subagent_progress',{...expected,percentage:0})).toBe(false);
  expect(isObservationTool('node-tools_subagent_progress')).toBe(false);
  expect(isObservationTool('node-tools_workboard_update')).toBe(false);
});

it('requires a receipt for the exact messaging destination and distinguishes scheduling from sending',()=>{
  const account={connector:'telegram',connectorInstanceId:'work',accountId:'team'};
  const input={...account,action:'send',targetId:'123',targetKind:'dm'};
  const sent={...input,ok:true,deliveryId:'r',deliveryStatus:'sent',detail:'Accepted'};
  expect(outcome('messaging_execute',input,sent).status).toBe('completed');
  for(const patch of [{deliveryId:''},{deliveryStatus:'silenced'},{targetId:'124'},{targetKind:'group'},{accountId:'personal'},{connectorInstanceId:'other'}]){
    expect(outcome('messaging_execute',input,{...sent,...patch}).status).toBe('error');
    expect(observedToolOutcome({status:'completed',input,output:JSON.stringify({...sent,...patch})},'file-permission_connector_send_message').status).toBe('error');
  }
  expect(outcome('messaging_execute',{...input,action:'schedule'},{...sent,action:'schedule',deliveryStatus:'pending'}).status).toBe('completed');
  expect(isObservationTool('node-tools_messaging_execute',{action:'get_history'})).toBe(true);
  expect(isObservationTool('node-tools_messaging_execute',{action:'delete'})).toBe(false);
});
