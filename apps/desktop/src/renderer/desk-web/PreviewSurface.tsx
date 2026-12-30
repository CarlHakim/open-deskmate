import { useLayoutEffect, useRef } from 'react';

type Props = {
  src: string;
  enabled: boolean;
  width: number;
  height: number;
  interact: (kind: string, extra: Record<string, unknown>) => void;
  zoomed: boolean;
};

type Position = { clientX: number; clientY: number };
type Gesture = Position & { identifier: number; lastY: number; scrolling: boolean };

function point(box: DOMRect, position: Position) {
  if (!box.width || !box.height) return;
  const x = (position.clientX - box.left) / box.width;
  const y = (position.clientY - box.top) / box.height;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) return { x, y };
}

function scroll(interact: Props['interact'], at: { x: number; y: number }, delta: number) {
  if (delta && Number.isFinite(delta)) interact('scroll', { ...at, delta: Math.max(-1000, Math.min(1000, delta)) });
}

export function PreviewSurface({ src, enabled, width, height, interact, zoomed }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const send = useRef(interact);
  useLayoutEffect(() => {
    send.current = interact;
  }, [interact]);

  const gesture = useRef<Gesture | undefined>(undefined);
  const suppressClick = useRef(false);
  const cancel = () => {
    gesture.current = undefined;
    suppressClick.current = true;
  };
  const remoteScroll = enabled && !zoomed;
  useLayoutEffect(() => {
    if (gesture.current) cancel();
    const node = image.current;
    if (!node || !remoteScroll) return;
    // React delegates wheel events passively. Only cancel scrolling when the
    // pointer is over the fitted preview and we can send a vertical wheel.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const box = node.getBoundingClientRect();
      const at = point(box, event);
      if (!at) return;
      const unit = event.deltaMode === 2 ? height : event.deltaMode === 1 ? 16 : height / box.height;
      if (event.cancelable) event.preventDefault();
      scroll(send.current, at, event.deltaY * unit);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [enabled, remoteScroll, width, height]);

  return (
    <img
      ref={image}
      className="od-pv-interactive"
      src={src}
      width={width}
      height={height}
      alt="Isolated project preview"
      draggable={false}
      // Let the browser handle pinching and local panning. Reserve vertical
      // swipes on the fitted image without cancelling passive touch events.
      style={{ touchAction: remoteScroll ? 'pan-x pinch-zoom' : 'auto' }}
      onPointerDown={(event) => {
        if (event.pointerType !== 'touch') suppressClick.current = false;
      }}
      onTouchStart={(event) => {
        if (!enabled || event.touches.length !== 1) return cancel();
        const { clientX, clientY, identifier } = event.touches[0];
        gesture.current = { clientX, clientY, identifier, lastY: clientY, scrolling: false };
        suppressClick.current = false;
      }}
      onTouchMove={(event) => {
        const start = gesture.current;
        const touch = event.touches[0];
        if (!start || event.touches.length !== 1 || touch.identifier !== start.identifier) return cancel();
        if (!start.scrolling) {
          const dx = Math.abs(touch.clientX - start.clientX);
          const dy = Math.abs(touch.clientY - start.clientY);
          if (Math.max(dx, dy) < 5) return;
          if (!remoteScroll || dx > dy) return cancel();
          start.scrolling = true;
          suppressClick.current = true;
        }
        const box = event.currentTarget.getBoundingClientRect();
        const at = point(box, touch);
        const delta = start.lastY - touch.clientY;
        start.lastY = touch.clientY;
        if (at) scroll(interact, at, (delta * height) / box.height);
      }}
      onTouchCancel={cancel}
      onTouchEnd={(event) => {
        const start = gesture.current;
        const end = event.changedTouches[0];
        gesture.current = undefined;
        if (
          !start ||
          event.touches.length ||
          !end ||
          end.identifier !== start.identifier ||
          Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) >= 5
        ) {
          suppressClick.current = true;
        }
      }}
      onClick={(event) => {
        if (!enabled || suppressClick.current || gesture.current || event.button !== 0) return;
        const at = point(event.currentTarget.getBoundingClientRect(), event);
        if (at) interact('tap', at);
      }}
    />
  );
}
