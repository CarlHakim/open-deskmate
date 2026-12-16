import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRichAnswer } from './context';
import { getAccomplish } from '@/lib/accomplish';
import { useUsageProjectStore } from '@/stores/usageProjectStore';

export function Selection({ children }: { children: ReactNode }) {
  const { draft, save, mode, session, incognito } = useRichAnswer();
  const project = useUsageProjectStore((s) =>
    mode === 'build' ? s.selectedBuildProjectId : s.selectedChatProjectId
  );
  const container = useRef<HTMLDivElement>(null);
  const [selection, show] = useState<{ value: string; x: number; y: number }>();
  const [adding, add] = useState(false);
  const [status, notify] = useState('');
  const [busy, working] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const inspect = () => {
    const s = window.getSelection();
    if (
      !s?.rangeCount ||
      s.isCollapsed ||
      !container.current?.contains(s.anchorNode) ||
      !container.current.contains(s.focusNode)
    )
      return;
    const value = s.toString().trim();
    if (!value) return;
    const box = s.getRangeAt(0).getBoundingClientRect();
    notify('');
    add(false);
    show({
      value,
      x: Math.max(8, Math.min(innerWidth - 300, box.left)),
      y: Math.max(10, Math.min(innerHeight - 180, box.bottom + 6)),
    });
  };
  useEffect(() => {
    if (!selection) return;
    const control = new AbortController();
    const opts = { signal: control.signal, capture: true };
    const close = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) show(undefined);
    };
    document.addEventListener('pointerdown', close, opts);
    document.addEventListener('scroll', close, opts);
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') show(undefined);
      },
      opts
    );
    return () => control.abort();
  }, [selection]);
  const actions = [
    'Explain',
    'Give an example',
    'Simplify',
    'Expand',
    'Verify',
    'Translate',
    'Make a graph',
    'Draw a diagram',
    'Fix code',
    'Optimise code',
    'Document code',
    'Ask a follow-up',
  ];
  const target = container.current?.closest('[role="dialog"]') || document.body;
  return (
    <div
      ref={container}
      className="min-w-0"
      onMouseUp={inspect}
      onKeyUp={(e) => {
        if (e.shiftKey) inspect();
      }}
    >
      {children}
      {selection &&
        createPortal(
          <div
            role="toolbar"
            aria-label="Selected answer text"
            ref={menu}
            className="not-prose fixed z-[99] flex max-h-40 w-72 max-w-[95vw] flex-wrap gap-1 overflow-auto rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg"
            style={{ top: selection.y, left: selection.x }}
            onMouseUp={(e) => e.stopPropagation()}
          >
            {draft &&
              actions.map((a) => (
                <button
                  key={a}
                  className="ra-btn"
                  onClick={() => {
                    draft(
                      (a === 'Ask a follow-up' ? 'Regarding this excerpt' : a + ' · selected answer text') +
                        '\n\n' +
                        selection.value.slice(0, 8000) +
                        (selection.value.length > 8000 ? '\n[Excerpt truncated]' : '') +
                        '\n\n'
                    );
                    show(undefined);
                  }}
                >
                  {a}
                </button>
              ))}
            {save && (
              <button
                className="ra-btn"
                onClick={() => {
                  save(selection.value);
                  show(undefined);
                }}
              >
                Scrapbook
              </button>
            )}
            {project && !incognito && (
              <button
                disabled={busy || !!status}
                className="ra-btn"
                onClick={async () => {
                  if (!adding) {
                    add(true);
                    return;
                  }
                  working(true);
                  try {
                    await getAccomplish().createUsageProjectWorkItem({
                      usageProjectId: project,
                      title: selection.value.slice(0, 120),
                      description: selection.value.slice(0, 4000),
                      sourceId: session,
                      sourceType: mode === 'build' ? 'build_session' : 'chat_task',
                    });
                    notify('Added to Workboard');
                  } catch {
                    notify('Could not create work item.');
                  } finally {
                    working(false);
                  }
                }}
              >
                {adding ? 'Confirm in selected project' : 'Create task'}
              </button>
            )}
            <button className="ra-btn" onClick={() => show(undefined)}>
              Close
            </button>
            <span role="status" className="text-xs">
              {status}
            </span>
          </div>,
          target
        )}
    </div>
  );
}
