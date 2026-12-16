import Syntax from 'react-syntax-highlighter/dist/esm/prism-light';
import js from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import ts from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import powershell from 'react-syntax-highlighter/dist/esm/languages/prism/powershell';
import dark from 'react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus';

const grammars = {
  markup,
  css,
  javascript: js,
  typescript: ts,
  jsx,
  tsx,
  json,
  python,
  bash,
  sql,
  powershell,
};
Object.entries(grammars).forEach(([name, grammar]) => Syntax.registerLanguage(name, grammar));
const alias: Record<string, string> = {
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  ts: 'typescript',
  js: 'javascript',
  react: 'jsx',
  sh: 'bash',
  shell: 'bash',
  py: 'python',
  deskmate: 'json',
  ps1: 'powershell',
};
export default function Highlight({
  source,
  language,
  wrap,
  query,
}: {
  source: string;
  language: string;
  wrap: boolean;
  query: string;
}) {
  const name = Object.hasOwn(alias, language) ? alias[language] : language;
  const lines = source.split('\n');
  if (source.length > 32000 || lines.length > 800 || lines.some((l) => l.length > 2000))
    return <pre className={wrap ? 'whitespace-pre-wrap' : 'whitespace-pre'}>{source}</pre>;
  return (
    <Syntax
      language={Object.hasOwn(grammars, name) ? name : 'text'}
      style={dark}
      customStyle={{ margin: 0, fontSize: '12px', minWidth: 0, borderRadius: '6px', overflow: 'visible' }}
      showLineNumbers
      wrapLongLines={wrap}
      wrapLines
      lineProps={(n) =>
        query && lines[n - 1]?.toLowerCase().includes(query.toLowerCase())
          ? { style: { backgroundColor: '#805825' }, 'data-match': true }
          : {}
      }
    >
      {source}
    </Syntax>
  );
}
