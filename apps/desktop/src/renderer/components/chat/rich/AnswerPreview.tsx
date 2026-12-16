import { lazy, Suspense, useState } from 'react';
import { RichContext, useRichAnswer } from './context';
import { AnswerFallback } from './Artifact';
const Preview = lazy(() => import('./VisualPreview').then((m) => ({ default: m.VisualPreview })));

export function AnswerPreview({
  source,
  language,
  title,
  close,
}: {
  source: string;
  language: string;
  title: string;
  close: () => void;
}) {
  const ctx = useRichAnswer();
  const [width, setWidth] = useState(0);
  return (
    <section aria-label="Answer preview" className="absolute inset-0 z-20 flex flex-col bg-background">
      <div className="flex flex-wrap items-center gap-1 border-b bg-card p-2 text-xs">
        <strong className="mr-auto truncate">Answer preview · {title}</strong>
        {(['Desktop', 'Tablet', 'Mobile'] as const).map((label, i) => {
          const size = [0, 768, 390][i];
          return (
            <button
              className="ra-btn"
              key={label}
              aria-pressed={width === size}
              onClick={() => setWidth(size)}
            >
              {label}
            </button>
          );
        })}
        <button className="ra-btn" onClick={close}>
          Close preview ×
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2">
        <div className="mx-auto" style={{ maxWidth: width || undefined }}>
          <RichContext.Provider value={{ ...ctx, display: 'rich' }}>
            <AnswerFallback source={source} key={source}>
              <Suspense fallback="Loading preview…">
                <Preview source={source} language={language} />
              </Suspense>
            </AnswerFallback>
          </RichContext.Provider>
        </div>
      </div>
    </section>
  );
}
