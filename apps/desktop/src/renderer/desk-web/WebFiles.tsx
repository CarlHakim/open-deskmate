import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronsLeft,
  Download,
  Ellipsis,
  FilePlus2,
  FolderPlus,
  History,
  ListTree,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { Panel } from './Tools';
import { recordEditorDraft } from './editor-guard';
import { SourceEditor, Tabs, base, dirty, normalise, parent, type Document, type Tab } from './WebEditor';
import { NameForm, WebTree, type Entry, type TreeProps } from './WebTree';
import './web-files.css';

type Clip = { path: string; mode: 'copy' | 'cut'; version: string; count: number; folder?: boolean };
type Form = { kind: 'folder' | 'file' | 'rename'; target: string };
type Cached = { tabs: Tab[]; active: string; history: string[]; directory: string; expanded: Set<string> };
// A project plus the current device grant object defines an editor session. No source text
// is ever written to local storage, the browser cache or another project's clipboard.
const sessions = new WeakMap<string[], Map<string, Cached>>();
const join = (dir: string, name: string) => (dir ? dir + '/' + name : name);
const within = (path: string, dir: string) => path === dir || path.startsWith(dir + '/');
const toTab = (path: string, file: Document): Tab => ({ path, file, draft: normalise(file.text) });
const humanError = (err: unknown) =>
  err instanceof Error ? err.message : 'Could not access the file. Check your connection.';
function outlineFor(tab?: Tab) {
  const entries: { offset: number; text: string }[] = [];
  if (tab && tab.draft.length < 320000) {
    const re =
      /^[ \t]*(?:(?:export|default|async|public|private|static|abstract)[ \t]+)*(?:function|class|type|interface|enum|const|def|func|fn|#{1,6})[ \t]+[^\n{(=:;]{1,84}/gm;
    let match;
    while (entries.length < 150 && (match = re.exec(tab.draft)))
      entries.push({ offset: match.index, text: match[0].trim() });
  }
  return entries;
}
const fileData = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(Error('Could not read this file.'));
    reader.readAsDataURL(file);
  });

