import { useMemo, useSyncExternalStore } from 'react';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { EditorView } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import type { SourceProps } from './WebEditor';

const setup = {
  foldGutter: true,
  lineNumbers: true,
  highlightActiveLine: true,
  highlightSelectionMatches: true,
  syntaxHighlighting: true,
  searchKeymap: false,
};
function language(path: string) {
  const ext = path.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'jsx':
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript({ jsx: true });
    case 'ts':
    case 'mts':
    case 'cts':
    case 'tsx':
      return javascript({ typescript: true, jsx: ext === 'tsx' });
    case 'py':
      return python();
    case 'css':
    case 'scss':
      return css();
    case 'json':
      return json();
    case 'html':
    case 'htm':
    case 'svg':
      return html();
    case 'md':
    case 'mdx':
      return markdown();
    case 'sql':
      return sql();
    default:
      return [];
  }
}

function observeTheme(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ['class'] });
  return () => observer.disconnect();
}

export default function WebCode({ path, value, edit, change, selection, handle }: SourceProps) {
  const dark = useSyncExternalStore(observeTheme, () => document.documentElement.classList.contains('dark'));
  const extensions = useMemo(
    () => [
      language(path),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': 'Your draft', autocapitalize: 'off', spellcheck: 'false' }),
      EditorView.theme({
        '&': { backgroundColor: 'var(--surface)' },
        '.cm-gutters': {
          backgroundColor: 'var(--surface)',
          borderRight: '1px solid var(--line)',
          color: 'var(--subtle)',
        },
        '.cm-scroller': { fontFamily: 'Consolas, ui-monospace, monospace', fontSize: '13px', lineHeight: '1.55' },
      }),
    ],
    [path]
  );
  return (
    <CodeMirror
      height="100%"
      className="od-code"
      theme={dark ? 'dark' : 'light'}
      basicSetup={setup}
      value={value}
      readOnly={!edit}
      editable={edit}
      extensions={extensions}
      indentWithTab={false}
      onChange={change}
      onCreateEditor={(view) => {
        handle.current = (start, end) => {
          view.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true });
          view.focus();
        };
      }}
      onUpdate={(update) => {
        if (update.selectionSet || update.docChanged) {
          const { from, to } = update.state.selection.main;
          selection({ from, to });
        }
      }}
    />
  );
}
