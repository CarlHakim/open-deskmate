import { expect, it } from 'vitest';
import { observedToolOutcome } from '@main/opencode/tool-outcome';

const receipt=(tool:string,value:unknown,input:unknown={})=>observedToolOutcome({status:'completed',input,
  output:JSON.stringify({content:[{type:'text',text:JSON.stringify(value)}]})},'mcp__build-runtime-tools__'+tool);
const empty={ok:true};
it('requires consistent dispatch evidence from current preview tests before crediting their results', () => {
  const input = {actions:[{type:'click',selector:'#history'}]};
  const step = {action:'click',ok:true,effect:'dispatched'};
  const result = {ok:true,interactionEffects:'dispatched',steps:[step]};
  expect(receipt('run_ui_interaction_test',result,input).status).toBe('completed');
  for (const wrong of [
    {...result,steps:[{...step,effect:'none'}]}, {...result,interactionEffects:'unknown'},
    {...result,steps:[{action:'click',ok:true}]}, {ok:true,steps:[step]},
  ]) expect(receipt('run_ui_interaction_test',wrong,input).status).toBe('error');
  expect(receipt('run_ui_interaction_test',result,{}).status).toBe('error');
});
it.each([
  ['run_quality_checks',{status:'success',checks:[{kind:'test',status:'success'}]},{kinds:['test']}],
  ['get_git_summary',{available:true,isRepository:true,files:[]},{}],
  ['get_prior_result',{status:'completed',reference:'call-a',text:'compiler output'},{reference:'call-a'}],
  ['get_page_snapshot',{ok:true,url:'http://127.0.0.1:3000',elements:[]},{}],
  ['capture_preview_screenshot',{ok:true,filePath:'preview.png'},{}],
  ['capture_full_page_preview',{ok:true,filePath:'full.png'},{}],
  ['get_runtime_logs',{ok:true,logs:[],nextCursor:0},{}],
  ['get_terminal_snapshot',{ok:true,snapshot:{},activeEntries:[]},{}],
  ['start_runtime',{ok:true,snapshot:{runtime:{status:'starting'}}},{}],
  ['restart_runtime',{ok:true,snapshot:{runtime:{status:'running'}}},{}],
  ['get_runtime_status',{ok:true,snapshot:{runtime:{status:'stopped'}}},{}],
  ['get_runtime_status',{ok:true,snapshot:{runtime:{status:'error'}}},{}],
  ['run_ui_interaction_test',{ok:true,steps:[{action:'click',ok:true,detail:'Clicked'}]},{actions:[{type:'click',selector:'#save'}]}],
] as const)('accepts a structured successful %s receipt and rejects absent evidence', (tool,good,input)=>{
  expect(receipt(tool,good,input).status).toBe('completed');
  expect(receipt(tool,empty,input)).toMatchObject({status:'error',failure:'result-error'});
});
it.each([
  ['run_quality_checks',{status:'success',checks:[{kind:'lint',status:'success'},{kind:'test',status:'skipped'}]},{kinds:['test']}],
  ['get_prior_result',{status:'completed',reference:'another-call',text:'different result'},{reference:'expected-call'}],
  ['start_runtime',{ok:true,snapshot:{runtime:{status:'error'}}},{}],
  ['restart_runtime',{ok:true,snapshot:{runtime:{status:'stopped'}}},{}],
  ['get_runtime_status',{ok:true,snapshot:{runtime:{status:'invented'}}},{}],
  ['run_ui_interaction_test',{ok:true,steps:[{action:'wait',ok:true}]},{actions:[{type:'click'}]}],
  ['run_ui_interaction_test',{ok:true,steps:[{action:'click',ok:false}]},{actions:[{type:'click'}]}],
] as const)('requires the requested %s outcome even when the transport completed successfully', (tool,value,input)=>{
  expect(receipt(tool,value,input)).toMatchObject({status:'error',failure:'result-error'});
});
