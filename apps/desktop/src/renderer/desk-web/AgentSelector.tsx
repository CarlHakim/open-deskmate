import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import type { WebCall } from './api';
import type { Catalog } from './web-state';
import './agent-selector.css';

type Props = {
  agents: Catalog['agents'];
  agentId: string;
  select: (id: string) => void;
  disabled: boolean;
  call: WebCall;
};

type Agent = Props['agents'][number];
type AvatarIcon = typeof import('@/components/layout/AgentAvatarPicker').AgentAvatarIcon;
const raster = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const photoKey = (agent: Agent) => agent.id + ':' + agent.avatarImageId;

// Share the selected portrait between the button and the list, including
// in-flight requests. Nothing is written to browser storage.
function usePortraits(call: WebCall, agents: Agent[], current: Agent | undefined, open: boolean) {
  const cache = useMemo(() => new Map<string, Promise<string>>(), [call]);
  useEffect(() => {
    const keep = new Set((open ? agents : current ? [current] : []).map(photoKey));
    for (const key of cache.keys()) if (!keep.has(key)) cache.delete(key);
  }, [agents, current, open, cache]);
  return useCallback(
    (agent: Agent) => {
      const key = photoKey(agent);
      const existing = cache.get(key);
      if (existing) return existing;
      const request = call<string>('agent.avatar', { agentId: agent.id, avatarImageId: agent.avatarImageId }).then(
        (data) => (typeof data === 'string' && data.length <= 1_000_000 && raster.test(data) ? data : ''),
        () => ''
      );
      cache.set(key, request);
      return request;
    },
    [call, cache]
  );
}

function Avatar({ agent, load, defer }: { agent?: Agent; load: ReturnType<typeof usePortraits>; defer?: boolean }) {
  const { avatarColor, avatarImageId } = agent ?? {};
  const avatar = agent ? agent.avatar || 'Person' : undefined;
  const host = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<string>();
  const [Icon, setIcon] = useState<AvatarIcon>();
  const [broken, setBroken] = useState(false);
  const pending = !!avatarImageId && photo === undefined;

  useEffect(() => {
    if (!avatarImageId || !agent) return;
    let active = true;
    const show = () => {
      if (active)
        void load(agent).then((src) => {
          if (active) setPhoto(src);
        });
    };
    // A long list should not fetch every uploaded portrait on a phone.
    let observer: IntersectionObserver | undefined;
    if (defer && host.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting) return;
          observer?.disconnect();
          show();
        },
        { root: host.current.closest('[role="listbox"]'), rootMargin: '64px' }
      );
      observer.observe(host.current);
    } else show();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [agent, avatarImageId, defer, load]);

  // Loading a portrait should not also download the desktop icon library or
  // the agent's previous gallery character. Keep the initial if offline.
  useEffect(() => {
    if (!avatar || pending || photo) return;
    let active = true;
    void import('@/components/layout/AgentAvatarPicker').then(
      ({ AgentAvatarIcon }) => {
        if (active) setIcon(() => AgentAvatarIcon);
      },
      () => {}
    );
    return () => {
      active = false;
    };
  }, [avatar, pending, photo]);

  const tint = avatarColor && /^#[\da-f]{6}$/i.test(avatarColor) ? avatarColor + '22' : undefined;
  return (
    <span
      ref={host}
      className="od-avatar"
      aria-hidden="true"
      style={{ backgroundColor: tint }}
      onErrorCapture={() => (photo ? setPhoto('') : setBroken(true))}
    >
      {photo ? (
        <img src={photo} alt="" />
      ) : Icon && avatar && !broken ? (
        <Icon avatar={avatar} color={avatarColor} />
      ) : (
        Array.from(agent?.name.trim() || 'Agent')[0]
      )}
    </span>
  );
}

