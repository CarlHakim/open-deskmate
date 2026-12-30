import type { Task } from '@accomplish/shared';
import {
  Loader2,
  MessageSquare,
  MessagesSquare,
  Send,
  CircleAlert,
  XCircle,
  Clock,
  Square,
  PauseCircle,
} from 'lucide-react';

export const activityDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function shortAge(timestamp: number, now: number) {
  const minutes = Math.floor((now - timestamp) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  const days = Math.floor(minutes / 1440);
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

export function conversationIcon(status: Task['status'], channel?: string) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-4 w-4 animate-spin-ccw text-primary motion-reduce:animate-none" />;
    case 'waiting_permission':
      return <CircleAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'failed':
      return <XCircle className="h-4 w-4 text-destructive" />;
    case 'cancelled':
      return <Square className="h-3.5 w-3.5" />;
    case 'interrupted':
      return <PauseCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'pending':
    case 'queued':
      return <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    default:
      if (channel === 'Telegram') return <Send className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
      if (channel) return <MessagesSquare className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
      return <MessageSquare className="h-4 w-4" />;
  }
}
