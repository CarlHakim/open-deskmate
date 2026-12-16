import { useEffect, useState } from 'react';
import { validateBuildDeliverables, type BuildDeliverable, type BuildScopeInspection } from '@accomplish/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getAccomplish } from '@/lib/accomplish';
import { inferBuildDeliverables, isWorkspaceOutput, namedBuildInputs, type ApprovedBuildScope } from '@/lib/build-task-scope';

type Props = {
  prompt: string;
  openEnded: boolean;
  agentId: string;
  workspace: string;
  onCancel: () => void;
  onApprove: (scope: ApprovedBuildScope) => void;
};

export function BuildScopeDialog({ prompt, openEnded, agentId, workspace, onCancel, onApprove }: Props) {
  const [inspection, setInspection] = useState<BuildScopeInspection | null>(null);
  const [inspectionError, setInspectionError] = useState('');
  const [change, setChange] = useState(openEnded ? '' : prompt);
  const [check, setCheck] = useState('');
  const [sources, setSources] = useState(() => namedBuildInputs(prompt).join('\n'));
  const [extraEdits, setExtraEdits] = useState('');
  const [limitEdits, setLimitEdits] = useState(true);
  type FileDraft = BuildDeliverable & { additionalRules?: string };
  const [files, setFiles] = useState<FileDraft[]>(() => inferBuildDeliverables(prompt).map(({ path, operation, contains, format, ...rest }) =>
    ({ path, operation, contains, format, additionalRules: Object.keys(rest).length ? JSON.stringify(rest, null, 2) : '' })));
  const [validation, setValidation] = useState('');
  useEffect(() => {
    let active = true;
    getAccomplish().inspectBuildScope({ agentId, relativePath: workspace }).then(result => {
      if (active) setInspection(result);
    }).catch(error => {
      if (active) setInspectionError(error instanceof Error ? error.message : 'Local inspection could not finish.');
    });
    return () => { active = false; };
  }, [agentId, workspace]);

  function chooseSuggestion(suggestion: BuildScopeInspection['suggestions'][number]) {
    setChange(suggestion.change);
    setCheck(suggestion.check);
    setFiles([{ path: suggestion.file, operation: suggestion.operation,
      ...(suggestion.contains ? { contains: suggestion.contains } : {}) }]);
    setValidation('');
  }
  function updateFile(index: number, patch: Partial<FileDraft>) {
    setFiles(current => current.map((file, i) => i === index ? { ...file, ...patch } : file));
  }
  function approve() {
    let outputs: BuildDeliverable[];
    try { outputs = files.map(file => {
      const path = file.path.trim().replace(/\\/g, '/');
      const format = file.format || (/\.json$/i.test(path) ? 'json' : /\.csv$/i.test(path) ? 'csv' : undefined);
      const extra: unknown = file.additionalRules?.trim() ? JSON.parse(file.additionalRules) : {};
      if (!extra || typeof extra !== 'object' || Array.isArray(extra)
          || Object.keys(extra).some(key => !['format', 'role', 'jsonFields', 'csvHeaders', 'siblings', 'facts', 'unique', 'documentTitle', 'sections', 'requiredChecks'].includes(key))) {
        throw new Error('Use only the supported additional file checks.');
      }
      return { path, operation: file.operation, ...(file.unique && {unique:true}), ...(format ? { format } : {}), ...extra,
        ...(file.contains ? { contains: file.contains } : {}) };
    });
      outputs = validateBuildDeliverables(outputs) ?? [];
    } catch (error) {
      setValidation(error instanceof SyntaxError ? 'Enter valid JSON for additional file checks.' :
        error instanceof Error ? error.message : 'Check the file rules.'); return;
    }
    if (!change.trim() || (!outputs.length && !check.trim())) {
      setValidation('Describe the planned change and add an output file or a criterion you will review.'); return;
    }
    if (outputs.some(file => !isWorkspaceOutput(file.path))) {
      setValidation('Use a path relative to the selected workspace for each output file.'); return;
    }
    if (new Set(outputs.map(file => file.path.toLowerCase())).size !== outputs.length) {
      setValidation('List each output file once.'); return;
    }
    const sourceFiles = [...new Set(sources.split(/\r?\n/).map(line => line.trim().replace(/\\/g, '/')).filter(Boolean))];
    if (sourceFiles.length > 20 || sourceFiles.some(path => !isWorkspaceOutput(path))) {
      setValidation('Enter up to 20 workspace input paths, one per line.'); return;
    }
    const supporting = extraEdits.split(/\r?\n/).map(line => line.trim().replace(/\\/g, '/')).filter(Boolean);
    const editPaths = [...new Set([...outputs.filter(file => file.operation !== 'verify').map(file => file.path), ...supporting])];
    if (limitEdits && (editPaths.length > 64 || editPaths.some(file => !isWorkspaceOutput(file)))) {
      setValidation('Enter up to 64 exact editable paths inside this workspace.'); return;
    }
    if (limitEdits && !outputs.length && !editPaths.length) {
      setValidation('List a file to edit, or turn off the edit limit to approve the change without a file list.'); return;
    }
    onApprove({ change: change.trim(), check: check.trim(), files: outputs, sourceFiles, ...(limitEdits && { editPaths }) });
  }

  return <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
    <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Review Build scope</DialogTitle>
        <DialogDescription>Local inspection uses zero model tokens. Approve the changes before Build starts work.</DialogDescription>
      </DialogHeader>
      <p className="max-h-20 overflow-y-auto whitespace-pre-wrap text-sm text-muted-foreground">{prompt}</p>
      <div className="space-y-2 text-sm" role="status">
        {inspection ? <>
          <p className="text-xs text-muted-foreground">{inspection.inspected.length ? 'Inspected ' + inspection.inspected.join(', ') : 'No supported project files were available for the quick inspection.'}</p>
          {inspection.suggestions.map(suggestion => <Button key={suggestion.change} type="button" variant="outline" size="sm"
            className="h-auto w-full justify-start whitespace-normal text-left" onClick={() => chooseSuggestion(suggestion)}>
            {suggestion.change}
          </Button>)}
          {!inspection.suggestions.length && openEnded && <p>Enter the change you want to make and its expected output below.</p>}
        </> : inspectionError ? <p>{inspectionError} You can still enter the scope yourself.</p> : <p>Inspecting project files…</p>}
      </div>
      <label className="space-y-1 text-sm">Changes to make
        <Textarea value={change} maxLength={4000} onChange={event => setChange(event.target.value)} />
      </label>
      <label className="space-y-1 text-sm">Criterion for your final review
        <Textarea value={check} maxLength={2000} onChange={event => setCheck(event.target.value)} />
      </label>
      <p className="-mt-2 text-xs text-muted-foreground">Add a criterion to confirm personally after the file checks pass. Leave it empty to finish on file checks alone.</p>
      <details className="text-sm"><summary className="cursor-pointer">Use specific input files</summary>
        <label className="mt-2 block space-y-1 text-xs">Workspace input paths, one per line
          <Textarea value={sources} aria-describedby="build-inputs-help" maxLength={8192} placeholder="e.g. data/current/report.csv"
            onChange={event => setSources(event.target.value)} />
        </label>
        <p id="build-inputs-help" className="text-xs text-muted-foreground">To switch between same-named sources during a run, send “Use source: path/to/file”. Use “Allow reference: path/to/file” to compare both.</p>
      </details>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={limitEdits} onChange={event => setLimitEdits(event.target.checked)} />
        Limit edits to the files listed here</label>
      {limitEdits && <div><label className="block space-y-1 text-xs">Other files Build may edit, one per line
        <Textarea value={extraEdits} aria-describedby="build-edits-help" onChange={event => setExtraEdits(event.target.value)} maxLength={8192} placeholder="e.g. tests/checkout.test.ts" />
      </label><p id="build-edits-help" className="text-xs text-muted-foreground">Create and Change outputs are included. To add a file during the run, send “Allow edit: path/to/file” on its own line. The final project scan skips dependency and build caches.</p></div>}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Required output files</legend>
        {files.map((file, index) => <div key={index} className="space-y-2 rounded-md border p-2">
          <div className="flex items-center gap-2">
            <select className="h-8 rounded-md border bg-background px-1 text-sm" aria-label={'Output operation ' + (index + 1)}
              value={file.operation} onChange={event => updateFile(index, { operation: event.target.value as BuildDeliverable['operation'] })}>
              <option value="create">Create</option><option value="update">Change</option><option value="verify">Verify</option>
            </select>
            <Input className="h-8" aria-label={'Output path ' + (index + 1)} placeholder="e.g. src/App.tsx"
              maxLength={400} value={file.path} onChange={event => updateFile(index, { path: event.target.value, format: undefined })} />
            <Button type="button" size="sm" variant="ghost" aria-label={'Remove output ' + (index + 1)}
              onClick={() => setFiles(current => current.filter((_, i) => i !== index))}>Remove</Button>
          </div>
          <Input className="h-8" aria-label={'Required text ' + (index + 1)} placeholder="Text the file must contain (optional)"
            maxLength={1000} value={file.contains || ''} onChange={event => updateFile(index, { contains: event.target.value })} />
          <details className="text-xs"><summary className="cursor-pointer">Additional file checks</summary>
            <label className="mt-2 block space-y-1">JSON rules for format, role, fields, labeled facts, CSV headers, sibling count or project checks
              <Textarea aria-label={'Additional checks ' + (index + 1)} className="min-h-12 font-mono text-xs"
                placeholder={'{"role":{"field":"kind","value":"summary"},"siblings":{"extension":".json","count":2}}'}
                maxLength={4000} value={file.additionalRules || ''} onChange={event => updateFile(index, { additionalRules: event.target.value })} />
            </label>
            <p className="mt-1 text-muted-foreground">Adding requiredChecks authorizes Build to run those configured project checks in this workspace.</p>
            <p className="mt-1 text-muted-foreground">Check a labeled fact against a fixed value with <code>{'{"facts":[{"label":"Version","expected":"1.2.3"}]}'}</code> or a workspace input with <code>{'{"facts":[{"label":"Version","source":{"path":"package.json","pointer":"/version"}}]}'}</code>. Use <code>documentTitle</code> and <code>sections</code> for Markdown headings.</p>
          </details>
        </div>)}
        <Button type="button" variant="outline" size="sm" disabled={files.length >= 32}
          onClick={() => setFiles(current => [...current, { path: '', operation: 'update' }])}>Add output file</Button>
      </fieldset>
      {validation && <p role="alert" className="text-sm text-destructive">{validation}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Back to prompt</Button>
        <Button type="button" disabled={!inspection && !inspectionError} onClick={approve}>Approve and run</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
