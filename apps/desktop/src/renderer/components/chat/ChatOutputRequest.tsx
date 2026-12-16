import { useEffect, useState } from 'react';
import { validateChatDelivery, type ChatDelivery } from '@accomplish/shared';

export function useChatOutputRequest(scope: string) {
  const [draft,setDraft] = useState<{scope:string; value:ChatDelivery}>();
  useEffect(() => { setDraft(current => current?.scope === scope ? current : undefined); }, [scope]);
  return [draft?.scope === scope ? draft.value : undefined, (value?:ChatDelivery) => setDraft(value ? {scope,value} : undefined)] as const;
}

export default function ChatOutputRequest({ value, folder, onChange }: { value?: ChatDelivery; folder?: string | null; onChange: (value?: ChatDelivery) => void }) {
  const [files, setFiles] = useState(value?.files ? JSON.stringify(value.files, null, 2) : '');
  const [schema, setSchema] = useState(value?.answerSchema ? JSON.stringify(value.answerSchema,null,2) : '');
  const [filename,setFilename] = useState('');
  const [operation,setOperation] = useState('create');
  const [error,setError] = useState('');
  const [editing,setEditing] = useState(false);
  function fileRules(): unknown[] {
    const rules: unknown = files.trim() ? JSON.parse(files) : [];
    if (!Array.isArray(rules)) throw new Error('Use a list of output files.');
    return filename.trim() ? [...rules,{path:filename.trim(),operation}] : rules;
  }
  function apply() {
    try {
      const rules = fileRules();
      const contract = validateChatDelivery({ id:crypto.randomUUID(), ...(rules.length && {files:rules}),
        ...(schema.trim() && {answerSchema:JSON.parse(schema)}) });
      if (contract?.files?.length && !folder) throw new Error('Choose a working folder in this composer before requesting files.');
      onChange(contract); setFiles(rules.length ? JSON.stringify(rules,null,2) : ''); setFilename(''); setEditing(false); setError('');
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Check the output rules.'); }
  }
  return <div className="w-full text-xs">
    <button type="button" className="rounded border px-3 py-1.5 hover:bg-accent" aria-expanded={editing}
      onClick={() => setEditing(!editing)}>{value ? 'Edit verified outputs' : 'Verify an output'}</button>
    {editing && <div className="mt-2 space-y-2 rounded border p-2">
      <label className="block">Output file in the selected folder
        <input className="mt-1 block w-full rounded border bg-background p-2" value={filename} onChange={event => setFilename(event.target.value)} placeholder="docs/release.md" />
      </label>
      <select aria-label="File operation" className="rounded border bg-background p-1" value={operation} onChange={event => setOperation(event.target.value)}>
        <option value="create">Create</option><option value="update">Update</option><option value="verify">Verify existing file</option>
      </select>
      <button type="button" className="ml-2 underline" disabled={!filename.trim()} onClick={() => {
        try { const rules = validateChatDelivery({id:crypto.randomUUID(),files:fileRules()})!.files; setFiles(JSON.stringify(rules,null,2)); setFilename(''); setError(''); }
        catch (issue) {setError(issue instanceof Error ? issue.message : 'Check the file path.');}
      }}>Add another file</button>
      <details><summary className="cursor-pointer">File rules{files ? ' · configured' : ''}</summary>
      <label className="block">Files and additional checks
        <textarea className="mt-1 block w-full rounded border bg-background p-2 font-mono" maxLength={16000}
          value={files} onChange={event => setFiles(event.target.value)} placeholder={'[{"path":"docs/release.md","operation":"create"}]'} />
      </label>
      <p className="text-muted-foreground">Files support required text, JSON fields, CSV columns and Markdown headings. To verify a labeled fact against another file, add <code>{'"facts":[{"label":"Version","source":{"path":"package.json","pointer":"/version"}}]'}</code>.</p></details>
      <label className="block">JSON schema for the final answer <span className="text-muted-foreground">(optional)</span>
        <textarea className="mt-1 block w-full rounded border bg-background p-2 font-mono" maxLength={16000}
          value={schema} onChange={event => setSchema(event.target.value)} placeholder={'{"type":"object","properties":{"version":{"type":"string"}},"required":["version"]}'} />
      </label>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <button type="button" className="rounded border px-2 py-1" onClick={apply}>Apply to this message</button>
      {value && <button type="button" className="ml-2 underline" onClick={() => {onChange(undefined);setFiles('');setSchema('');setEditing(false);}}>Clear</button>}
    </div>}
  </div>;
}
