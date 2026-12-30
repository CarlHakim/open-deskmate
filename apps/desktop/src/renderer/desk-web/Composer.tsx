import { useEffect, useRef, useState, type RefObject, type ReactNode } from 'react';
import { ArrowUp, BookOpen, Camera, ChevronDown, Mic, Paperclip, Plus, Square, X } from 'lucide-react';
import type { Draft, Prompt, Upload } from './web-state';
import { usePromptActions } from './PromptActions';

type Speech = {
  onresult: (event: { results: { transcript: string }[][] }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  abort: () => void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };

interface Props {
  input: RefObject<HTMLTextAreaElement | null>;
  text: string;
  set: (text: string) => void;
  busy: boolean;
  working: boolean;
  canWrite: boolean;
  canStop: boolean;
  canUpload: boolean;
  build: boolean;
  online: boolean;
  upload: (files: File[]) => void;
  files: Upload[];
  remove: (id: string) => void;
  conflict?: Draft;
  resolve: (other: boolean) => void;
  send: () => void;
  stop: () => void;
  library: () => void;
  prompts?: Prompt[];
  tools: ReactNode;
  disabled: boolean;
  fail: (message: string) => void;
  privateChat: boolean;
}

export function Composer(props: Props) {
  const { text, set, input, working, canStop, canWrite, build, online, busy, privateChat, canUpload } = props;
  const [more, expand] = useState(false);
  const [recording, listen] = useState(false);
  const [cameraHint, showCameraHint] = useState(false);
  const [compare, show] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const speech = useRef<Speech | undefined>(undefined);
  const current = useRef(text);
  current.current = text;
  const limit = working && build ? 32000 : 100000;
  const voice = window as SpeechWindow;
  const Recorder = voice.SpeechRecognition || voice.webkitSpeechRecognition;
  useEffect(
    () => () => {
      if (speech.current) {
        speech.current.onresult = speech.current.onerror = speech.current.onend = () => {};
        speech.current.abort();
      }
    },
    []
  );
  function dictate() {
    if (!Recorder) return;
    if (recording) {
      speech.current?.abort();
      listen(false);
      return;
    }
    if (
      !confirm(
        'Use browser dictation? Your browser may send audio to its speech service. Only the transcript is added to the draft.'
      )
    )
      return;
    try {
      const session = (speech.current = new Recorder());
      session.onresult = (event) =>
        set((current.current ? current.current + ' ' : '') + event.results[0][0].transcript);
      session.onerror = () =>
        props.fail('Microphone unavailable. Type instead or use your keyboard’s dictation button.');
      session.onend = () => listen(false);
      session.start();
      listen(true);
    } catch {
      props.fail('Dictation unavailable. Type your message instead.');
    }
  }
  function select(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    if (!canUpload || !online || busy) {
      props.fail('This file was not attached. Try again when reconnected and ready to upload.');
      return;
    }
    props.upload(files);
    showCameraHint(false);
    expand(false);
  }
  const locked = !canWrite || (working && !build);
  const actions = usePromptActions({
    build,
    prompts: props.prompts,
    text,
    disabled: !canWrite || busy || !!props.conflict,
    insert: (value) => {
      set(value);
      requestAnimationFrame(() => input.current?.focus());
    },
  });
  const valid =
    text.trim() &&
    text.length <= limit &&
    !busy &&
    online &&
    !locked &&
    !props.disabled &&
    !props.conflict &&
    !actions.active;
  return (
    <section
      className="od-compose"
      aria-label="Message composer"
      onPaste={(event) => {
        if (!canUpload || !event.clipboardData.files.length || busy) return;
        event.preventDefault();
        props.upload(Array.from(event.clipboardData.files));
      }}
      onDragOver={(event) => {
        if (canUpload) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!canUpload || busy || !event.dataTransfer.files.length) return;
        event.preventDefault();
        props.upload(Array.from(event.dataTransfer.files));
      }}
    >
      {props.conflict && (
        <div className="od-notice">
          <button className="od-quiet" onClick={() => show(!compare)}>
            Another device edited this draft. Review both <ChevronDown />
          </button>
          {compare && (
            <>
              <pre>{props.conflict.text || '(empty draft)'}</pre>
              <div className="od-row">
                <button className="od-btn" onClick={() => props.resolve(true)}>
                  Use other draft
                </button>
                <button className="od-btn" onClick={() => props.resolve(false)}>
                  Keep my draft
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {props.files.length > 0 && (
        <div className="od-row od-files">
          {props.files.map((file) => (
            <button key={file.id} className="od-btn" disabled={busy} onClick={() => props.remove(file.id)}>
              <Paperclip />
              {file.name}
              <X />
            </button>
          ))}
        </div>
      )}
      {text.length > limit && (
        <p role="alert">
          This {working ? 'correction' : 'prompt'} exceeds {limit.toLocaleString()} characters. Your draft is
          intact. Shorten it or attach a text file.
        </p>
      )}
      {actions.list}
      <form
        className="od-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) props.send();
        }}
      >
        {canWrite && (
          <button
            className="od-icon"
            aria-label="Add attachments and prompts"
            title="Attachments and prompts"
            type="button"
            aria-expanded={more}
            onClick={() => expand(!more)}
          >
            <Plus />
          </button>
        )}
        <textarea
          data-testid="web-composer"
          ref={input}
          value={text}
          rows={1}
          aria-label={build ? 'Build prompt' : 'Chat prompt'}
          aria-autocomplete="list"
          aria-controls={actions.controls}
          aria-activedescendant={actions.selected}
          readOnly={!canWrite || busy}
          autoComplete={privateChat ? 'off' : undefined}
          spellCheck={!privateChat}
          placeholder={
            !canWrite
              ? 'Viewing only on this device'
              : !online
                ? 'Offline · keep writing a draft…'
                : working && build
                  ? 'Correct this task…'
                  : working
                    ? 'Draft a follow-up…'
                    : build
                      ? 'Build or change…'
                      : privateChat
                        ? 'Message privately…'
                        : 'Message your agent…'
          }
          onChange={(event) => {
            actions.changed(event.target.value);
            set(event.target.value);
          }}
          onKeyDown={(event) => {
            if (actions.onKeyDown(event)) return;
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.shiftKey) return;
            if (!event.ctrlKey && !event.metaKey && window.matchMedia('(pointer: coarse)').matches) return;
            event.preventDefault();
            if (valid) props.send();
          }}
        />
        {!text && canWrite && !privateChat && Recorder && (
          <button
            className={'od-icon' + (recording ? ' live' : '')}
            type="button"
            title="Dictate message"
            aria-label="Dictate message"
            aria-pressed={recording}
            onClick={dictate}
          >
            <Mic />
          </button>
        )}
        {working && canStop && (
          <button type="button" className="od-btn danger" onClick={props.stop} disabled={busy || !online}>
            <Square />
            Stop
          </button>
        )}
        {canWrite && (!working || (build && text)) && (
          <button
            className="od-send"
            type="submit"
            disabled={!valid}
            title={working ? 'Send correction' : build ? 'Run' : 'Send'}
            aria-label={working ? 'Send correction' : build ? 'Run' : 'Send'}
          >
            <ArrowUp />
          </button>
        )}
      </form>
      {more && (
        <div className="od-row od-more">
          {canUpload && (
            <>
              <button className="od-btn" disabled={busy || !online} onClick={() => picker.current?.click()}>
                <Paperclip />
                Upload files
              </button>
              <button
                className="od-btn"
                disabled={busy || !online}
                onClick={() => {
                  // Browsers need not report a denied or cancelled capture.
                  // Keep the alternative visible when the picker returns.
                  showCameraHint(true);
                  camera.current?.click();
                }}
              >
                <Camera />
                Photo
              </button>
              {cameraHint && (
                <small role="status">No camera access? Choose Upload files to attach a saved photo.</small>
              )}
            </>
          )}
          <button
            className="od-btn"
            onClick={() => {
              props.library();
              expand(false);
            }}
          >
            <BookOpen />
            Prompts
          </button>
          <small>
            {text.length.toLocaleString()} / {limit.toLocaleString()} characters
          </small>
        </div>
      )}
      <input hidden aria-label="Select files to upload" ref={picker} type="file" multiple onChange={select} />
      <input
        hidden
        aria-label="Take a photo"
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={select}
      />
      <div className="od-composer-foot">
        {props.tools}
        {canWrite && actions.buttons}
      </div>
      {canWrite && actions.modal}
    </section>
  );
}
