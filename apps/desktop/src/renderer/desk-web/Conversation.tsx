import { Fragment, lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Bot,
  Clipboard,
  Download,
  Ellipsis,
  Hammer,
  MessageCirclePlus,
  ThumbsUp,
} from 'lucide-react';
import type { TaskMessage } from '@accomplish/shared';
import { AnswerScope } from '@/components/chat/InteractiveAnswer';
import { GuidanceContext } from '@/components/chat/GuidanceChoices';
import { RichMarkdown } from '@/components/chat/rich/RichMarkdown';
import { mediaSource } from '@/components/chat/rich/media/sources';
import { RichContext, type Display } from '@/components/chat/rich/context';
import { makeAnswerFollowUp, makeReusableApproach } from '@/components/chat/AnswerActions';
import type { ChatPostcardActionPayload } from '@/components/chat/ChatPostcardDialog';
import { normalizeMarkdownTables } from '@/lib/markdown-tables';
import { bindAnswers, takeSelected } from './answer-adapter';
import { registerPromptAttachmentTarget } from '@/lib/prompt-insertion';
import { useUsageProjectStore } from '@/stores/usageProjectStore';
import {
  type Chat,
  type Handoff,
  type Catalog,
  type View,
  download,
  errorText,
  important,
  label,
  time,
} from './web-state';
import type { WebCall } from './api';
import { Modal } from './Controls';
import { Delivery } from './Delivery';
import { BuildSummary, EarlierEdits, pastEditCounts, type OperatorLinks } from './WebOperator';
import { assistantResult, postcardPrompt, type AssistantDraft } from './assistance';

const Postcard = lazy(() => import('@/components/chat/ChatPostcardDialog'));
interface Props extends OperatorLinks {
  review?: AssistantDraft;
  canSend?: boolean;
  task: Chat;
  agent: string;
  running: boolean;
  call: WebCall;
  catalog: Catalog;
  canWrite: boolean;
  canBuild: boolean;
  canUpload: boolean;
  canSave: boolean;
  canSkill: boolean;
  lowData: boolean;
  display: Display;
  activity: string;
  board: string;
  draft: (prompt: string) => void;
  handoff: (item: Handoff) => void;
  useTool: (view: View) => void;
  upload: (files: File[]) => void;
  note: (value: string) => void;
  fail: (value: string) => void;
  earlier: () => void;
  loading: boolean;
  offset: number;
  refresh: () => void;
}

function exportCard({ draft, template }: ChatPostcardActionPayload) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 760;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('This browser cannot create a postcard.');
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, '#101925');
  gradient.addColorStop(1, '#143c40');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#7ce4d1';
  ctx.fillRect(68, 61, 38, 4);
  ctx.font = 'bold 20px system-ui';
  ctx.fillText(draft.eyebrow || template.label, 130, 70, 990);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 48px system-ui';
  ctx.fillText(draft.title, 68, 152, 1064);
  ctx.fillStyle = '#95ddd7';
  ctx.font = '24px system-ui';
  ctx.fillText(draft.subtitle, 68, 204, 1064);
  ctx.fillStyle = '#e9f2f3';
  ctx.font = '26px system-ui';
  let y = 266;
  const text = [draft.summary, ...draft.highlights.map((value) => '• ' + value)].join('\n');
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && ctx.measureText(line + ' ' + word).width > 1064) {
        ctx.fillText(line, 68, y, 1064);
        y += 38;
        line = '';
      }
      if (y > 615) break;
      line = line ? line + ' ' + word : word;
    }
    if (y > 615) break;
    ctx.fillText(line, 68, y, 1064);
    y += 38;
  }
  ctx.fillStyle = '#95ddd7';
  ctx.font = '20px system-ui';
  ctx.fillText(
    [draft.sourceLabel, draft.dateLabel, draft.footer].filter(Boolean).join('     ·     '),
    68,
    697,
    1064
  );
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error('Could not export the postcard.'))), 'image/png')
  );
}

