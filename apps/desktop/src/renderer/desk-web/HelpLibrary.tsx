import { useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import index from '../../../resources/help-defaults/index.json';

// Build from the bundled manual. Never make files in the owner's editable
// Windows help directory, editor or plugins accessible through a URL.
const text = import.meta.glob<string>('../../../resources/help-defaults/**/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
});
const images = import.meta.glob<string>('../../../resources/help-defaults/assets/*.{png,svg}', {
  eager: true,
  import: 'default',
  query: '?url',
});
const base = '../../../resources/help-defaults/';
const pages = index.docs
  .map((doc) => ({
    ...doc,
    content: text[base + doc.file] || '',
  }))
  .filter((doc) => doc.content);

function resolve(file: string, href?: string) {
  if (!href || !/^[.\w/-]+(?:#.*)?$/.test(href)) return;
  return new URL(href, new URL(file, 'https://manual.invalid/')).pathname.slice(1);
}

export default function HelpLibrary() {
  const [query, search] = useState('');
  const [file, select] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const page = pages.find((doc) => doc.file === file);
  function open(next: string) {
    select(next);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: 'nearest' });
  }
  const terms = query.toLowerCase().trim().split(/\s+/);
  const results = pages.filter((doc) => {
    const haystack = (doc.title + ' ' + doc.content).toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
  return (
    <div ref={top} tabIndex={-1} style={{ overflowWrap: 'anywhere' }}>
      {page ? (
        <>
          <button className="od-btn" onClick={() => open('')}>
            Back to help topics
          </button>
          <article className="od-markdown" style={{ overflowX: 'auto' }}>
            <ReactMarkdown
              skipHtml
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) => {
                  const target = pages.find((doc) => doc.file === resolve(page.file, href));
                  return target ? (
                    <button
                      className="od-plain"
                      style={{ textDecoration: 'underline' }}
                      onClick={() => open(target.file)}
                    >
                      {children}
                    </button>
                  ) : (
                    <>{children}</>
                  );
                },
                img: ({ src, alt }) => {
                  const img = images[base + resolve(page.file, typeof src === 'string' ? src : undefined)];
                  return img ? <img src={img} loading="lazy" alt={alt || ''} /> : null;
                },
              }}
            >
              {page.content}
            </ReactMarkdown>
          </article>
        </>
      ) : (
        <>
          <p>
            Search the Windows manual included with this build. For local edits, plugins and Windows-only actions,
            open Help on the PC.
          </p>
          <input
            className="od-input"
            aria-label="Search help topics"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Search help topics"
          />
          {results.length === 0 && <p>No matching topics.</p>}
          {results.map((doc) => (
            <button
              key={doc.id}
              className="od-plain od-entry"
              style={{ display: 'block', width: '100%' }}
              onClick={() => open(doc.file)}
            >
              {doc.title}
              <small>{doc.description}</small>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