export function AgentSelector({ agents, agentId, select, disabled, call }: Props) {
  const agent = agents.find((item) => item.id === agentId);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [highlight, setHighlight] = useState<string>();
  const locked = disabled || agents.length === 0;
  const index = agents.findIndex((item) => item.id === highlight);
  const open = !locked && index >= 0;
  const load = usePortraits(call, agents, agent, open);
  const search = useRef({ text: '', time: 0 });
  const close = useCallback(() => {
    search.current.text = '';
    setHighlight(undefined);
  }, []);

  useEffect(() => {
    if (!open) close();
  }, [open, close]);

  useLayoutEffect(() => {
    const button = trigger.current;
    const list = menu.current;
    if (!open || !button || !list) return;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = button.getBoundingClientRect();
      const left = viewport?.offsetLeft || 0;
      const right = left + (viewport?.width || window.innerWidth);
      const bottom = (viewport?.offsetTop || 0) + (viewport?.height || window.innerHeight);
      const width = Math.min(right - left - 16, Math.max(rect.width, 260));
      list.style.width = width + 'px';
      list.style.left = Math.max(left + 8, Math.min(rect.left, right - width - 8)) + 'px';
      list.style.top = rect.bottom + 5 + 'px';
      list.style.maxHeight = Math.min(380, Math.max(0, bottom - rect.bottom - 13)) + 'px';
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!button.contains(target) && !list.contains(target)) close();
    };
    position();
    window.addEventListener('resize', position);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    window.addEventListener('blur', close);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      window.removeEventListener('resize', position);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
      window.removeEventListener('blur', close);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open, close]);

  useLayoutEffect(() => {
    if (open) menu.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index, open]);

  function choose(id: string) {
    close();
    trigger.current?.focus({ preventScroll: true });
    if (!locked && id !== agentId) select(id);
  }
  function keyboard(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.ctrlKey || event.metaKey || locked || event.nativeEvent.isComposing) return;
    const key = event.key;
    if (key === 'Tab') {
      close();
      return;
    }
    if (key === 'Escape' && !open) return;
    if (key === 'Escape' || (key === 'ArrowUp' && event.altKey)) close();
    else if (key === 'Enter' || key === ' ') {
      if (open) choose(agents[index].id);
      else setHighlight(agent?.id || agents[0].id);
    } else if (key === 'Home') setHighlight(agents[0].id);
    else if (key === 'End') setHighlight(agents[agents.length - 1].id);
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const next = Math.max(0, Math.min(agents.length - 1, index + (key === 'ArrowDown' ? 1 : -1)));
      setHighlight(open ? agents[next].id : agent?.id || agents[0].id);
    } else if (!event.altKey && key.length === 1) {
      const now = Date.now();
      const letter = key.toLocaleLowerCase();
      const previous = now - search.current.time < 700 ? search.current.text : '';
      const text = previous === letter ? letter : previous + letter;
      search.current = { text, time: now };
      const start = text.length === 1 ? index + 1 : Math.max(0, index);
      const match = [...agents.slice(start), ...agents.slice(0, start)].find((item) =>
        item.name.toLocaleLowerCase().startsWith(text)
      );
      if (match) setHighlight(match.id);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const portrait = (item?: Agent) => (
    <Avatar
      key={JSON.stringify([item?.id, item?.avatarImageId, item?.avatar])}
      agent={item}
      load={load}
      defer={item?.id !== agentId}
    />
  );
  return (
    <div className="od-picker">
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label="Select agent"
        aria-describedby={listId + '-name'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? listId + '-' + index : undefined}
        value={agentId}
        disabled={locked}
        onKeyDown={keyboard}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          if (open) close();
          else setHighlight(agent?.id || agents[0].id);
        }}
      >
        {portrait(agent)}
        <span id={listId + '-name'}>{agent?.name || 'Agent'}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div ref={menu} id={listId} role="listbox" aria-label="Agents" className="od-agent-list">
            {agents.map((item, i) => (
              <div
                key={item.id}
                role="option"
                id={listId + '-' + i}
                aria-selected={item.id === agentId}
                data-active={index === i}
                onMouseDown={(event) => event.preventDefault()}
                onPointerMove={(event) => {
                  if (event.pointerType === 'mouse') setHighlight(item.id);
                }}
                onClick={() => choose(item.id)}
              >
                {portrait(item)}
                <span>{item.name}</span>
                {item.id === agentId && <Check size={16} aria-hidden="true" />}
              </div>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
