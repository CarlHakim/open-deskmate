import { useMemo, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { useRichAnswer } from './context';

export default function MathView({ source, block }: { source: string; block: boolean }) {
  const { draft } = useRichAnswer();
  const [copied, set] = useState(false);
  const html = useMemo(() => {
    if (source.length > 4000) return '';
    try {
      return katex.renderToString(source, {
        displayMode: block,
        throwOnError: true,
        trust: false,
        strict: 'error',
        maxSize: 12,
        maxExpand: 250,
        output: 'htmlAndMathml',
      });
    } catch {
      return '';
    }
  }, [source, block]);
  if (!html) return <code>{source}</code>;
  return (
    <span className={block ? 'not-prose my-2 block max-w-full overflow-auto' : 'not-prose inline'}>
      <span dangerouslySetInnerHTML={{ __html: html }} />
      {block && (
        <span className="flex flex-wrap justify-end gap-1">
          <button
            className="ra-btn"
            onClick={() => void navigator.clipboard.writeText(source).then(() => set(true))}
          >
            {copied ? 'Copied' : 'Copy LaTeX'}
          </button>
          {draft && (
            <button
              className="ra-btn"
              onClick={() =>
                draft(
                  'Explain this equation step by step and plot it using an interactive deskmate calculator with adjustable variables where applicable.\n' +
                    source
                )
              }
            >
              Explain and plot
            </button>
          )}
        </span>
      )}
    </span>
  );
}
