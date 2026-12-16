import { tooltipSurface } from './tooltip';
import { useEffect, useId } from 'react';

// Use one listener for changing message lists, disabled controls and portalled menus.
// Only suppress the browser's title while its owner is active.
export function TitleTooltips() {
  const id = useId();
  useEffect(() => {
    const tip = document.createElement('div');
    tip.id = id;
    tip.setAttribute('role', 'tooltip');
    tip.className = tooltipSurface + ' pointer-events-none fixed z-[90]';
    let owner: HTMLElement | null = null;
    let title = '';
    let timer: number | undefined;
    let suppressed = false;
    let cleanupTimer: number | undefined;

    function hide() {
      window.clearTimeout(timer);
      window.clearInterval(cleanupTimer);
      tip.remove();
      tip.textContent = '';
      if (!owner) return;
      const ids = owner.getAttribute('aria-describedby')?.split(/\s+/);
      if (ids?.includes(id)) {
        const rest = ids.filter(value => value !== id).join(' ');
        if (rest) owner.setAttribute('aria-describedby', rest);
        else owner.removeAttribute('aria-describedby');
      }
    }

    function release() {
      observer.disconnect();
      hide();
      if (owner?.getAttribute('title') === '') owner.title = title;
      owner = null;
      title = '';
    }

    function show() {
      if (!owner?.isConnected) return release();
      if (suppressed || !title.trim()) return;
      tip.textContent = title;
      document.body.appendChild(tip);
      // A streaming row can disappear without a pointerout event.
      cleanupTimer = window.setInterval(() => {
        if (!owner?.isConnected) release();
      }, 250);
      const rect = owner.getBoundingClientRect();
      const left = rect.left + (rect.width - tip.offsetWidth) / 2;
      const above = rect.top - tip.offsetHeight - 8;
      tip.style.left = Math.max(12, Math.min(left, window.innerWidth - tip.offsetWidth - 12)) + 'px';
      tip.style.top = Math.max(12, above >= 12 ? above :
        Math.min(rect.bottom + 8, window.innerHeight - tip.offsetHeight - 12)) + 'px';
      const description = owner.getAttribute('aria-describedby');
      owner.setAttribute('aria-describedby', description ? description + ' ' + id : id);
    }

    // React can change a label under a stationary pointer (for example Run to Stop).
    const observer = new MutationObserver(() => {
      if (!owner) return;
      const value = owner.getAttribute('title');
      if (value === null) return release();
      if (!value) return;
      title = value;
      owner.title = '';
      if (tip.isConnected) { hide(); show(); }
    });

    function enter(event: Event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (event.type === 'focusin' && !target.matches(':focus-visible')) return;
      const next = target.closest('[title]');
      const rich = !!target.closest('[data-app-tooltip-trigger]');
      if (next === owner && rich === suppressed) return;
      release();
      if (!(next instanceof HTMLElement) || !next.title || next.matches('iframe,webview')) return;
      owner = next;
      suppressed = rich;
      title = owner.title;
      owner.title = '';
      observer.observe(owner, { attributes: true, attributeFilter: ['title'] });
      if (!rich) timer = window.setTimeout(show, 250);
    }

    function leave(event: MouseEvent | FocusEvent) {
      if (!owner || !(event.target instanceof Node) || !owner.contains(event.target)) return;
      if (event.relatedTarget instanceof Node && owner.contains(event.relatedTarget)) return;
      release();
    }

    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') hide();
    }

    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener('pointerover', enter, options);
    document.addEventListener('pointerout', leave, options);
    document.addEventListener('focusin', enter, options);
    document.addEventListener('focusout', leave, options);
    document.addEventListener('keydown', key, options);
    document.addEventListener('pointerdown', hide, options);
    window.addEventListener('scroll', hide, options);
    window.addEventListener('resize', hide, options);
    window.addEventListener('blur', release, { signal: controller.signal });
    return () => { controller.abort(); release(); };
  }, [id]);
  return null;
}