type Attachments = NonNullable<TaskMessage['attachments']>;
function Media({
  message,
  gallery,
  low,
  call,
  taskId,
}: {
  message: TaskMessage;
  gallery: boolean;
  low: boolean;
  call: WebCall;
  taskId: string;
}) {
  const [opened, reveal] = useState<Attachments>();
  const [pending, wait] = useState(false);
  const [error, fail] = useState('');
  const files = message.attachments;
  if (!files?.length) return null;
  const missing = files.some((file) => file.data === '');
  const visible = low || missing ? opened : files;
  if (!visible)
    return (
      <>
        <button
          className="od-btn"
          disabled={pending}
          onClick={async () => {
            if (!missing) {
              reveal(files);
              return;
            }
            fail('');
            wait(true);
            try {
              const result = await call<Attachments>('media', { taskId, messageId: message.id });
              if (!result?.length || result.some((file) => !file.data))
                throw Error('Attachments unavailable. Please try again.');
              reveal(result);
            } catch (err) {
              fail(errorText(err));
            } finally {
              wait(false);
            }
          }}
        >
          {pending ? 'Loading attachments…' : 'Show attachments (' + files.length + ')'}
        </button>
        {error && <span role="alert">{error}</span>}
      </>
    );
  return (
    <>
      {visible.map((file, i) => {
        if (file.type === 'json') return <pre key={i}>{file.data}</pre>;
        // The shared answer gallery already presents native image attachments.
        // Raw screenshots, text-only answers and deferred downloads still need this viewer.
        if (
          gallery &&
          !opened &&
          file.type === 'image' &&
          i < 8 &&
          file.data.startsWith('data:') &&
          mediaSource(file.data, true)?.kind === 'embedded'
        )
          return null;
        const raster = /^data:image\/(png|jpe?g|webp|gif);base64,/i.exec(file.data);
        const src = raster ? file.data : 'data:image/png;base64,' + file.data;
        return (
          <a key={i} href={src} download={'image-' + (i + 1) + '.' + (raster?.[1].toLowerCase() || 'png')}>
            <img src={src} alt={file.label || 'Generated image'} loading="lazy" />
          </a>
        );
      })}
    </>
  );
}

const markdown = {
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) =>
    /^https?:\/\//i.test(href || '') ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
};
const Answer = memo(function Answer({
  message,
  low,
  streaming,
}: {
  message: TaskMessage;
  low: boolean;
  streaming: boolean;
}) {
  const [load, set] = useState(false);
  return (
    <div className="od-markdown">
      <RichMarkdown
        components={
          low && !load
            ? {
                ...markdown,
                img: () => (
                  <button className="od-btn" onClick={() => set(true)}>
                    Load images
                  </button>
                ),
              }
            : markdown
        }
        streaming={streaming}
      >
        {normalizeMarkdownTables(message.content)}
      </RichMarkdown>
    </div>
  );
});

