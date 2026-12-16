import type { TaskMessage } from '@accomplish/shared';
import { AlertCircle, CheckCircle2, Plug } from 'lucide-react';

export function AppConnectorActivityRow({ label, message }: { label: string; message: TaskMessage }) {
  const status = message.toolExecution?.status;
  const Icon = status === 'error' ? AlertCircle : status === 'completed' ? CheckCircle2 : Plug;
  const summary = (
    <span className="inline-flex max-w-full items-center gap-1.5 break-words align-middle text-xs font-medium">
      <Icon className={status === 'error' ? 'size-3.5 text-destructive' : 'size-3.5 text-primary'} />
      {label}
      {status === 'error' ? ' · Failed' : status === 'completed' ? ' · Completed' : ''}
    </span>
  );
  if (!message.content || /^Using tool:/i.test(message.content)) return summary;
  return (
    <details className="min-w-0 max-w-full rounded-lg border border-border/70 bg-muted/20 px-2 py-1 text-xs">
      <summary className="cursor-pointer">{summary}</summary>
      <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all p-1 text-xs">
        {message.content}
      </pre>
    </details>
  );
}
