import { useId, useRef, useState } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import type { PermissionRequest, PermissionResponse } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { getAccomplish } from '@/lib/accomplish';
import { cn } from '@/lib/utils';
import { useAgentQuestionStore } from '@/stores/agentQuestionStore';

export function AgentQuestionCard({ request, className }: { request: PermissionRequest; className?: string }) {
  const labelId = useId();
  const [selected, setSelected] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);
  const [custom, setCustom] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const customText = custom.trim();
  const canSubmit = writing ? customText.length > 0 : selected.length > 0;

  const respond = async (decision: 'allow' | 'deny') => {
    if (inFlight.current || (decision === 'allow' && !canSubmit)) return;
    inFlight.current = true;
    setSending(true);
    setError('');
    const response: PermissionResponse = {
      requestId: request.id, taskId: request.taskId, decision,
      ...(decision === 'allow' && (writing ? { message: customText } : { selectedOptions: selected })),
    };
    try {
      await getAccomplish().respondToPermission(response);
      useAgentQuestionStore.getState().close(request.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not submit the answer. Try again.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return (
    <section aria-label="Agent question" className={cn('shrink-0 rounded-lg border border-primary/40 bg-card p-3', className)}>
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); void respond('allow'); }}>
        <h3 id={labelId} className="flex items-start gap-2 text-sm font-semibold">
          <MessageCircleQuestion aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="break-words">{request.question || 'How should I continue?'}</span>
        </h3>
        <fieldset aria-labelledby={labelId} disabled={sending} className="max-h-[min(34vh,16rem)] space-y-1.5 overflow-auto">
          {request.options?.map(option => {
            const checked = !writing && selected.includes(option.label);
            return (
              <label key={option.label} className={cn('flex cursor-pointer items-start gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent/50',
                checked && 'border-primary/60 bg-primary/10')}>
                <input type={request.multiSelect ? 'checkbox' : 'radio'} className="mt-0.5 shrink-0" name={labelId}
                  checked={checked} onChange={() => {
                    setWriting(false);
                    setError('');
                    setSelected(current => !request.multiSelect ? [option.label]
                      : checked ? current.filter(label => label !== option.label)
                      : writing ? [option.label] : [...current, option.label]);
                  }} />
                <span className="min-w-0 break-words"><span className="font-medium">{option.label}</span>
                  {option.description && <span className="block text-muted-foreground">{option.description}</span>}
                </span>
              </label>
            );
          })}
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-expanded={writing}
            onClick={() => { setWriting(value => !value); setError(''); }}>Other answer</Button>
          {writing && <label className="block text-xs">Your answer
            <textarea value={custom} onChange={event => setCustom(event.target.value)} rows={2} maxLength={2000}
              className="mt-1 block w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-sm" />
          </label>}
        </fieldset>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={sending} onClick={() => void respond('deny')}>Skip question</Button>
          <Button type="submit" size="sm" className="h-7 text-xs" disabled={sending || !canSubmit}>{sending ? 'Submitting…' : 'Submit answer'}</Button>
        </div>
      </form>
    </section>
  );
}
