import {
  Children,
  createContext,
  isValidElement,
  lazy,
  Suspense,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { parseInteractiveAnswer } from '@accomplish/shared';
import { AnswerScope, InteractiveAnswerPre } from '../InteractiveAnswer';
import { AnswerFallback, Artifact } from './Artifact';
import { RichContext, useRichAnswer } from './context';
import { Selection } from './Selection';
import { RichTable } from './DataVisuals';
import { sourceEvidence, linkKey, inferLanguage } from './answer-data';
import { answerSources, evidenceHint, Sources } from './Sources';
import { RunReport } from './RunReport';
import './rich.css';

const MathView = lazy(() => import('./MathView'));
const MediaLinks = lazy(() => import('./MediaVisuals').then((m) => ({ default: m.RichMediaLinks })));
const Blocks = createContext<{
  original: Components;
  sources: ReturnType<typeof answerSources>;
  evidence: ReturnType<typeof sourceEvidence>;
}>({
  original: {},
  sources: new Map(),
  evidence: new Map(),
});

const Pre: NonNullable<Components['pre']> = (props) => {
  const child = Children.toArray(props.children)[0];
  if (
    !isValidElement<{ className?: string; children?: ReactNode; node?: { data?: { meta?: unknown } } }>(child)
  )
    return <InteractiveAnswerPre {...props} />;
  const source = String(child.props.children ?? '').replace(/\n$/, '');
  const cls = child.props.className || '';
  const language = cls.match(/\blanguage-([\w+#.-]+)/)?.[1]?.toLowerCase() || inferLanguage(source);
  if (['math', 'latex', 'tex'].includes(language))
    return (
      <Suspense fallback={<code>{source}</code>}>
        <MathView block source={source} />
      </Suspense>
    );
  if ((language === 'deskmate' && parseInteractiveAnswer(source)) || !source.trim() || source.length > 160000)
    return <InteractiveAnswerPre {...props} />;
  const name = String(child.props.node?.data?.meta || '').match(/^artifact=([\w.-]{1,70})$/)?.[1] || '';
  return (
    <AnswerFallback source={source}>
      <Artifact
        source={source}
        language={language}
        name={name}
        offset={props.node?.position?.start.offset || 0}
      />
    </AnswerFallback>
  );
};

const Code: NonNullable<Components['code']> = ({ node, ...props }) => {
  const Component = useContext(Blocks).original.code;
  const text = String(props.children ?? '');
  if (props.className?.includes('math-inline')) {
    if (/^\d+[\s,]+[A-Za-z]+\s/.test(text)) return <>{'$' + text + '$'}</>;
    return (
      <Suspense fallback={<code>{text}</code>}>
        <MathView block={false} source={text} />
      </Suspense>
    );
  }
  return Component ? <Component {...props} /> : <code {...props} />;
};
const Link: NonNullable<Components['a']> = ({ node, ...props }) => {
  const { original, sources, evidence } = useContext(Blocks);
  const Component = original.a || 'a';
  const url = linkKey(props.href || '');
  const item = url && sources.get(url);
  const receipt = url ? evidence.get(url) : undefined;
  if (!item) return <Component {...props} />;
  return (
    <Component {...props} title={evidenceHint(item, receipt)}>
      {props.children}
      {String(props.children) !== String(item.n) && (
        <sup className="ml-0.5 text-[10px] text-primary">[{item.n}]</sup>
      )}
    </Component>
  );
};

// Group long answers at real Markdown headings. Never parse markup from raw HTML.
type Node = {
  type: string;
  position?: { start?: { offset?: number } };
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};
function sections() {
  return (tree: Node) => {
    const nodes = tree.children || [];
    const heading = nodes.filter((n) => /^h[1-4]$/.test(n.tagName || ''));
    const level = ['h1', 'h2', 'h3', 'h4'].find((l) => heading.filter((n) => n.tagName === l).length >= 2);
    if (!level) return;
    const result: Node[] = [];
    let section: Node | undefined;
    for (const node of nodes) {
      if (node.tagName === level) {
        section = {
          type: 'element',
          tagName: 'details',
          position: node.position,
          properties: { className: ['ra-section'], open: true },
          children: [{ type: 'element', tagName: 'summary', properties: {}, children: [node] }],
        };
        result.push(section);
      } else {
        if (node.tagName && /^h[1-4]$/.test(node.tagName) && node.tagName < level) section = undefined;
        (section?.children || result).push(node);
      }
    }
    tree.children = result;
  };
}

function Section({ children, node }: { children?: ReactNode; node?: Node }) {
  const { session, incognito } = useRichAnswer();
  const id = useContext(AnswerScope);
  const items = Children.toArray(children);
  const container = useRef<HTMLDetailsElement>(null);
  const offset = node?.position?.start?.offset;
  const key = 'odm:section:' + session + ':' + id + ':' + offset;
  const [open, set] = useState(() => {
    try {
      return incognito || offset === undefined || sessionStorage.getItem(key) !== '0';
    } catch {
      return true;
    }
  });
  return (
    <details
      ref={container}
      className="ra-section"
      open={open}
      onToggle={(e) => {
        set(e.currentTarget.open);
        if (!incognito && offset !== undefined)
          try {
            sessionStorage.setItem(key, e.currentTarget.open ? '1' : '0');
          } catch {
            /* no storage */
          }
      }}
    >
      {items[0]}
      <div className="ra-section-body">{items.slice(1)}</div>
      <button
        className="ra-btn not-prose"
        onClick={() =>
          void navigator.clipboard.writeText(
            container.current?.querySelector<HTMLElement>('.ra-section-body')?.innerText || ''
          )
        }
      >
        Copy section
      </button>
    </details>
  );
}
function sectionLabels(raw: string) {
  const headings =
    raw.replace(/^(?:\x60{3}|~{3})[\s\S]*?^(?:\x60{3}|~{3})/gm, '').match(/^#{1,4} .+$/gm) || [];
  for (let i = 1; i <= 4; i++) {
    const labels = headings.filter((h) => h.startsWith('#'.repeat(i) + ' '));
    if (labels.length >= 2) return labels.map((h) => h.slice(i + 1, 90));
  }
  return [];
}
// Execution wraps its thumbnails in existing image-preview buttons. Reuse those
// controls instead of placing a second button inside the first.
export function AnswerImage({
  node: _,
  inButton = false,
  ...props
}: ComponentProps<'img'> & { node?: unknown; inButton?: boolean }) {
  const { incognito } = useRichAnswer();
  const [allowed, allow] = useState<string>();
  const src = props.src?.trim();
  if (!src) return null;
  if (incognito && !/^(data:image\/|blob:)/i.test(src) && allowed !== src) {
    if (inButton) return props.alt ? <span className="p-1 text-xs">Load {props.alt}</span> : null;
    const url = linkKey(src);
    if (!url) return <span>{props.alt || 'Image'}</span>;
    return (
      <button type="button" className="ra-btn" onClick={() => allow(src)}>
        Load image from {new URL(url).host}
      </button>
    );
  }
  return <img {...props} referrerPolicy="no-referrer" />;
}
const blank: Components = {};
export function RichMarkdown({
  children,
  components = blank,
  streaming = false,
}: {
  children: string;
  components?: Components;
  streaming?: boolean;
}) {
  const ctx = useRichAnswer();
  const id = useContext(AnswerScope);
  const area = useRef<HTMLDivElement>(null);
  const plain = ctx.display === 'text';
  const sources = useMemo(
    () => (!plain && !streaming && children.includes('http') ? answerSources(children) : new Map()),
    [children, plain, streaming]
  );
  const evidence = useMemo(
    () => (sources.size ? sourceEvidence(ctx.messages, id) : new Map()),
    [sources, ctx.messages, id]
  );
  const bindings = useMemo(
    () =>
      ({
        img: AnswerImage,
        ...components,
        pre: Pre,
        code: Code,
        a: Link,
        table: RichTable,
        details: Section,
      }) satisfies Components,
    [components]
  );
  const content = useMemo(() => {
    if (
      /^\s*(<html\b|<!doctype html|<svg\b)/i.test(children) &&
      /<\/(?:html|svg)>\s*$/i.test(children) &&
      !children.includes('~~~')
    )
      return '~~~' + inferLanguage(children) + '\n' + children + '\n~~~';
    // Preserve backslashes in code and inline literals.
    return children
      .split(/(^(?:\`\`\`|~~~)[\s\S]*?^(?:\`\`\`|~~~)|\`[^\`\n]*\`)/gm)
      .map((part, i) =>
        i % 2
          ? part
          : part
              .replace(/\\\[([\s\S]*?)\\\]/g, (_, s) => '\n$$\n' + s + '\n$$\n')
              .replace(/\\\((.+?)\\\)/g, (_, s) => '$' + s + '$')
      )
      .join('');
  }, [children]);
  const fold = children.length > 600 && (children.match(/^#{1,4} /gm)?.length || 0) > 1;
  // Build status polling and typing in the composer must not reparse unchanged Markdown.
  const body = useMemo(
    () =>
      plain || streaming ? null : (
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={fold ? [sections] : []}
          components={bindings}
        >
          {content}
        </ReactMarkdown>
      ),
    [plain, streaming, fold, bindings, content]
  );
  if (plain || streaming) {
    const { pre: _, ...defaults } = components;
    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ img: AnswerImage, ...(plain ? defaults : components) }}
      >
        {children}
      </ReactMarkdown>
    );
  }
  const toggle = (open: boolean) =>
    area.current?.querySelectorAll<HTMLDetailsElement>('details.ra-section').forEach((el) => {
      el.open = open;
    });
  return (
    <AnswerFallback source={children}>
      <RichContext.Provider
        value={{ ...ctx, save: ctx.saveSelection ? (text) => ctx.saveSelection?.(id, text) : undefined }}
      >
        <Blocks.Provider value={{ original: components, sources, evidence }}>
          <Selection>
            <div ref={area} className="ra-answer min-w-0">
              {fold && (
                <div className="ra-outline not-prose mb-1 flex justify-end gap-1">
                  <select
                    aria-label="Jump to answer section"
                    className="mr-auto min-w-0 max-w-[36%] rounded border bg-background px-1 text-xs"
                    value=""
                    onChange={(event) => {
                      const target =
                        area.current?.querySelectorAll<HTMLDetailsElement>('details.ra-section')[
                          Number(event.target.value)
                        ];
                      if (target) {
                        target.open = true;
                        target.scrollIntoView({ block: 'start' });
                      }
                    }}
                  >
                    <option value="" disabled>
                      Jump to…
                    </option>
                    {sectionLabels(children).map((label, i) => (
                      <option key={i} value={i}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <button className="ra-btn" onClick={() => toggle(false)}>
                    Collapse all
                  </button>
                  <button className="ra-btn" onClick={() => toggle(true)}>
                    Expand all
                  </button>
                </div>
              )}
              {body}
            </div>
          </Selection>
          <Suspense fallback={null}>
            <MediaLinks content={children} messageId={id} />
          </Suspense>
          {!!sources.size && <Sources sources={sources} evidence={evidence} />}
          <RunReport id={id} />
        </Blocks.Provider>
      </RichContext.Provider>
    </AnswerFallback>
  );
}
