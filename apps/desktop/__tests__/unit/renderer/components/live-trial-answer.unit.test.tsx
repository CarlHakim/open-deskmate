// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { HarnessLabTrial } from '@accomplish/shared';
import { LiveTrialAnswer } from '@/components/build/LiveTrialAnswer';

const api=vi.hoisted(()=>({harnessLab:vi.fn(async()=>({}))}));
vi.mock('@/lib/accomplish',()=>({getAccomplish:()=>api}));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it('confirms the published answer once after it is visible in the open window',()=>{
  let visible:(entries:Array<{isIntersecting:boolean}>)=>void=()=>{};
  vi.stubGlobal('IntersectionObserver',class { constructor(cb:typeof visible){visible=cb;} observe(){} disconnect(){} });
  let frames:Array<()=>void>=[];
  vi.stubGlobal('requestAnimationFrame',(fn:()=>void)=>{frames.push(fn);return frames.length;});
  vi.stubGlobal('cancelAnimationFrame',()=>{});
  const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
  const trial={id:'trial',kind:'delegation',liveAnswer:{arm:'candidate',family:'simple',text:'Actual public answer',publication:'receipt'}} as HarnessLabTrial;
  render(<LiveTrialAnswer agentId="desk" relativePath="app" trial={trial}/>);
  expect(screen.getByText(/Actual public answer/)).toBeInTheDocument();
  visible([{isIntersecting:true}]);
  expect(frames).toHaveLength(0);
  visibility.mockReturnValue('visible');
  fireEvent(document,new Event('visibilitychange'));
  frames.shift()!();
  expect(api.harnessLab).not.toHaveBeenCalled();
  frames.shift()!();
  expect(api.harnessLab).toHaveBeenCalledExactlyOnceWith({agentId:'desk',relativePath:'app'},{action:'answerShown',trialId:'trial',publication:'receipt'});
  visible([{isIntersecting:true}]);
  expect(frames).toHaveLength(0);
});
