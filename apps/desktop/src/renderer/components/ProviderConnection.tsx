import type { ReactNode } from 'react';
import { AudioLines, ChevronDown, Plug, Waypoints } from 'lucide-react';
import { BsOpenai } from 'react-icons/bs';
import { SiClaude, SiGoogle, SiGooglegemini, SiX } from 'react-icons/si';

export function ProviderMark({ id }: { id: string }) {
  const size = 'h-5 w-5 shrink-0';
  switch (id) {
    case 'openai':
    case 'chatgpt-plan': return <BsOpenai className={size} />;
    case 'google-ai-plan': return <SiGooglegemini className={size + ' text-indigo-400'} />;
    case 'google': return <SiGoogle className={size + ' text-blue-400'} />;
    case 'anthropic': return <SiClaude className={size + ' text-orange-400'} />;
    case 'xai': return <SiX className={size} />;
    case 'minimax': return <AudioLines className={size + ' text-rose-400'} />;
    case 'openrouter': return <Waypoints className={size} />;
    default: return <Plug className={size + ' text-muted-foreground'} />;
  }
}

const columns = 'grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)_6rem] items-center gap-x-3 px-4';

export function ProviderHeader() {
  return (
    <div aria-hidden="true" className={columns + ' bg-muted/50 py-2 text-xs font-medium text-muted-foreground'}>
      <span>Provider</span><span>Connection</span><span>Status</span>
    </div>
  );
}

export function ProviderConnection({ id, name, kind, connected, expanded, onToggle, disabled, children }: {
  id: string;
  name: string;
  kind: 'Subscription' | 'API key' | 'Custom';
  connected: boolean;
  expanded: boolean;
  onToggle: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const action = connected ? 'Manage' : 'Connect';
  return (
    <div className="border-t border-border">
      <button type="button" aria-expanded={expanded} disabled={disabled}
        aria-label={name} aria-describedby={'connection-' + id}
        onClick={onToggle}
        className={columns + ' w-full py-2.5 text-left text-sm hover:bg-muted/50 focus-visible:outline-offset-[-2px] disabled:opacity-60 aria-expanded:bg-sky-500/10'}>
        <span className="flex min-w-0 items-center gap-3 font-medium">
          <ProviderMark id={id} /><span className="break-words">{name}</span>
        </span>
        <span className="text-muted-foreground">{kind}</span>
        <span className={'flex items-center gap-2 text-xs ' + (connected ? 'text-emerald-600 dark:text-emerald-300' : 'text-muted-foreground')}>
          <span className="h-2 w-2 shrink-0 rounded-full bg-current" />
          {connected ? (kind === 'Custom' ? 'Configured' : 'Connected') : 'Not connected'}
        </span>
        <span className={'flex items-center justify-center gap-1.5 justify-self-end rounded-md px-2.5 py-1 text-xs font-medium ' +
          (connected ? 'text-sky-600 dark:text-sky-300' : 'border border-input bg-background')}>
          {action}<ChevronDown className={'h-3.5 w-3.5 ' + (expanded ? 'rotate-180' : '')} />
        </span>
        <span id={'connection-' + id} className="sr-only">{kind}, {action}</span>
      </button>
      {expanded && <div className="space-y-3 bg-muted/20 p-4 text-sm">{children}</div>}
    </div>
  );
}
