// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { HarnessLabCommand, HarnessLabView } from '@accomplish/shared';
import { HarnessLabPanel } from '@/components/build/HarnessLabPanel';
import { TooltipProvider } from '@/components/ui/tooltip';

const api=vi.hoisted(()=>({harnessLab:vi.fn()}));
vi.mock('@/lib/accomplish',()=>({getAccomplish:()=>api}));
it('opens the project lab, reviews a controlled delegation trial, and only starts upon explicit approval',async()=>{
  const view={enabled:true,model:'fixture',defaultTokenLimit:32000,minimumTokenLimit:4480,trials:[],suggestedPrompt:'Use evidence.',generation:0} as HarnessLabView;
  const scope={agentId:'desk',relativePath:'workspace'};
  api.harnessLab.mockImplementation(async (_scope:unknown,cmd:HarnessLabCommand)=>cmd.action==='prepare' ? {...view,trials:[{
    id:'frozen',kind:'delegation',state:'prepared',value:'scoped-children',baselineValue:'solo',model:'fixture',tokenLimit:32000,plannedPairs:6,
  }]} : view);
  render(<TooltipProvider><HarnessLabPanel {...scope} /></TooltipProvider>);
  fireEvent.click(screen.getByText('Harness lab'));
  fireEvent.change(await screen.findByRole('combobox',{name:/candidate/i}),{target:{value:'delegation'}});
  expect(screen.getByText(/independent child workers/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Review experiment'}));
  const approve=await screen.findByRole('button',{name:'Approve and run'});
  expect(api.harnessLab).toHaveBeenCalledWith(scope,expect.objectContaining({action:'prepare',kind:'delegation',value:'scoped-children',tokenLimit:32000}));
  expect(api.harnessLab).not.toHaveBeenCalledWith(scope,expect.objectContaining({action:'run'}));
  fireEvent.click(approve);
  await waitFor(()=>expect(api.harnessLab).toHaveBeenCalledWith(scope,{action:'run',trialId:'frozen'}));
});
