import type { UsageProjectWorkItem, WorkboardBuildTestResult, WorkItemAcceptanceCriterion, WorkItemEvidence } from '@accomplish/shared';
import { Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { getAccomplish } from '@/lib/accomplish';

type Props = {
  criteria: WorkItemAcceptanceCriterion[];
  projectId: string;
  reviewItems: UsageProjectWorkItem[];
  onChange?: (criteria: WorkItemAcceptanceCriterion[]) => void;
};

const fieldClass = 'h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm';

export function WorkItemAcceptanceCriteria({ criteria, projectId, reviewItems, onChange }: Props) {
  const [openError, setOpenError] = useState('');
  const [results, setResults] = useState<WorkboardBuildTestResult[]>([]);
  const [resultsStatus, setResultsStatus] = useState('');
  const needsResults = !!onChange && criteria.some(row => row.evidence?.kind === 'build-test');
  useEffect(() => {
    if (!needsResults) return;
    let active = true;
    setResults([]);
    setResultsStatus('Loading test results…');
    void getAccomplish().listWorkboardBuildTestResults(projectId).then(list => {
      if (active) {
        setResults(list);
        setResultsStatus(list.length ? '' : 'No passing Build tests recorded for this project.');
      }
    }).catch(err => { if (active) setResultsStatus(String(err)); });
    return () => { active = false; };
  }, [needsResults, projectId]);
  const linked = criteria.filter(({ evidence }) => {
    if (evidence?.kind === 'workboard') return evidence.itemId;
    if (evidence?.kind === 'build-test') return evidence.runId;
    return evidence?.url;
  }).length;
  const update = (id: string, patch: Partial<WorkItemAcceptanceCriterion>) =>
    onChange?.(criteria.map(row => row.id === id ? { ...row, ...patch } : row));

  async function openEvidence(evidence: Exclude<WorkItemEvidence, WorkboardBuildTestResult>) {
    setOpenError('');
    try {
      if (evidence.kind === 'workboard') {
        await getAccomplish().openTaskWindow({ kind: 'workboard-item', projectId, itemId: evidence.itemId });
      } else {
        await getAccomplish().openExternal(evidence.url);
      }
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error));
    }
  }

  function evidenceLink(evidence: WorkItemEvidence | undefined) {
    if (!evidence) return null;
    if (evidence.kind === 'build-test') {
      return evidence.runId && <details className="text-xs"><summary className="cursor-pointer">Passed · {evidence.title} · {new Date(evidence.completedAt).toLocaleString()}</summary>
        {evidence.command && <code className="mt-2 block">{evidence.command}</code>}
        <p className="mt-1 whitespace-pre-wrap">{evidence.summary}</p>
        <p className="mt-1 break-all text-muted-foreground">Run {evidence.runId}</p>
      </details>;
    }
    if (evidence.kind === 'workboard') {
      const target = reviewItems.find(item => item.id === evidence.itemId);
      return target && <button type="button" className="w-fit text-xs text-primary underline" onClick={() => void openEvidence(evidence)}>Open review · {target.title}</button>;
    }
    if (!/^https?:\/\//i.test(evidence.url)) return null;
    return <button type="button" className="w-fit text-xs text-primary underline" title={evidence.url} onClick={() => void openEvidence(evidence)}>Open {evidence.kind === 'test' ? 'test result' : 'review'}</button>;
  }

  return (
    <section aria-label="Acceptance criteria" className="rounded-md border border-border/70 bg-background p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Acceptance criteria {criteria.length > 0 && <span className="ml-1 font-normal text-muted-foreground"> {linked}/{criteria.length} linked</span>}</h3>
        {onChange && <Button type="button" variant="outline" size="sm" className="h-7" disabled={criteria.length >= 100} onClick={() => onChange([...criteria, { id: crypto.randomUUID(), text: '' }])}><Plus className="mr-1 h-3.5 w-3.5" />Add criterion</Button>}
      </div>
      {criteria.map((row, index) => {
        const evidence = row.evidence;
        const kind = evidence?.kind ?? '';
        return (
          <div key={row.id} className="mt-3 grid gap-2 border-t border-border/60 pt-3">
            {onChange ? <>
              <div className="flex gap-2">
                <input className={`${fieldClass} flex-1`} aria-label={`Criterion ${index + 1}`} placeholder="What must be true to finish?" maxLength={500} value={row.text} onChange={event => update(row.id, { text: event.target.value })} />
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove criterion ${index + 1}`} onClick={() => onChange(criteria.filter(criterion => criterion.id !== row.id))}><X className="h-4 w-4" /></Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <select className={fieldClass} aria-label={`Evidence type for criterion ${index + 1}`} value={kind} onChange={event => {
                  const value = event.target.value;
                  if (value === 'build-test') update(row.id, { evidence: { kind: value, sessionId: '', runId: '', title: '', completedAt: '', summary: '' } });
                  else if (value === 'workboard') update(row.id, { evidence: { kind: value, itemId: '' } });
                  else if (value === 'test' || value === 'review') update(row.id, { evidence: { kind: value, url: '' } });
                  else update(row.id, { evidence: undefined });
                }}>
                  <option value="">Evidence pending</option><option value="build-test">Recorded Build test</option><option value="test">Test result link</option><option value="review">Review link</option><option value="workboard">Workboard review item</option>
                </select>
                {evidence?.kind === 'build-test' && <select className={`${fieldClass} flex-1`} aria-label={`Build test for criterion ${index + 1}`} value={evidence.runId} onChange={event => {
                  const selected = results.find(result => result.runId === event.target.value);
                  if (selected) update(row.id, { evidence: selected });
                }}>
                  <option value="" disabled>{resultsStatus || 'Choose a passing test result'}</option>
                  {evidence.runId && !results.some(result => result.runId === evidence.runId) && <option value={evidence.runId}>{evidence.title} · {new Date(evidence.completedAt).toLocaleString()}</option>}
                  {results.map(result => <option key={result.runId} value={result.runId}>{result.title} · {new Date(result.completedAt).toLocaleString()}</option>)}
                </select>}
                {evidence?.kind === 'workboard' && <select className={`${fieldClass} flex-1`} aria-label={`Review item for criterion ${index + 1}`} value={evidence.itemId} onChange={event => update(row.id, { evidence: { kind: 'workboard', itemId: event.target.value } })}>
                  <option value="">Choose a review item</option>
                  {reviewItems.map(item => <option key={item.id} value={item.id}>{item.title}{item.archived ? ' (archived)' : ''}</option>)}
                </select>}
                {(evidence?.kind === 'test' || evidence?.kind === 'review') && <input type="url" aria-label={`Evidence URL for criterion ${index + 1}`} maxLength={2048} className={`${fieldClass} flex-1`} placeholder="https://…" value={evidence.url} onChange={event => update(row.id, { evidence: { ...evidence, url: event.target.value } })} />}
              </div>
            </> : <p className="text-sm">{row.text}</p>}
            {evidenceLink(evidence)}
            {!onChange && !evidence && <span className="text-xs text-muted-foreground">Evidence pending</span>}
          </div>
        );
      })}
      {openError && <p role="alert" className="text-xs text-destructive">{openError}</p>}
    </section>
  );
}
