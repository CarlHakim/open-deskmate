import { lazy, Suspense, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Code2,
  Download,
  Ellipsis,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  GitCompare,
  ImageIcon,
  Maximize2,
  MessageSquarePlus,
  PanelLeftOpen,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { diffLines } from 'diff';

export type Document = { text: string; version: string };
export type Tab = { path: string; file: Document; draft: string; conflict?: Document };
export type Range = { from: number; to: number };
type Select = (from: number, to: number) => void;
export type SourceProps = {
  path: string;
  value: string;
  edit: boolean;
  change: (value: string) => void;
  selection: (v: Range) => void;
  handle: MutableRefObject<Select | undefined>;
};
export const normalise = (text: string) => text.replace(/\r\n?/g, '\n');
export const dirty = (tab: Tab) => tab.draft !== normalise(tab.file.text);
export const base = (name: string) => name.split('/').pop() || '';
export const parent = (name: string) => name.split('/').slice(0, -1).join('/');

export function FileIcon({ name, folder, expanded }: { name: string; folder?: boolean; expanded?: boolean }) {
  if (folder) return expanded ? <FolderOpen className="od-dir-icon" /> : <Folder className="od-dir-icon" />;
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (['tsx', 'jsx'].includes(ext)) return <Code2 className="od-jsx-icon" />;
  if (['css', 'scss', 'less'].includes(ext))
    return (
      <span aria-hidden className="od-type od-css-icon">
        #
      </span>
    );
  if (['js', 'ts', 'py', 'mjs', 'cjs', 'json', 'html', 'md'].includes(ext))
    return (
      <span aria-hidden className={'od-type od-' + ext + '-icon'}>
        {({ json: '{}', html: '<>', cjs: 'JS', mjs: 'JS' } as Record<string, string>)[ext] || ext.toUpperCase()}
      </span>
    );
  if (['svg', 'jpg', 'png', 'gif', 'webp', 'jpeg'].includes(ext)) return <ImageIcon className="od-css-icon" />;
  return ['txt', 'yaml', 'yml', 'gitignore'].includes(ext) ? <FileText /> : <FileCode2 />;
}

function Plain({ value, change, selection, edit, handle }: SourceProps) {
  return (
    <textarea
      className="od-plain"
      aria-label="Your draft"
      autoCapitalize="off"
      spellCheck={false}
      readOnly={!edit}
      value={value}
      ref={(el) => {
        handle.current = el
          ? (start, end) => {
              el.focus();
              el.setSelectionRange(start, end);
            }
          : undefined;
      }}
      onSelect={(event) =>
        selection({ from: event.currentTarget.selectionStart, to: event.currentTarget.selectionEnd })
      }
      onChange={(event) => change(event.currentTarget.value)}
    />
  );
}
// Retain a working editor on older browsers and if a lazy chunk cannot be loaded offline.
const Code = lazy(() => import('./WebCode').catch(() => ({ default: Plain })));

function Comparison({ left, right, title }: { left: string; right: string; title: string }) {
  const pair = useMemo(() => {
    const changes =
      left.length + right.length <= 260000
        ? diffLines(left, right, { maxEditLength: 2000, timeout: 80 })
        : undefined;
    if (!changes) return;
    const before: React.ReactNode[] = [],
      after: React.ReactNode[] = [];
    for (const [index, row] of changes.entries()) {
      if (!row.added)
        before.push(
          <span key={index} className={row.removed ? 'od-removed' : ''}>
            {row.value}
          </span>
        );
      if (!row.removed)
        after.push(
          <span key={index} className={row.added ? 'od-added' : ''}>
            {row.value}
          </span>
        );
    }
    return { before, after };
  }, [left, right]);
  return (
    <div className="od-comparison">
      {!pair && <small>Large comparison. Showing original text without line highlights.</small>}
      <div>
        <strong>{title}</strong>
        <pre>{pair?.before ?? left}</pre>
      </div>
      <div>
        <strong>Current draft</strong>
        <pre>{pair?.after ?? right}</pre>
      </div>
    </div>
  );
}

export type EditorProps = {
  tab: Tab;
  tabs: Tab[];
  edit: boolean;
  change: (text: string) => void;
  save: () => void;
  download: () => void;
  refresh: () => void;
  resolve: (load: boolean) => void;
  ask?: (text: string) => void;
  jumpRef: MutableRefObject<Select | undefined>;
};
export function SourceEditor({
  tab,
  tabs,
  edit,
  change,
  save,
  download,
  refresh,
  ask,
  resolve,
  jumpRef,
}: EditorProps) {
  const [selection, setSelection] = useState<Range>({ from: 0, to: 0 });
  const [search, showSearch] = useState(false);
  const [needle, find] = useState('');
  const [replacement, replace] = useState('');
  const [compare, setCompare] = useState<string | undefined>();
  const [tools, showTools] = useState(false);
  const [simple, setSimple] = useState(false);
  const finder = useRef<HTMLInputElement>(null);
  const { path, draft, conflict } = tab;
  const from = selection.from,
    to = selection.to;
  const selected = draft.slice(from, to);
  const currentMatch = !!needle && selected === needle;
  const match = !!needle && draft.includes(needle);
  const lastChange = dirty(tab);
  const compareFile = tabs.find((t) => t.path === compare);
  const showFind = () => {
    setCompare(undefined);
    showSearch(true);
    if (selected && !selected.includes('\n')) find(selected);
    requestAnimationFrame(() => finder.current?.select());
  };
  const searchNext = (back = false) => {
    if (!match) return;
    let index = back ? (from > 0 ? draft.lastIndexOf(needle, from - 1) : -1) : draft.indexOf(needle, to);
    if (index === -1) index = back ? draft.lastIndexOf(needle) : draft.indexOf(needle);
    jumpRef.current?.(index, index + needle.length);
    setSelection({ from: index, to: index + needle.length });
  };
  const update = (text: string) => {
    change(text);
    setSelection({ from: 0, to: 0 });
  };
  const requestAI = (action: string) => {
    const context = selected ? 'Selected text from ' + path + '\n\n' + selected : 'File: ' + path;
    ask?.(action + '\n' + context);
    showTools(false);
  };
  const input = { path, value: draft, change: update, selection: setSelection, edit, handle: jumpRef };
  const usePlain = simple || typeof ResizeObserver === 'undefined';
  return (
    <div
      className="od-source-editor"
      onKeyDownCapture={(e) => {
        if (e.ctrlKey || e.metaKey) {
          if (e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (edit && lastChange && !conflict) save();
          }
          if (['f', 'h'].includes(e.key.toLowerCase())) {
            e.preventDefault();
            showFind();
          }
        }
        if (e.key === 'Escape' && (search || tools || compare !== undefined)) {
          e.preventDefault();
          e.stopPropagation();
          showSearch(false);
          showTools(false);
          setCompare(undefined);
        }
      }}
    >
      <div className="od-editor-path">
        <span className="od-path" title={path}>
          {path.split('/').map((part, i) => (
            <span key={i}>
              {i > 0 && <ChevronRight />}
              {part}
            </span>
          ))}
        </span>
        <button
          aria-label="Find and replace"
          title="Find and replace (Ctrl+F)"
          aria-pressed={search}
          onClick={() => (search ? showSearch(false) : showFind())}
        >
          <Search />
        </button>
        <button
          aria-label="Compare files"
          title="Compare files"
          aria-pressed={compare !== undefined}
          onClick={() => {
            showSearch(false);
            setCompare(compare === undefined ? '' : undefined);
          }}
        >
          <GitCompare />
        </button>
        {edit ? (
          <button className="od-save" disabled={!lastChange || !!conflict} onClick={save}>
            Save
          </button>
        ) : (
          <small>Read only</small>
        )}
        <button
          aria-expanded={tools}
          aria-label="File and AI actions"
          title="File and AI actions"
          onClick={() => showTools(!tools)}
        >
          <Ellipsis />
        </button>
      </div>
      {tools && (
        <div className="od-editor-actions">
          <button onClick={download}>
            <Download />
            Download
          </button>
          <button onClick={refresh}>
            <RefreshCw />
            Reload from PC
          </button>
          <button
            onClick={() => {
              setSelection({ from: 0, to: 0 });
              setSimple(!simple);
            }}
          >
            {simple ? 'Code editor' : 'Plain text'}
          </button>
        </div>
      )}
      {ask && (tools || !!selected) && (
        <div className="od-editor-actions">
          {selected && (
            <button onClick={() => requestAI('Use this selection in the build.')}>
              <MessageSquarePlus />
              Add to prompt
            </button>
          )}
          <button onClick={() => requestAI(selected ? 'Explain the selected code.' : 'Explain this file.')}>
            Explain {selected ? 'selection' : 'file'}
          </button>
          {edit && (
            <button
              onClick={() =>
                requestAI(selected ? 'Fix the selected code.' : 'Check this file for problems and fix them.')
              }
            >
              Fix {selected ? 'selection' : 'file'}
            </button>
          )}
          <small>Opens a draft for review.</small>
        </div>
      )}
      {search && (
        <div className="od-finder">
          <div>
            <input
              aria-label="Find in file"
              placeholder="Find in file"
              ref={finder}
              value={needle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  searchNext(e.shiftKey);
                }
              }}
              onChange={(e) => find(e.target.value)}
            />
            {needle && !match && <small>No matches</small>}
            <button aria-label="Previous match" disabled={!match} onClick={() => searchNext(true)}>
              <ArrowUp />
            </button>
            <button aria-label="Next match" disabled={!match} onClick={() => searchNext()}>
              <ArrowDown />
            </button>
            <button aria-label="Close find" onClick={() => showSearch(false)}>
              <X />
            </button>
          </div>
          {edit && (
            <div>
              <input
                aria-label="Replace with"
                placeholder="Replace with"
                value={replacement}
                onChange={(e) => replace(e.target.value)}
              />
              <button
                disabled={!currentMatch}
                onClick={() => update(draft.slice(0, from) + replacement + draft.slice(to))}
              >
                Replace
              </button>
              <button
                disabled={!match}
                onClick={() => {
                  const occurrences = draft.split(needle).length - 1;
                  if (draft.length + occurrences * (replacement.length - needle.length) > 2 * 1024 * 1024) {
                    window.alert('The result exceeds the editor size limit.');
                    return;
                  }
                  update(draft.replaceAll(needle, () => replacement));
                }}
              >
                Replace all
              </button>
            </div>
          )}
        </div>
      )}
      {conflict && (
        <div className="od-conflict">
          <strong>This file changed on the PC. Review both versions before saving.</strong>
          <pre>{conflict.text}</pre>
          <div className="od-editor-actions">
            <button onClick={() => resolve(false)}>
              <Check />
              Keep editing my draft
            </button>
            <button onClick={() => resolve(true)}>Load PC version</button>
          </div>
        </div>
      )}
      {compare !== undefined && (
        <div className="od-editor-actions">
          <select
            aria-label="Compare with"
            value={compareFile?.path || ''}
            onChange={(event) => setCompare(event.target.value)}
          >
            <option value="">{conflict ? 'PC version' : 'Saved version'}</option>
            {tabs
              .filter((t) => t.path !== path)
              .map((t) => (
                <option key={t.path} value={t.path}>
                  {t.path}
                </option>
              ))}
          </select>
          <button onClick={() => setCompare(undefined)}>Back to editor</button>
        </div>
      )}
      {compare !== undefined ? (
        <Comparison
          left={compareFile?.draft ?? normalise((conflict || tab.file).text)}
          right={draft}
          title={compareFile?.path || (conflict ? 'PC version' : 'Saved version')}
        />
      ) : (
        <div className="od-code-box">
          {usePlain ? (
            <Plain {...input} />
          ) : (
            <Suspense fallback={<small>Opening editor…</small>}>
              <Code {...input} />
            </Suspense>
          )}
        </div>
      )}
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  open,
  close,
  explorer,
  maximize,
}: {
  tabs: Tab[];
  active: string;
  open: (name: string) => void;
  close: (tab: Tab) => void;
  explorer?: () => void;
  maximize?: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  return (
    <div className="od-edit-head">
      {explorer && (
        <button title="Show explorer" aria-label="Show explorer" onClick={explorer}>
          <PanelLeftOpen />
        </button>
      )}
      <div className="od-edit-tabs" ref={scroller}>
        {tabs.map((t) => (
          <div
            key={t.path}
            className={active === t.path ? 'current' : ''}
            ref={(node) => {
              if (node && active === t.path && scroller.current) {
                const bar = scroller.current;
                if (
                  node.offsetLeft < bar.scrollLeft ||
                  node.offsetLeft + node.offsetWidth > bar.scrollLeft + bar.clientWidth
                )
                  bar.scrollLeft = node.offsetLeft;
              }
            }}
          >
            <button aria-pressed={active === t.path} title={t.path} onClick={() => open(t.path)}>
              <FileIcon name={t.path} />
              <span>{base(t.path)}</span>
              {dirty(t) && <i aria-label="Unsaved edits">●</i>}
            </button>
            <button aria-label={'Close ' + t.path} onClick={() => close(t)}>
              <X />
            </button>
          </div>
        ))}
      </div>
      {maximize && (
        <button title="Toggle full screen editor" aria-label="Toggle full screen editor" onClick={maximize}>
          <Maximize2 />
        </button>
      )}
    </div>
  );
}
