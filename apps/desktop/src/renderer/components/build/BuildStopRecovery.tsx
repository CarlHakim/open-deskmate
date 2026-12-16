import { Button } from '../ui/button';
import { useBuildNavigation } from '../layout/BuildNavigation';

const explanations = {
  tracking: 'Token tracking could not verify the request. Retry tracking before sending it.',
  provider: 'The provider rejected the request. Check the model and credentials.',
  quota: 'Your model provider’s allowance is exhausted. Switch models or retry after it resets.',
  rate: 'The provider is temporarily unavailable or rate limited. Retry after the waiting period.',
  context: 'The model’s context window is full. Try a larger model or resume with shorter history.',
};

export function BuildStopRecovery({ kind, detail, retry }: {
  kind: keyof typeof explanations; detail: string; retry: () => void;
}) {
  const open = useBuildNavigation(state => state.openAgentMenu);
  return <section className="mb-2 space-y-1 rounded-lg border border-border p-2 text-xs">
    <p role="status">{explanations[kind]}</p>
    <details><summary className="cursor-pointer">Details</summary><p className="max-h-20 overflow-auto break-words">{detail}</p></details>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={retry}>{kind === 'tracking' ? 'Retry tracking' : 'Retry task'}</Button>
      {kind !== 'tracking' && open && <Button variant="outline" size="sm" onClick={open}>Switch model</Button>}
    </div>
  </section>;
}
