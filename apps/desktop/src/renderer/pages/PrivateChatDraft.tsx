import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import TaskInputBar from '@/components/landing/TaskInputBar';
import { Button } from '@/components/ui/button';
import { regularChatPath } from '@/lib/private-chat-draft';
import { useTaskStore } from '@/stores/taskStore';

export default function PrivateChatDraft() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const originTaskId = typeof state?.originTaskId === 'string' ? state.originTaskId : undefined;
  const agentId = typeof state?.agentId === 'string' ? state.agentId : undefined;
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [error, setError] = useState('');
  const startTask = useTaskStore(s => s.startTask);
  const goBack = () => navigate(regularChatPath(originTaskId), { replace: true });

  return <main className="mx-auto flex h-full w-full max-w-3xl flex-col justify-center gap-3 p-6">
    <Button type="button" className="self-start" size="sm" variant="ghost" onClick={goBack} disabled={sending}>
      <ArrowLeft className="size-4" />Return to regular chat
    </Button>
    <h1 className="text-xl font-semibold">New Incognito chat</h1>
    <p className="text-sm text-muted-foreground">Only messages and files you provide here are included.</p>
    <TaskInputBar privacyMode="incognito" agentId={agentId} autoFocus large isLoading={sending}
      onPrivacyModeChange={mode => { if (mode === 'normal') goBack(); }}
      onSubmit={async (prompt, workingDirectory, attachedFiles, _mode, usageProjectId) => {
        if (sendingRef.current || !prompt.trim()) return false;
        sendingRef.current = true;
        setSending(true);
        setError('');
        try {
          const task = await startTask({ prompt: prompt.trim(), privacyMode: 'incognito', agentId, workingDirectory, attachedFiles, usageProjectId });
          if (!task) throw new Error(useTaskStore.getState().error || 'Could not start the private chat.');
          navigate(`/execution/${encodeURIComponent(task.id)}`, { replace: true, state: { originTaskId } });
          return true;
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Could not start the private chat.');
          return false;
        } finally {
          setSending(false);
          sendingRef.current = false;
        }
      }} />
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </main>;
}
