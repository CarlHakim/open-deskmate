import { useEffect, useRef, useState, type TouchEvent } from 'react';
import {
  Activity,
  BookOpen,
  FlaskConical,
  FolderOpen,
  GitBranch,
  Inbox,
  MessageSquare,
  Plus,
  Search,
  Settings,
  StretchHorizontal,
  PanelLeftClose,
} from 'lucide-react';
import type { Panel, View } from './web-state';
import type { BuildLayout, Destination } from './build-layout';

type RailProps = {
  layout: BuildLayout;
  go: (page: Destination, path?: string) => void;
  open: (target?: Panel, requested?: View) => void;
  count: number;
  start: () => void;
  visible: boolean;
  drawer: boolean;
  toggle: () => void;
};
export function BuildRail({ layout: l, go, open, count, start, visible, drawer, toggle }: RailProps) {
  return (
    <nav className="od-rail" aria-label="Build navigation">
      <button className="od-icon od-add-task" aria-label="Start another Build task" onClick={start}>
        <Plus />
      </button>
      <button
        className="od-icon"
        aria-label={drawer ? 'Collapse conversations' : 'Show conversations'}
        aria-pressed={drawer}
        onClick={toggle}
      >
        {drawer ? <PanelLeftClose /> : <MessageSquare />}
      </button>
      <button
        className="od-icon"
        aria-label="Project explorer"
        aria-pressed={visible && l.explorer && !l.tablet}
        onClick={() => (visible && l.files && !l.tablet ? l.showExplorer(!l.explorer) : go('files'))}
      >
        <FolderOpen />
      </button>
      <button className="od-icon" aria-label="Search conversations" onClick={() => open('history')}>
        <Search />
      </button>
      <button className="od-icon" aria-label="Review repository" onClick={() => go('git')}>
        <GitBranch />
      </button>
      <button className="od-icon" aria-label="Build activity" onClick={() => open('activity')}>
        <Activity />
      </button>
      <button className="od-icon" aria-label="Open prompt library" onClick={() => open('library')}>
        <BookOpen />
      </button>
      <button className="od-icon" aria-label="Open Harness Lab" onClick={() => go('lab')}>
        <FlaskConical />
      </button>
      <button
        className="od-icon"
        aria-label={count ? 'Inbox · ' + count + ' awaiting a reply or approval' : 'Inbox'}
        onClick={() => open('inbox')}
      >
        <Inbox />
        {count > 0 && <b>{count}</b>}
      </button>
      <div className="od-rail-space" />
      <button className="od-icon" aria-label="Compact layout" aria-pressed={l.compact} onClick={l.toggleDensity}>
        <StretchHorizontal />
      </button>
      <button className="od-icon" aria-label="Workspace settings" onClick={() => open('settings')}>
        <Settings />
      </button>
    </nav>
  );
}

// A system title cannot be styled. Capture the existing action label so
// keyboard users, hover users and custom controls share one short hint.
export function BuildHints() {
  const [tip, show] = useState<{ name: string; left: number; top: number; above: boolean }>();
  useEffect(() => {
    let timer = 0;
    let current: HTMLElement | undefined;
    let title = '';
    const clear = () => {
      window.clearTimeout(timer);
      if (current && title && !current.hasAttribute('title')) current.title = title;
      current = undefined;
      title = '';
      show(undefined);
    };
    const enter = (e: Event) => {
      const target =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('.od-build button, .od-build [role=separator]')
          : null;
      if (!target || target === current || target.closest('.ra-frame,.cm-editor,dialog')) return;
      if (typeof PointerEvent !== 'undefined' && e instanceof PointerEvent && e.pointerType === 'touch') return;
      clear();
      title = target.getAttribute('title') || '';
      const name = title || target.getAttribute('aria-label');
      if (!name || (!title && target.textContent?.trim() === name)) return;
      current = target;
      if (title) target.removeAttribute('title');
      timer = window.setTimeout(() => {
        if (!target.isConnected) return clear();
        const box = target.getBoundingClientRect();
        show({
          name,
          left: Math.max(120, Math.min(innerWidth - 120, box.left + box.width / 2)),
          top: box.bottom > innerHeight - 70 ? box.top - 7 : box.bottom + 7,
          above: box.bottom > innerHeight - 70,
        });
      }, 420);
    };
    const leave = (e: Event) => {
      if (!current) return;
      const related = (e as MouseEvent).relatedTarget;
      if (related instanceof Node && current.contains(related)) return;
      clear();
    };
    document.addEventListener('pointerover', enter);
    document.addEventListener('pointerout', leave);
    document.addEventListener('focusin', enter);
    document.addEventListener('focusout', leave);
    document.addEventListener('pointerdown', clear, true);
    document.addEventListener('keydown', clear, true);
    document.addEventListener('scroll', clear, true);
    return () => {
      clear();
      document.removeEventListener('pointerover', enter);
      document.removeEventListener('pointerout', leave);
      document.removeEventListener('focusin', enter);
      document.removeEventListener('focusout', leave);
      document.removeEventListener('pointerdown', clear, true);
      document.removeEventListener('keydown', clear, true);
      document.removeEventListener('scroll', clear, true);
    };
  }, []);
  return tip ? (
    <div
      className="od-build-hint"
      style={{ left: tip.left, top: tip.top, transform: tip.above ? 'translate(-50%,-100%)' : 'translateX(-50%)' }}
      role="tooltip"
    >
      {tip.name}
    </div>
  ) : null;
}

export function usePaneSwipe(
  enabled: boolean,
  layout: BuildLayout,
  views: Destination[],
  go: (page: Destination) => void,
  chat: () => void
) {
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  return {
    onTouchStart: (e: TouchEvent) => {
      start.current = undefined;
      if (!enabled || e.touches.length !== 1 || !(e.target instanceof Element)) return;
      if (
        e.target.closest(
          'button,input,textarea,pre,select,iframe,canvas,video,a,.cm-editor,.od-tabs,.od-pv-interactive,.ra-frame,[contenteditable],[role=separator]'
        )
      )
        return;
      for (let n: Element | null = e.target; n && n !== e.currentTarget; n = n.parentElement)
        if (n.scrollWidth > n.clientWidth + 3 && /(auto|scroll)/.test(getComputedStyle(n).overflowX)) return;
      const t = e.touches[0];
      if (t.clientX > 24 && t.clientX < innerWidth - 24) start.current = { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (e: TouchEvent) => {
      const origin = start.current;
      start.current = undefined;
      if (
        !enabled ||
        !origin ||
        e.changedTouches.length !== 1 ||
        e.touches.length ||
        window.getSelection()?.toString()
      )
        return;
      const t = e.changedTouches[0];
      const dx = t.clientX - origin.x;
      if (Math.abs(dx) < 76 || Math.abs(dx) < Math.abs(t.clientY - origin.y) * 2) return;
      const index = layout.visible ? views.indexOf(layout.target) : -1;
      const next = index + (dx > 0 ? -1 : 1);
      if (next === -1) chat();
      else if (views[next]) go(views[next]);
    },
    onTouchCancel: () => {
      start.current = undefined;
    },
  };
}