export function Files({
  request,
  run,
  can,
  notify,
  project,
  grants,
  studio,
  ask,
  onExplorer,
  onMaximize,
  onOpenFile,
  hideExplorer,
  activeFile,
  onEdited,
  changedFiles,
}: Panel) {
  const [initial] = useState(() => sessions.get(grants)?.get(project));
  const [tabs, updateTabs] = useState<Tab[]>(initial?.tabs ?? []);
  const [active, activate] = useState(initial?.active || '');
  const [history, remember] = useState<string[]>(initial?.history ?? []);
  const [tree, setTree] = useState(new Map<string, Entry[]>());
  const [expanded, expand] = useState<Set<string>>(initial?.expanded ?? new Set<string>());
  const [directory, focus] = useState(initial?.directory || '');
  const [query, search] = useState('');
  const [results, found] = useState<Entry[]>();
  const [form, setForm] = useState<Form>();
  const [clip, setClip] = useState<Clip>();
  const [pasteName, setPasteName] = useState('');
  const [more, setMore] = useState(false);
  const [browse, setBrowse] = useState(!initial?.tabs.length);
  const [issue, setIssue] = useState('');
  const [outline, setOutline] = useState(false);
  const [recent, setRecent] = useState(false);
  const [dropTarget, setDropTarget] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const drag = useRef<Entry | undefined>(undefined);
  const jump = useRef<((start: number, end: number) => void) | undefined>(undefined);
  const lastOpen = useRef(0);
  const treeRevision = useRef(0);
  const tab = tabs.find((t) => t.path === active);
  const unsaved = new Set(tabs.filter(dirty).map((t) => t.path));
  const edit = can('edit');
  const upload = can('edit', 'upload');
  const outlineItems = useMemo(() => (outline ? outlineFor(tab) : []), [outline, tab]);
  const modified = useMemo(
    () => new Map((changedFiles || []).map((f) => [f.path.replaceAll('\\', '/'), f.status || 'Modified'])),
    [changedFiles]
  );

  useEffect(() => {
    const projects = sessions.get(grants) ?? new Map<string, Cached>();
    projects.set(project, { tabs, active, history, directory, expanded });
    sessions.set(grants, projects);
  }, [project, grants, tabs, active, history, directory, expanded]);
  useEffect(() => {
    // Keep the warning while a cached editor is hidden, until saved or discarded.
    recordEditorDraft(grants, project, unsaved.size > 0);
  }, [project, grants, unsaved.size]);

  const list = async (path: string) => {
    const seq = treeRevision.current;
    const items = await request<Entry[]>('tree', { path });
    if (seq === treeRevision.current) setTree((prev) => new Map(prev).set(path, items));
  };
  const clearSearch = () => {
    search('');
    found(undefined);
  };
  async function refresh(paths: string[]) {
    treeRevision.current++;
    clearSearch();
    setIssue('');
    for (const path of new Set(paths)) await list(path);
  }
  const rebuild = async () => {
    setTree(new Map());
    await refresh(['', ...expanded]);
  };
  useEffect(() => {
    void rebuild().catch((e) => setIssue(humanError(e)));
    return () => {
      lastOpen.current++;
      treeRevision.current++;
    };
  }, [request]);

  const mark = (path: string) => {
    remember((old) => [path, ...old.filter((n) => n !== path)].slice(0, 12));
    onEdited?.(path);
  };
  function update(path: string, patch: (t: Tab) => Tab) {
    updateTabs((all) => all.map((t) => (t.path === path ? patch(t) : t)));
  }
  function show(path: string) {
    activate(path);
    setBrowse(false);
    setForm(undefined);
    onOpenFile?.(path);
  }
  async function open(path: string, reload = false) {
    const seq = ++lastOpen.current;
    const existing = tabs.find((t) => t.path === path);
    if (existing && !reload) {
      show(path);
      return;
    }
    if (!existing && tabs.length >= 20) throw Error('Close a file tab before opening another.');
    const response = await request<Document>('read', { path });
    if (seq !== lastOpen.current) return;
    updateTabs((all) =>
      existing
        ? all.map((t) =>
            t.path !== path ? t : t.draft === existing.draft ? toTab(path, response) : { ...t, conflict: response }
          )
        : [...all, toTab(path, response)]
    );
    show(path);
  }
  function chooseFile(path: string) {
    setIssue('');
    run(() => open(path));
  }
  useEffect(() => {
    if (!activeFile) return;
    // A changed-file link may target a tab opened before an agent's latest edit.
    // Refresh clean tabs only, preserving local drafts and unresolved conflicts.
    const cached = tabs.find((entry) => entry.path === activeFile);
    const reload = !!cached && !cached.conflict && !dirty(cached);
    void open(activeFile, reload).catch((e) => notify(humanError(e)));
  }, [activeFile, request]);
  const close = (selected: Tab) => {
    if (dirty(selected) && !window.confirm('Discard unsaved edits to ' + selected.path + '?')) return;
    const rest = tabs.filter((t) => t !== selected);
    updateTabs(rest);
    if (selected === tab) activate(rest.at(-1)?.path || '');
    if (!rest.length) setBrowse(true);
  };
  const changeDirectory = (path: string) => {
    focus(path);
    clearSearch();
    setForm(undefined);
    if (!path) return;
    const next = new Set(expanded);
    if (next.has(path)) {
      next.delete(path);
      focus(parent(path));
    } else {
      next.add(path);
      run(() => list(path));
    }
    expand(next);
  };
  const save = () =>
    run(async () => {
      if (!edit || !tab || !dirty(tab) || tab.conflict) return;
      const text =
        tab.file.text.includes('\r\n') && !/(^|[^\r])\n/.test(tab.file.text)
          ? tab.draft.replaceAll('\n', '\r\n')
          : tab.draft;
      const result = await request<Document & { conflict: boolean }>('save', {
        path: tab.path,
        version: tab.file.version,
        text,
      });
      if (result.conflict) {
        update(tab.path, (t) => ({ ...t, conflict: result }));
        return;
      }
      update(tab.path, (t) => ({
        ...toTab(tab.path, result),
        draft: t.draft === tab.draft ? normalise(result.text) : t.draft,
      }));
      mark(tab.path);
      notify('Saved to the PC.');
    });
  const resolve = (load: boolean) => {
    if (!tab?.conflict) return;
    if (load && !window.confirm('Discard unsaved edits?')) return;
    const pc = tab.conflict;
    update(tab.path, (t) => ({ ...toTab(tab.path, pc), draft: load ? normalise(pc.text) : t.draft }));
  };
  function changedPath(path: string, next?: string) {
    const move = (name: string) => (within(name, path) ? (next ? next + name.slice(path.length) : '') : name);
    updateTabs((all) => all.map((t) => ({ ...t, path: move(t.path) })).filter((t) => t.path));
    remember((all) => all.map(move).filter(Boolean));
    activate(move(active) || tabs.find((t) => !within(t.path, path))?.path || '');
    expand((prev) => new Set([...prev].filter((p) => !within(p, path))));
    focus(within(directory, path) ? parent(path) : directory);
    if (clip && within(clip.path, path)) setClip(undefined);
  }
  function requireSaved(path: string) {
    if ([...unsaved].some((file) => within(file, path)))
      throw Error('Save or close unsaved files in ' + path + ' first.');
  }
  function submitName(name: string) {
    run(async () => {
      if (!edit || !form) return;
      if (!name.trim() || /[\\/]/.test(name)) throw Error('Enter a filename without a path.');
      const { kind, target } = form;
      const folder = kind === 'rename' ? parent(target) : target;
      const path = join(folder, name);
      if (kind === 'rename') {
        requireSaved(target);
        await request('rename', { path: target, next: path });
        changedPath(target, path);
      } else await request('create', { path, folder: kind === 'folder' });
      setForm(undefined);
      if (kind === 'file') mark(path);
      await refresh([folder]);
    });
  }
  function transfer(files: File[], unpack: boolean, folder: string) {
    if (!files.length || !upload) return;
    run(async () => {
      const batch = files.reduce((total, file) => total + file.size, 0);
      if (batch > 24 * 1024 * 1024 || files.length > 50)
        throw Error('Choose up to 50 files totalling at most 24 MB.');
      let sent = 0;
      try {
        for (const file of files) {
          const dest = unpack ? file.name.replace(/\.zip$/i, '') : file.name;
          if (unpack && !window.confirm('Extract into a new folder named ' + dest + '?')) return;
          const path = join(folder, dest);
          await request(unpack ? 'unzip' : 'upload', { path, data: await fileData(file) });
          sent++;
          if (!unpack) mark(path);
        }
      } finally {
        if (sent) {
          focus(folder);
          if (folder) expand((prev) => new Set(prev).add(folder));
          await refresh([folder]);
        }
      }
      notify(unpack ? 'Extracted on the PC.' : sent + ' uploaded.');
    });
  }
  const download = (path: string, zip = false) =>
    run(async () => {
      const { data } = await request<{ data: string }>(zip ? 'zip' : 'download', { path });
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
      const a = document.createElement('a');
      a.download = (base(path) || 'project') + (zip ? '.zip' : '');
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    });
  async function stage(item: Entry, mode: Clip['mode']): Promise<Clip> {
    requireSaved(item.name);
    const data = await request<{ version: string; count: number }>('clipboard', { path: item.name, mode });
    return { ...data, path: item.name, mode, folder: item.folder };
  }
  const leaf = base(clip?.path || '');
  const dot = clip?.folder ? -1 : leaf.lastIndexOf('.');
  const suggestion =
    clip?.mode === 'copy' && parent(clip.path) === directory
      ? dot > 0
        ? leaf.slice(0, dot) + ' copy' + leaf.slice(dot)
        : leaf + ' copy'
      : leaf;

  async function paste(source: Clip, folder: string, name: string) {
    if (!edit) return;
    requireSaved(source.path);
    if (!name.trim() || /[\\/]/.test(name)) throw Error('Enter a filename and open the destination folder.');
    const next = join(folder, name);
    if (source.mode === 'cut' && !window.confirm('Move ' + source.path + ' to ' + next + '?')) return;
    await request('paste', { ...source, next, confirm: next });
    if (source.mode === 'cut') {
      setClip(undefined);
      changedPath(source.path, next);
    }
    if (!source.folder) mark(next);
    if (folder) expand((prev) => new Set(prev).add(folder));
    setPasteName('');
    focus(folder);
    await refresh([parent(source.path), folder]);
    notify((source.mode === 'copy' ? 'Copied to ' : 'Moved to ') + next);
  }
  function drop(event: DragEvent, folder: string) {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(false);
    if (!edit) return;
    const origin = drag.current;
    drag.current = undefined;
    if (origin) {
      if (parent(origin.name) === folder || within(folder, origin.name)) return;
      run(async () => paste(await stage(origin, 'cut'), folder, base(origin.name)));
    } else if (upload && event.dataTransfer.files.length) {
      const files = [...event.dataTransfer.files];
      if (window.confirm('Upload ' + files.length + ' file(s) to /' + folder + '?')) transfer(files, false, folder);
    }
  }
  const command: TreeProps['command'] = (item, action) => {
    if (action === 'download') {
      download(item.name, item.folder);
      return;
    }
    if (!edit) return;
    if (action === 'rename') {
      setForm({ kind: 'rename', target: item.name });
      return;
    }
    run(async () => {
      if (action === 'delete') {
        requireSaved(item.name);
        if (!window.confirm('Delete ' + item.name + '? Only files and empty folders can be deleted.')) return;
        await request('delete', { path: item.name, confirm: item.name });
        changedPath(item.name);
        await refresh([parent(item.name)]);
      } else {
        setClip(await stage(item, action));
        setPasteName('');
      }
    });
  };
  const explorer = (
    <section
      className={'od-explorer' + (dropTarget ? ' dropping' : '')}
      aria-label="Project explorer"
      onDragOver={(event) => {
        event.preventDefault();
        if (edit && (drag.current || upload)) setDropTarget(true);
      }}
      onDragLeave={() => setDropTarget(false)}
      onDrop={(event) => drop(event, directory)}
    >
      <div className="od-explorer-head">
        <strong>Explorer</strong>
        {edit && (
          <>
            <button
              aria-label="New file"
              title="New file"
              onClick={() => setForm({ kind: 'file', target: directory })}
            >
              <FilePlus2 />
            </button>
            <button
              aria-label="New folder"
              title="New folder"
              onClick={() => setForm({ kind: 'folder', target: directory })}
            >
              <FolderPlus />
            </button>
          </>
        )}
        <button aria-label="Refresh" title="Refresh files" onClick={() => run(rebuild)}>
          <RefreshCw />
        </button>
        <button
          aria-label="Folder and ZIP actions"
          title="Folder and ZIP actions"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <Ellipsis />
        </button>
        {studio && onExplorer && (
          <button aria-label="Hide explorer" title="Hide explorer" onClick={() => onExplorer(false)}>
            <ChevronsLeft />
          </button>
        )}
      </div>
      {!studio && tab && (
        <button className="od-open-tab" onClick={() => setBrowse(false)}>
          Back to {base(tab.path)}
        </button>
      )}
      <div className="od-file-controls">
        {directory && (
          <div className="od-folder-path">
            <button
              aria-label="Parent folder"
              title="Parent folder"
              onClick={() => {
                focus(parent(directory));
                setForm(undefined);
                clearSearch();
              }}
            >
              <ArrowUp />
            </button>
            <button title="Project root" onClick={() => changeDirectory('')}>
              /
            </button>
            <span title={directory}>{directory}</span>
          </div>
        )}
        {more && (
          <div className="od-file-actions">
            {upload && (
              <>
                <button onClick={() => fileInput.current?.click()}>
                  <Upload />
                  Upload
                </button>
                <button onClick={() => zipInput.current?.click()}>Extract ZIP</button>
              </>
            )}
            <button onClick={() => download(directory, true)}>
              <Download />
              Folder ZIP
            </button>
            <button
              onClick={() => {
                expand(new Set());
                changeDirectory('');
              }}
            >
              Collapse all
            </button>
            <small>Project ZIPs skip links, dependency folders and private configuration files.</small>
          </div>
        )}
        {upload && (
          <>
            <input
              hidden
              ref={fileInput}
              type="file"
              multiple
              onChange={(event) => {
                transfer([...(event.target.files || [])], false, directory);
                event.target.value = '';
              }}
            />
            <input
              hidden
              ref={zipInput}
              type="file"
              accept=".zip"
              onChange={(event) => {
                transfer([...(event.target.files || [])], true, directory);
                event.target.value = '';
              }}
            />
          </>
        )}
        <form
          className="od-file-search"
          onSubmit={(event) => {
            event.preventDefault();
            const term = query.trim();
            if (!term) {
              clearSearch();
              return;
            }
            run(async () => found(await request<Entry[]>('search', { path: directory, query: term })));
          }}
        >
          <button aria-label="Search" title="Search names or text in this folder">
            <Search />
          </button>
          <input
            aria-label="Search folder"
            autoCapitalize="off"
            spellCheck={false}
            value={query}
            maxLength={160}
            placeholder="Search files or text"
            onChange={(event) => {
              search(event.target.value);
              if (!event.target.value) found(undefined);
            }}
          />
          {(query || results) && (
            <button aria-label="Clear search" type="button" onClick={clearSearch}>
              <X />
            </button>
          )}
        </form>
        {results && <small>First 100 matches in names and small text files</small>}
        {clip && edit && (
          <div className="od-clip">
            <small>
              {clip.mode === 'copy' ? 'Copy' : 'Move'} {clip.path} · {clip.count} entries
            </small>
            <input
              aria-label="Paste as"
              value={pasteName}
              placeholder={suggestion}
              onChange={(event) => setPasteName(event.target.value)}
            />
            <button onClick={() => run(() => paste(clip, directory, pasteName || suggestion))}>Paste here</button>
            <button aria-label="Cancel paste" onClick={() => setClip(undefined)}>
              <X />
            </button>
          </div>
        )}
        {form && form.kind !== 'rename' && (
          <NameForm
            key={form.kind}
            action={'Create ' + form.kind}
            submit={submitName}
            cancel={() => setForm(undefined)}
          />
        )}
        {issue && <small className="od-file-error">{issue}</small>}
      </div>
      <WebTree
        options={{
          edit,
          upload,
          tree,
          expanded,
          modified,
          dirty: unsaved,
          directory,
          active,
          search: !!results,
          drop,
          startDrag: (item) => {
            drag.current = item;
          },
          choose: (item) => (item.folder ? changeDirectory(item.name) : chooseFile(item.name)),
          command,
          rename: form?.kind === 'rename' ? form.target : undefined,
          onRename: submitName,
          cancel: () => setForm(undefined),
        }}
        results={results}
      />
      <div className="od-file-drawer">
        <button
          aria-expanded={outline}
          onClick={() => {
            setOutline(!outline);
            setRecent(false);
          }}
        >
          <ChevronDown />
          <ListTree /> Outline
        </button>
        {outline && (
          <div>
            {outlineItems.map((item) => (
              <button
                key={item.offset}
                onClick={() => {
                  setBrowse(false);
                  if (tab) onOpenFile?.(tab.path);
                  requestAnimationFrame(() => jump.current?.(item.offset, item.offset));
                }}
              >
                {item.text}
              </button>
            ))}
            {!outlineItems.length && <small>Open a file containing headings or declarations.</small>}
          </div>
        )}
        <button
          aria-expanded={recent}
          onClick={() => {
            setRecent(!recent);
            setOutline(false);
          }}
        >
          <ChevronDown />
          <History /> Timeline
        </button>
        {recent && (
          <div>
            <small>Recent changes from this browser</small>
            {history.map((path) => (
              <button key={path} onClick={() => chooseFile(path)}>
                {path}
              </button>
            ))}
            {!history.length && <small>No file changes yet.</small>}
          </div>
        )}
      </div>
    </section>
  );
  const editor = (
    <section className="od-editor" aria-label="Code editor">
      <Tabs
        active={active}
        tabs={tabs}
        open={show}
        close={close}
        maximize={onMaximize}
        explorer={!studio ? () => setBrowse(true) : hideExplorer && onExplorer ? () => onExplorer(true) : undefined}
      />
      {tab ? (
        <SourceEditor
          key={tab.path}
          tab={tab}
          tabs={tabs}
          edit={edit}
          save={save}
          refresh={() => {
            if (!dirty(tab) || window.confirm('Discard unsaved edits and reload from the PC?'))
              run(() => open(tab.path, true));
          }}
          download={() => download(tab.path)}
          resolve={resolve}
          ask={can('build', 'files') ? ask : undefined}
          jumpRef={jump}
          change={(draft) => update(tab.path, (t) => ({ ...t, draft }))}
        />
      ) : (
        <div className="od-select-file">
          <FilePlus2 />
          <strong>Select a file to open</strong>
          <small>Browse project files or search by name or text.</small>
        </div>
      )}
    </section>
  );
  return studio ? (
    <>
      {explorer}
      {editor}
    </>
  ) : (
    <div className="od-file-browser">{browse || !tab ? explorer : editor}</div>
  );
}
