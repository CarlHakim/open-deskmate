import { useEffect, useRef } from 'react';
import type { HarnessLabTrial } from '@accomplish/shared';
import { getAccomplish } from '../../lib/accomplish';

export function LiveTrialAnswer({agentId,relativePath,trial}: {agentId:string;relativePath:string;trial:HarnessLabTrial}) {
  const element = useRef<HTMLParagraphElement>(null);
  const answer = trial.liveAnswer;
  useEffect(() => {
    const node=element.current;
    if (!node || !answer || !('IntersectionObserver' in window)) return;
    let first=0, second=0, visible=false, sent=false;
    function measure() {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      if (!visible || sent || document.visibilityState !== 'visible') return;
      // Confirm after paint, including when a previously hidden app window is brought forward.
      first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{
        if (!visible || sent || document.visibilityState !== 'visible') return;
        sent=true;
        void getAccomplish().harnessLab({agentId,relativePath},{action:'answerShown',trialId:trial.id,publication:answer!.publication}).catch(()=>undefined);
      });});
    }
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;measure();});
    observer.observe(node);
    document.addEventListener('visibilitychange',measure);
    return ()=>{ observer.disconnect(); document.removeEventListener('visibilitychange',measure);cancelAnimationFrame(first);cancelAnimationFrame(second); };
  },[agentId,relativePath,trial.id,answer?.publication]);
  return answer ? <p ref={element} aria-live="polite" className="break-words rounded border border-border p-2">
    {trial.kind === 'delegation' ? (answer.arm === 'baseline' ? 'Solo' : 'Delegated') : answer.arm} · {answer.family} · {answer.text}</p> : null;
}
