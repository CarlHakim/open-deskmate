import { Component, lazy, Suspense, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Ellipsis,
  Maximize2,
  Minimize2,
  Pencil,
  Search,
  WrapText,
} from 'lucide-react';
import { create } from 'zustand';
import { AnswerScope } from '../InteractiveAnswer';
import { useRichAnswer, downloadText, RichContext } from './context';
import { agentVersions, parseWidget, type Revision } from './answer-data';
import { DataVisual, isDataVisual } from './DataVisuals';
import { Calculator, validCalculator } from './Calculator';
import { Questionnaire, validForm } from './Questionnaire';
import { Compare } from './Compare';
import { parseMedia } from './media/sources';

const Highlight = lazy(() => import('./Highlight'));
const Media = lazy(() => import('./MediaVisuals').then((m) => ({ default: m.MediaVisual })));
const Preview = lazy(() => import('./VisualPreview').then((m) => ({ default: m.VisualPreview })));

export class AnswerFallback extends Component<{ source: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <pre className="whitespace-pre-wrap">{this.props.source}</pre>
    ) : (
      this.props.children
    );
  }
}

// Local edits survive message virtualisation. Only explicit saves go to the scrapbook.
type Local = { edits: Revision[]; name?: string; draft?: string; draftVersion?: number };
const empty: Local = { edits: [] };
const useLocal = create<{ entries: Map<string, Local> }>(() => ({ entries: new Map() }));
function store(key: string, patch: Partial<Local>) {
  useLocal.setState((state) => {
    const entries = new Map(state.entries);
    const old = entries.get(key) || empty;
    entries.delete(key);
    entries.set(key, { ...old, ...patch });
    let size = 0;
    for (const [id, value] of [...entries].reverse()) {
      size += value.edits.reduce((n, r) => n + r.source.length, 0) + (value.draft?.length || 0);
      if (size > 4000000 || (entries.size > 100 && id === entries.keys().next().value)) entries.delete(id);
    }
    return { entries };
  });
}
const extensions: Record<string, string> = {
  javascript: 'js',
  typescript: 'ts',
  python: 'py',
  react: 'jsx',
  mermaid: 'mmd',
  text: 'txt',
  deskmate: 'json',
  bash: 'sh',
};
type View = 'preview' | 'source' | 'edit' | 'diff' | 'editor';
export function Artifact({
  source: original,
  language,
  name,
  offset,
}: {
  source: string;
  language: string;
  name: string;
  offset: number;
}) {
  const ctx = useRichAnswer();
  const id = useContext(AnswerScope);
  const key = JSON.stringify([ctx.mode, ctx.session, id, offset, language]);
  const stored = useLocal((state) => state.entries.get(key) || empty);
  const [privateLocal, setPrivate] = useState(empty);
  const local = ctx.incognito ? privateLocal : stored;
  const update = (patch: Partial<Local>) =>
    ctx.incognito ? setPrivate((prev) => ({ ...prev, ...patch })) : store(key, patch);
  const history = useMemo(
    () => agentVersions(ctx.messages, id, name, language, original),
    [ctx.messages, id, name, language, original]
  );
  const versions = [...history, ...local.edits];
  const [choice, choose] = useState<number | undefined>(local.draftVersion);
  const index = Math.min(choice ?? versions.length - 1, versions.length - 1);
  const source = versions[index].source;
  const [view, setView] = useState<View>();
  const [full, expand] = useState(false);
  const [more, setMore] = useState(false);
  const [create, setCreate] = useState(false);
  const [creating, lock] = useState(false);
  const [path, setPath] = useState('');
  const [wrap, setWrap] = useState(false);
  const [collapsed, collapse] = useState(false);
  const [query, search] = useState('');
  const [finding, find] = useState(false);
  const [notice, notify] = useState('');
  const [copied, copy] = useState(false);
  const frame = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const compact = ctx.display === 'compact' && !full;
  const data = useMemo(() => (language === 'deskmate' ? parseWidget(source) : undefined), [language, source]);
  const visual = data ? (
    isDataVisual(data) ? (
      <DataVisual data={data} />
    ) : data.type === 'form' && validForm(data) ? (
      <Questionnaire data={data} />
    ) : data.type === 'calculator' && validCalculator(data) ? (
      <Calculator data={data} />
    ) : parseMedia(data).length ? (
      <Media data={data} />
    ) : null
  ) : ['html', 'htm', 'react', 'tsx', 'jsx', 'svg', 'mermaid'].includes(language) &&
    source.length <= 160000 ? (
    <Preview language={language} source={source} />
  ) : null;
  const current =
    (view === 'preview' && !visual) || (view === 'editor' && !ctx.editor)
      ? 'source'
      : view || (visual ? 'preview' : 'source');
  const title = local.name || (data && visual ? String(data.title) : name || language);
  const ext = Object.hasOwn(extensions, language)
    ? extensions[language]
    : /^(?:html?|xml|svg|css|scss|less|jsx?|tsx?|json|vue|svelte|rb|c|cpp|cs|java|swift|php|py|rs|go|sql|md|mdx|yaml|yml|toml|sh|tex|csv|diff|patch|lua|dart|kt|r|log|ini)$/.test(
          language
        )
      ? language
      : 'txt';
  const code = '\`\`\`' + language + (name ? ' artifact=' + name : '') + '\n' + source + '\n\`\`\`';
  const commit = (text: string, label: string) => {
    update({
      draft: undefined,
      draftVersion: undefined,
      edits: [...local.edits, { source: text, label }].slice(-12),
    });
    choose(undefined);
    setView(undefined);
    notify('Version saved for this session. Use Scrapbook to keep a copy.');
  };
  const zoom = () => {
    const el = frame.current;
    if (!el) return;
    collapse(false);
    el.close();
    if (full) el.show();
    else el.showModal();
    expand(!full);
  };
  const ask = (prompt: string) => {
    if (full) zoom();
    ctx.draft?.(prompt + '\n\n' + code);
    setMore(false);
    notify('Added to your draft.');
  };
  const button = 'ra-btn';
  const toggle = visual && (current === 'source' || current === 'preview');
  const next = () => area.current?.querySelector('[data-match]')?.scrollIntoView({ block: 'nearest' });
  return (
    <dialog
      open
      ref={frame}
      data-expanded={full}
      aria-label={title}
      className="not-prose ra-frame"
      onCancel={(e) => {
        e.preventDefault();
        zoom();
      }}
    >
      <div className="ra-toolbar">
        <strong className="min-w-0 flex-1 truncate text-xs" title={title}>
          {title}
        </strong>
        {!full && (
          <button
            className={button}
            aria-label={collapsed ? 'Show block' : 'Collapse block'}
            title={collapsed ? 'Show block' : 'Collapse block'}
            aria-expanded={!collapsed}
            onClick={() => {
              collapse(!collapsed);
              setMore(false);
            }}
          >
            <ChevronDown className={collapsed ? '-rotate-90' : ''} />
          </button>
        )}
        {versions.length > 1 && (
          <select
            aria-label="Artifact version"
            className="max-w-16 rounded border bg-background py-1 text-xs"
            disabled={local.draft !== undefined}
            title={
              local.draft !== undefined
                ? 'Save or discard this edit before switching versions'
                : 'Artifact version'
            }
            value={index}
            onChange={(e) => {
              choose(Number(e.target.value));
              setView(undefined);
              notify('');
            }}
          >
            {versions.map((v, i) => (
              <option key={i} value={i}>
                v{i + 1} · {v.label}
              </option>
            ))}
          </select>
        )}
        {toggle && (
          <button
            className={button}
            onClick={() => {
              collapse(false);
              setView(current === 'preview' ? 'source' : 'preview');
            }}
          >
            {current === 'preview' ? 'Code' : 'Preview'}
          </button>
        )}
        {current !== 'preview' && current !== 'source' && (
          <button className={button} onClick={() => setView(undefined)}>
            Back
          </button>
        )}
        <button
          title="Copy source"
          aria-label="Copy source"
          className={button}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(source);
              copy(true);
              window.setTimeout(() => copy(false), 1800);
            } catch {
              notify('Copy failed. Select the code to copy it.');
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
        </button>
        <button
          className={button}
          title={full ? 'Close full screen' : 'Expand answer'}
          aria-label={full ? 'Close full screen' : 'Expand answer'}
          onClick={zoom}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          className={button}
          aria-label="Artifact actions"
          aria-expanded={more}
          title="Edit, download and more"
          onClick={() => {
            setMore(!more);
            collapse(false);
          }}
        >
          <Ellipsis />
        </button>
      </div>
      {more && (
        <div className="ra-toolbar flex-wrap">
          <button
            className={button}
            onClick={() => {
              setView('edit');
              setMore(false);
            }}
          >
            <Pencil />
            {local.draft !== undefined ? 'Resume edit' : 'Edit'}
          </button>
          <button
            className={button}
            title="Download original source. Inspect before running it."
            onClick={() => downloadText(source, (local.name || name || 'answer') + '.' + ext)}
          >
            <Download />
            Source
          </button>
          {ctx.save && (
            <button
              className={button}
              onClick={() => {
                if (full) zoom();
                ctx.save?.(title + '\n\n' + code);
              }}
            >
              Scrapbook
            </button>
          )}
          {versions.length > 1 && ctx.save && (
            <button
              className={button}
              onClick={() => {
                const bundle = versions
                  .map(
                    (v, i) =>
                      '## Version ' +
                      (i + 1) +
                      ' · ' +
                      v.label +
                      '\n\n' +
                      '\x60\x60\x60' +
                      language +
                      (name ? ' artifact=' + name : '') +
                      '\n' +
                      v.source +
                      '\n\x60\x60\x60'
                  )
                  .join('\n\n');
                if (bundle.length + title.length > 99990) {
                  notify('History is too long for one note. Save individual versions.');
                  return;
                }
                if (full) zoom();
                ctx.save?.(title + '\n\n' + bundle);
              }}
            >
              Save version history
            </button>
          )}
          {ctx.draft && (
            <>
              {['Explain', 'Optimise', 'Fix', 'Document'].map((action) => (
                <button
                  key={action}
                  className={button}
                  onClick={() => ask(action + ' this ' + language + ' block.')}
                >
                  {action}
                </button>
              ))}
            </>
          )}
          {local.draft === undefined && index > 0 && (
            <button
              className={button}
              onClick={() => {
                setView('diff');
                setMore(false);
              }}
            >
              Compare v{index}
            </button>
          )}
          {local.draft === undefined && index < versions.length - 1 && (
            <button className={button} onClick={() => commit(source, 'Restored')}>
              Restore v{index + 1}
            </button>
          )}
          {ctx.previewAnswer && visual && language !== 'deskmate' && (
            <button
              className={button}
              onClick={() => {
                if (full) zoom();
                ctx.previewAnswer?.(language, source, title);
              }}
            >
              Open in Build Preview
            </button>
          )}
          {ctx.build && (
            <button
              className={button}
              disabled={creating}
              onClick={async () => {
                lock(true);
                try { await ctx.build?.({ language, source, title }); }
                catch (error) { notify(error instanceof Error ? error.message : 'Could not attach the project source.'); }
                finally { lock(false); }
              }}
            >
              Build this project
            </button>
          )}
          {ctx.editor && (
            <button
              className={button}
              onClick={() => {
                setView('editor');
                setMore(false);
              }}
            >
              Compare with editor
            </button>
          )}
          {ctx.projectFile && (
            <button
              className={button}
              onClick={() => {
                setPath('answer.' + ext.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12));
                setCreate(true);
                setMore(false);
              }}
            >
              Create project file
            </button>
          )}
          {ctx.mode === 'build' && ctx.draft && (
            <button
              className={button}
              onClick={() => ask('Create a suitable project file from this source, then verify it.')}
            >
              Draft file creation
            </button>
          )}
          {ctx.check && (
            <button
              className={button}
              onClick={() => {
                if (full) zoom();
                ctx.check?.();
              }}
            >
              Run project checks
            </button>
          )}
          <label className="flex items-center gap-2 text-xs">
            Name
            <input
              value={local.name ?? name}
              maxLength={70}
              placeholder="Artifact name"
              className="w-32 rounded border bg-background p-1"
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
        </div>
      )}
      {!collapsed && current === 'source' && (
        <div className="ra-toolbar flex-wrap">
          <span className="mr-auto text-xs text-muted-foreground">
            {language} · {source.split('\n').length} lines
          </span>
          <button
            className={button}
            title="Find in code"
            aria-label="Find in code"
            aria-pressed={finding}
            onClick={() => {
              find(!finding);
              search('');
            }}
          >
            <Search />
          </button>
          <button
            className={button}
            title="Wrap lines"
            aria-label="Wrap lines"
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
          >
            <WrapText />
          </button>
          <button className={button} onClick={() => setView('edit')}>
            Edit
          </button>
          {finding && (
            <input
              autoFocus
              aria-label="Search code"
              type="search"
              className="w-full rounded border bg-background p-1 text-xs"
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') next();
              }}
              placeholder="Find text · Enter to jump"
            />
          )}
        </div>
      )}
      {!collapsed && create && ctx.projectFile && (
        <div className="space-y-1 p-2 text-xs">
          <label>
            New file in {ctx.projectFile.workspace}
            <input
              aria-label="New project filename"
              value={path}
              maxLength={120}
              className="block w-full rounded border bg-background p-1"
              onChange={(event) => setPath(event.target.value)}
            />
          </label>
          <p>Create an empty file and stage this version in the editor. Review it before saving.</p>
          <button
            className={button}
            disabled={
              creating ||
              !/^[a-zA-Z0-9_][a-zA-Z0-9_. -]{0,117}[a-zA-Z0-9_]$/.test(path) ||
              /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(path)
            }
            onClick={async () => {
              if (creating || !ctx.projectFile) return;
              lock(true);
              try {
                await ctx.projectFile.create(path, source);
                if (full) zoom();
                setCreate(false);
                notify('Source staged in the editor. Review it before saving.');
              } catch (e) {
                notify(e instanceof Error ? e.message : 'Could not create file.');
              } finally {
                lock(false);
              }
            }}
          >
            Create and review
          </button>
          <button className={button} disabled={creating} onClick={() => setCreate(false)}>
            Cancel
          </button>
        </div>
      )}
      {!collapsed && notice && (
        <button
          className="block p-1 text-left text-xs text-muted-foreground"
          role="status"
          onClick={() => notify('')}
        >
          {notice} ×
        </button>
      )}
      <div
        hidden={collapsed}
        ref={area}
        className={
          'min-h-0 min-w-0 overflow-auto overscroll-contain ' +
          (full ? 'flex-1' : compact ? 'max-h-64' : 'max-h-[55vh]')
        }
      >
        <AnswerFallback key={index + current} source={source}>
          <Suspense fallback={<div className="p-3 text-xs">Preparing {language}…</div>}>
            {current === 'source' && (
              <Highlight source={source} language={language} query={query} wrap={wrap} />
            )}
            {current === 'preview' && (
              <div className="ra-preview p-2" key={source.slice(0, 100) + index}>
                <RichContext.Provider value={full ? { ...ctx, display: 'rich' } : ctx}>
                  {visual}
                </RichContext.Provider>
              </div>
            )}
            {current === 'edit' && (
              <div className="ra-preview ra-pane space-y-2 p-2">
                <textarea
                  aria-label="Edit source"
                  className="ra-fill w-full rounded border bg-background p-2 font-mono text-xs"
                  rows={full ? 22 : 7}
                  maxLength={160000}
                  spellCheck={false}
                  value={local.draft ?? source}
                  onChange={(e) => update({ draft: e.target.value, draftVersion: index })}
                />
                <button
                  className={button}
                  disabled={local.draft === undefined || local.draft === source}
                  onClick={() => commit(local.draft!, 'Edit')}
                >
                  Save version
                </button>
                <button
                  className={button}
                  onClick={() => {
                    update({ draft: undefined, draftVersion: undefined });
                    setView(undefined);
                  }}
                >
                  Discard edit
                </button>
              </div>
            )}
            {current === 'diff' && index > 0 && (
              <Compare
                lines
                before={versions[index - 1].source}
                after={source}
                apply={(value) => commit(value, 'Merged')}
              />
            )}
            {current === 'editor' && ctx.editor && (
              <div className="p-2 text-xs">
                <p className="mb-2">
                  Review changes to {ctx.editor.path}. Staging updates the unsaved editor buffer. Use Save
                  file to write it.
                </p>
                <Compare
                  key={ctx.editor.path}
                  lines
                  before={ctx.editor.content}
                  after={source}
                  label="Stage in editor"
                  apply={(value) => {
                    if (full) zoom();
                    ctx.editor?.stage(value);
                    setView(undefined);
                  }}
                />
              </div>
            )}
          </Suspense>
        </AnswerFallback>
      </div>
    </dialog>
  );
}
