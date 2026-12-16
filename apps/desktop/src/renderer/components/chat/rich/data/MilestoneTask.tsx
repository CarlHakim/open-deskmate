import { useRef, useState } from 'react';
import { useUsageProjectStore } from '@/stores/usageProjectStore';
import { getAccomplish } from '@/lib/accomplish';
import { useRichAnswer } from '../context';
import { control } from './controls';
import type { Milestone } from './model';

export function MilestoneTask({ item }: { item: Milestone }) {
  const { mode, taskId, session, incognito } = useRichAnswer();
  const projects = useUsageProjectStore((store) => store.projects);
  const preferred = useUsageProjectStore((store) =>
    mode === 'chat' ? store.selectedChatProjectId : store.selectedBuildProjectId
  );
  const [target, setTarget] = useState('');
  const [name, setName] = useState(item.label);
  const [description, setDescription] = useState(item.detail || '');
  const [start, setStart] = useState(item.start);
  const [due, setDue] = useState(item.end || item.start);
  const [status, setStatus] = useState<'idle' | 'review' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');
  const pending = useRef(false);
  if (incognito) return null;
  if (status === 'saved') return <span role="status">Work item created.</span>;
  if (status === 'idle')
    return (
      <button
        type="button"
        className={control}
        onClick={() => {
          setTarget(preferred || '');
          setError('');
          setStatus('review');
          if (!projects.length) void useUsageProjectStore.getState().loadProjects();
        }}
      >
        Create work item
      </button>
    );
  const sourceId = mode === 'chat' ? taskId : session;
  const valid = projects.some((p) => p.id === target) && !!name.trim() && (!start || !due || due >= start);
  async function save() {
    if (pending.current || !valid || incognito) return;
    pending.current = true;
    setStatus('saving');
    setError('');
    try {
      await getAccomplish().createUsageProjectWorkItem({
        usageProjectId: target,
        title: name.trim(),
        description: description.trim(),
        startDate: start ? new Date(start).toISOString() : null,
        dueDate: due ? new Date(due).toISOString() : null,
        sourceType: !sourceId ? 'manual' : mode === 'chat' ? 'chat_task' : 'build_session',
        sourceId: sourceId || null,
      });
      setStatus('saved');
    } catch (reason) {
      pending.current = false;
      setStatus('review');
      setError(reason instanceof Error ? reason.message : 'Could not create the work item.');
    }
  }

  return (
    <fieldset
      disabled={status === 'saving'}
      className="my-2 grid min-w-0 gap-2 rounded-md border border-border p-2 text-xs"
    >
      <legend>Review new Workboard item</legend>
      <select
        aria-label="Workboard project"
        className={control + ' w-full min-w-0'}
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">Select a project</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {!projects.length && <span>No active projects available. Create a project in Settings first.</span>}
      <input
        className={control + ' min-w-0'}
        aria-label="Work item title"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <textarea
        className={control + ' min-w-0'}
        aria-label="Work item description"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <label>
          Start{' '}
          <input className={control} type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Due{' '}
          <input
            className={control}
            type="date"
            min={start}
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </label>
      </div>
      {start && due && start > due && <p role="alert">Due date must be on or after the start date.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-1">
        <button className={control} type="button" disabled={!valid} onClick={() => void save()}>
          Confirm and create
        </button>
        <button className={control} type="button" onClick={() => setStatus('idle')}>
          Cancel
        </button>
      </div>
    </fieldset>
  );
}