export function Conversation(props: Props) {
  const {
    task,
    running,
    agent,
    call,
    canWrite,
    canBuild,
    canSave,
    catalog,
    canUpload,
    lowData,
    draft,
    note,
    fail,
  } = props;
  const [more, expand] = useState('');
  const [showAll, reveal] = useState(false);
  useEffect(() => reveal(false), [props.activity]);
  const [below, showBelow] = useState(false);
  const [card, setCard] = useState<TaskMessage>();
  const [outbound, send] = useState<TaskMessage>();
  const [save, edit] = useState<{
    id: string;
    kind: 'approach' | 'scrapbook' | 'skill';
    title: string;
    text: string;
  }>();
  const [saving, wait] = useState(false);
  const [saved, mark] = useState<string[]>(task.useful || []);
  const [updating, flag] = useState('');
  const [saveError, setError] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const before = useRef<{ height: number; offset: number } | undefined>(undefined);
  const mode = task.buildMode ? 'build' : 'chat';
  const incognito = task.privacyMode === 'incognito';
  const last = [...task.messages].reverse().find((m) => m.type === 'assistant');
  const visible =
    (showAll && props.activity !== 'never') ||
    props.activity === 'always' ||
    (running && props.activity === 'working')
      ? task.messages
      : task.messages.filter((m) => important(m, running));
  const excluded = task.messages.length - visible.length;
  const previous = useMemo(
    () => (task.buildMode ? pastEditCounts(task.messages) : undefined),
    [task.buildMode, task.messages]
  );
  const handler = useRef(props.upload);
  handler.current = props.upload;
  useEffect(() => bindAnswers({ call, upload: canUpload, boards: catalog.boards }), [call, canUpload]);
  useEffect(() => {
    const projects = (catalog.boards || []).map((board) => ({
      ...board,
      status: 'active' as const,
      trackingEnabled: false,
      createdAt: '',
      updatedAt: '',
    }));
    useUsageProjectStore.setState({
      projects,
      selectedBuildProjectId: props.board || null,
      selectedChatProjectId: props.board || null,
    });
    return () =>
      useUsageProjectStore.setState({
        projects: [],
        selectedBuildProjectId: null,
        selectedChatProjectId: null,
      });
  }, [catalog.boards, props.board]);
  useEffect(() => {
    if (!canUpload || !canWrite) return;
    return registerPromptAttachmentTarget({ mode, label: 'Web composer' }, (names) => {
      try {
        handler.current(takeSelected(names));
      } catch (error) {
        fail(errorText(error));
      }
    });
  }, [canUpload, canWrite, mode, fail]);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view) return;
    if (before.current && props.offset < before.current.offset) {
      view.scrollTop += view.scrollHeight - before.current.height;
      before.current = undefined;
    } else if (atBottom.current) view.scrollTop = view.scrollHeight;
  }, [task.messages, props.offset, showAll]);
  useEffect(() => {
    const view = viewport.current;
    if (!view || !view.firstElementChild || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) view.scrollTop = view.scrollHeight;
    });
    observer.observe(view.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const keep = (kind: 'approach' | 'scrapbook' | 'skill', id: string, value: string) => {
    setError('');
    edit({
      kind,
      id,
      title: label(task).slice(0, 98),
      text: kind === 'approach' ? makeReusableApproach(value, task.prompt) : value,
    });
  };
  async function submit() {
    if (!save || saving) return;
    wait(true);
    try {
      if (save.kind === 'approach') await call('savePrompt', { title: save.title, text: save.text });
      else {
        const result = await call<{ ok?: boolean }>('answer.save', {
          taskId: task.id,
          messageId: save.id,
          kind: save.kind,
          title: save.title,
          text: save.text,
          usageProjectId: props.board || undefined,
        });
        if (result.ok === false) throw Error('Skill generation did not finish. Check the original task on the PC.');
      }
      note('Saved on your PC.');
      edit(undefined);
      props.refresh();
    } catch (error) {
      setError(errorText(error));
    } finally {
      wait(false);
    }
  }
  async function useful(id: string) {
    if (updating) return;
    flag(id);
    try {
      const result = await call<{ useful: boolean }>('answer.save', {
        taskId: task.id,
        messageId: id,
        kind: 'useful',
      });
      mark((prev) => (result.useful ? [...new Set([...prev, id])] : prev.filter((value) => value !== id)));
    } catch (error) {
      fail(errorText(error));
    } finally {
      flag('');
    }
  }
  return (
    <div className="od-stream">
      <div
        className="od-scroll"
        ref={viewport}
        onScroll={(event) => {
          const el = event.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
          showBelow(!atBottom.current);
        }}
      >
        <div className="od-thread">
          {props.offset > 0 && (
            <button
              className="od-btn mx-auto"
              disabled={props.loading}
              onClick={() => {
                before.current = { height: viewport.current?.scrollHeight || 0, offset: props.offset };
                props.earlier();
              }}
            >
              <ArrowUp />
              {props.loading ? 'Loading…' : 'Load earlier messages'}
            </button>
          )}
          {(excluded > 0 || showAll) && props.activity !== 'never' && (
            <button className="od-quiet mx-auto" onClick={() => reveal(!showAll)}>
              {showAll ? 'Hide activity messages' : 'Show ' + excluded + ' activity messages'}
            </button>
          )}
          {props.offset === 0 && task.prompt && !task.messages.some((m) => m.type === 'user') && (
            <article className="od-msg mine">{task.prompt}</article>
          )}
          <GuidanceContext.Provider
            value={{ disabled: !canWrite || running, messageId: last?.id, onChoose: draft }}
          >
            {visible.map((message) => {
              const streaming = running && message === task.messages.at(-1);
              const media = message.attachments?.length ? (
                <Media
                  taskId={task.id}
                  call={call}
                  message={message}
                  low={lowData}
                  gallery={message.type === 'assistant' && !streaming && props.display !== 'text'}
                />
              ) : null;
              if (message.type === 'user') {
                const paths = previous?.get(message.id);
                return (
                  <Fragment key={message.id}>
                    {paths && <EarlierEdits paths={paths} showFile={props.showFile} />}
                    <article className="od-msg mine">
                      {message.content}
                      {media}
                    </article>
                  </Fragment>
                );
              }
              if (message.type !== 'assistant')
                return (
                  <details className="od-tool" key={message.id}>
                    <summary>
                      {message.toolName || message.type} <span>{message.content.slice(0, 92)}</span>
                    </summary>
                    <pre>{message.content}</pre>
                    {media}
                  </details>
                );
              const id = message.id;
              const suggestion: ReturnType<typeof assistantResult> =
                !incognito && !streaming ? assistantResult(message.content) : {};
              return (
                <article className="od-msg answer" key={id}>
                  <div className="od-msg-by">
                    <span className="od-avatar">{task.buildMode ? <Bot aria-hidden /> : agent.slice(0, 1)}</span>
                    {agent}
                    <time>{time(message.timestamp)}</time>
                  </div>
                  <RichContext.Provider
                    value={{
                      taskId: task.id,
                      session: task.id,
                      mode,
                      display: props.display,
                      messages: task.messages,
                      incognito,
                      draft: canWrite ? draft : undefined,
                      saveSelection: canSave ? (key, value) => keep('scrapbook', key, value) : undefined,
                      build: canBuild
                        ? async (item) =>
                            props.handoff(
                              typeof item === 'string'
                                ? {
                                    messageId: id,
                                    source: item,
                                    language: item.startsWith('Use this image as a design reference')
                                      ? 'image'
                                      : undefined,
                                  }
                                : { messageId: id, ...item }
                            )
                        : undefined,
                      outputs: task.result?.buildDeliverableChecks,
                      completed: !running,
                      budgetId: task.buildMode ? task.id : undefined,
                      review: task.buildMode ? (props.reviewFiles ?? (() => props.useTool('git'))) : undefined,
                      previewProject: task.buildMode ? () => props.useTool('preview') : undefined,
                      check: task.buildMode ? () => props.useTool('checks') : undefined,
                    }}
                  >
                    <AnswerScope.Provider value={id}>
                      <Answer message={message} low={lowData} streaming={streaming} />
                    </AnswerScope.Provider>
                  </RichContext.Provider>
                  {media}
                  {suggestion.postcard && (
                    <button className="od-btn" onClick={() => setCard(message)}>
                      Review suggested postcard
                    </button>
                  )}
                  {suggestion.jobs?.map((job, i) => (
                    <details className="od-block" key={i}>
                      <summary>{job.title}</summary>
                      <p>{job.why}</p>
                      <p>{job.prompt}</p>
                      {props.review && (
                        <button className="od-btn" onClick={() => props.review?.(job.prompt)}>
                          Review suggested job
                        </button>
                      )}
                    </details>
                  ))}
                  {!streaming && (
                    <footer className="od-actions">
                      <button
                        className="od-quiet"
                        onClick={() =>
                          void navigator.clipboard
                            ?.writeText(message.content)
                            .then(() => note('Copied.'))
                            .catch(() => fail('Select and copy the text manually.'))
                        }
                        title="Copy answer"
                        aria-label="Copy answer"
                      >
                        <Clipboard />
                      </button>
                      {canSave && (
                        <button
                          className="od-quiet"
                          disabled={!!updating}
                          aria-pressed={saved.includes(id)}
                          title={task.buildMode ? 'Useful' : undefined}
                          aria-label={task.buildMode ? 'Useful' : undefined}
                          onClick={() => void useful(id)}
                        >
                          <ThumbsUp />
                          {!task.buildMode && 'Useful'}
                        </button>
                      )}
                      {canWrite && (
                        <button
                          className="od-quiet"
                          disabled={running}
                          title={task.buildMode ? 'Explain more' : undefined}
                          aria-label={task.buildMode ? 'Explain more' : undefined}
                          onClick={() => draft(makeAnswerFollowUp('explain', message.content, task.prompt))}
                        >
                          <MessageCirclePlus />
                          {!task.buildMode && 'Explain more'}
                        </button>
                      )}
                      <button
                        className="od-quiet"
                        aria-label="More answer actions"
                        title="More answer actions"
                        aria-expanded={more === id}
                        onClick={() => expand(more === id ? '' : id)}
                      >
                        <Ellipsis />
                      </button>
                    </footer>
                  )}
                  {more === id && (
                    <div className="od-row od-more" onClick={() => expand('')}>
                      {props.canSend && !incognito && task.status === 'completed' && (
                        <button className="od-btn" onClick={() => send(message)}>
                          Send via messaging
                        </button>
                      )}
                      {canWrite && (
                        <button
                          className="od-btn"
                          disabled={running}
                          onClick={() => draft(makeAnswerFollowUp('alternative', message.content, task.prompt))}
                        >
                          Try another direction
                        </button>
                      )}
                      {canSave && (
                        <>
                          <button className="od-btn" onClick={() => keep('approach', id, message.content)}>
                            <Bookmark />
                            Save this approach
                          </button>
                          <button className="od-btn" onClick={() => keep('scrapbook', id, message.content)}>
                            Save to Scrapbook
                          </button>
                          {props.canSkill && (
                            <button className="od-btn" onClick={() => keep('skill', id, message.content)}>
                              Save as skill
                            </button>
                          )}
                        </>
                      )}
                      <button className="od-btn" onClick={() => setCard(message)}>
                        Postcard
                      </button>
                      {props.review && !incognito && !suggestion.postcard && (
                        <button className="od-btn" onClick={() => props.review?.(postcardPrompt(message.content))}>
                          Ask agent for a postcard
                        </button>
                      )}
                      <button
                        className="od-btn"
                        onClick={() =>
                          download(new Blob([message.content], { type: 'text/markdown' }), 'answer.md')
                        }
                      >
                        <Download />
                        Markdown
                      </button>
                      {canBuild && (
                        <button className="od-btn" onClick={() => props.handoff({ messageId: id })}>
                          <Hammer />
                          Build this project
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </GuidanceContext.Provider>
          {task.buildMode && (
            <BuildSummary
              task={task}
              pending={props.pending}
              offset={props.offset}
              running={running}
              canWrite={canWrite}
              richAnswers={props.display !== 'text'}
              activityPanel={props.activityPanel}
              showFile={props.showFile}
              gitFiles={props.gitFiles}
              reviewFiles={props.reviewFiles}
              suggest={props.suggest}
              showChecks={() => props.useTool('checks')}
            />
          )}
          {running && (
            <div className="od-working" role="status">
              <span className="od-dot" />
              {task.status === 'waiting_permission' ? 'Waiting for your response' : agent + ' is working'}
            </div>
          )}
          {task.result?.error && !running && <div className="od-notice">{task.result.error}</div>}
        </div>
      </div>
      {below && (
        <button
          aria-label="Jump to latest message"
          className="od-icon od-jump"
          onClick={() => {
            if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
          }}
        >
          <ArrowDown />
        </button>
      )}
      {outbound && (
        <Delivery call={call} taskId={task.id} message={outbound} note={note} close={() => send(undefined)} />
      )}
      {save && (
        <Modal
          title={
            save.kind === 'approach'
              ? 'Save this approach'
              : save.kind === 'skill'
                ? 'Save as skill'
                : 'Save to Scrapbook'
          }
          close={() => edit(undefined)}
        >
          {save.kind === 'skill' ? (
            <p>
              This creates a reusable skill from the conversation on your PC. It may use model tokens. Review the
              conversation before continuing.
            </p>
          ) : (
            <>
              <label>
                Name
                <input
                  className="od-input"
                  value={save.title}
                  onChange={(event) => edit({ ...save, title: event.target.value })}
                />
              </label>
              <label>
                Content
                <textarea
                  rows={10}
                  className="od-input"
                  value={save.text}
                  onChange={(event) => edit({ ...save, text: event.target.value })}
                />
              </label>
            </>
          )}
          {saveError && <p role="alert">{saveError}</p>}
          <button
            className="od-btn primary"
            disabled={saving || !save.title.trim() || !save.text.trim()}
            onClick={() => void submit()}
          >
            Save on PC
          </button>
        </Modal>
      )}
      {card && (
        <Suspense fallback={<div role="status">Opening postcard…</div>}>
          <Postcard
            open
            onOpenChange={(open) => {
              if (!open) setCard(undefined);
            }}
            initialDraft={{
              title: label(task),
              summary: card.content.slice(0, 440),
              sourceLabel: agent,
              dateLabel: time(card.timestamp),
              ...(!incognito && assistantResult(card.content).postcard),
            }}
            onExportPng={async (payload) => download(await exportCard(payload), 'postcard.png')}
            onCopyPng={async (payload) =>
              navigator.clipboard.write([new ClipboardItem({ 'image/png': await exportCard(payload) })])
            }
          />
        </Suspense>
      )}
    </div>
  );
}
