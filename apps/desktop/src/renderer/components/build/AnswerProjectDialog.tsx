import { useRef, useState } from 'react';
import { getAccomplish } from '@/lib/accomplish';
import type { AnswerProject } from '../chat/rich/context';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';

export function validProjectFolder(name: string) {
  return !!name && name.length <= 100 && name === name.trim() && !/[<>:"/\\|?*\x00-\x1f]/.test(name)
    && !name.startsWith('.') && !name.endsWith('.')
    && !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\s*\.|$)/i.test(name);
}

export function AnswerProjectDialog({ project, agentId, root, busy, running, onCancel, onCreated }: {
  project: AnswerProject; agentId?: string | null; root: string | null; busy: boolean; running: boolean;
  onCancel: () => void; onCreated: (folder: string, attachment: string) => void;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const staged = useRef<string | null>(null);
  const created = useRef(false);
  const lock = useRef(false);
  const wrongAgent = !!project.agentId && project.agentId !== agentId;
  const valid = validProjectFolder(name);
  const disabled = !valid || !root || !agentId || wrongAgent || busy || saving;
  const submit = async () => {
    if (disabled || lock.current || !agentId) return;
    lock.current = true;
    setSaving(true);
    setError('');
    try {
      const api = getAccomplish();
      const { workspaceRoot } = await api.getBuildWorkspaceRoot({ agentId });
      if (workspaceRoot !== root) throw new Error('The agent folder has changed. Reopen Build this project.');
      staged.current ??= await api.stageBuildAnswer(project.source, project.language);
      if (!created.current) {
        await api.createBuildWorkspaceFolder({ agentId, workspaceRelativePath: '.', relativePath: name });
        created.current = true;
      }
      if (running) await api.stopBuildRuntime({ agentId });
      onCreated(name, staged.current);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(created.current ? 'Folder created. Stop the previous preview and retry to open it.' :
        /already exists|EEXIST/i.test(message) ? 'That name is already in use. Choose another folder name.' : message);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };

  return <Dialog open onOpenChange={open => { if (!open && !saving) onCancel(); }}>
    <DialogContent className="w-[92vw] max-w-md">
      <DialogHeader>
        <DialogTitle>Build this project</DialogTitle>
        <DialogDescription>Create a new folder in this agent’s Build workspace. You can review the prompt before running it.</DialogDescription>
      </DialogHeader>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="block space-y-1 text-sm">
          Project folder name
          <Input autoFocus value={name} maxLength={100} disabled={saving || created.current}
            placeholder="My project" onChange={event => { setName(event.target.value); setError(''); }} />
        </label>
        <p className="break-all text-xs text-muted-foreground">{root ? root.replace(/[\\/]$/, '') + (root.includes('\\') ? '\\' : '/') + (name || '…') : 'Loading agent folder…'}</p>
        {name && !valid && <p role="alert">Enter a single valid Windows folder name without a path.</p>}
        {wrongAgent ? <p role="alert">Switch to the agent that created this answer and try again.</p> :
          busy ? <p role="status">Waiting for the current Build task and workspace to be ready.</p> :
          running && <p className="text-sm">The current preview will stop when you switch projects.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
          <Button type="submit" disabled={disabled}>{saving ? 'Opening…' : created.current ? 'Open project' : running ? 'Stop preview and create folder' : 'Create folder'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
