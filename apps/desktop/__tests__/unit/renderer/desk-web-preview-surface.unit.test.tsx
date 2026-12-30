// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PreviewSurface } from '@renderer/desk-web/PreviewSurface';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup() {
  const interact = vi.fn();
  const props = { interact, src: 'first.jpg', enabled: true, zoomed: false, width: 1280, height: 800 };
  const view = render(<PreviewSurface {...props} />);
  const image = screen.getByAltText('Isolated project preview');
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({
    width: 640,
    height: 400,
    top: 50,
    left: 100,
  } as DOMRect);
  return { ...view, image, props, interact };
}

const position = { clientX: 260, clientY: 350 };
const wheel = { ...position, deltaY: 18.5, cancelable: true };
const finger = { ...position, identifier: 4 };
const moved = { ...finger, clientY: 250 };

it('maps clicks and vertical pixel, line and page wheels under the pointer to the remote viewport', () => {
  const { image, interact } = setup();
  expect(image.classList.contains('od-pv-interactive')).toBe(true);
  fireEvent.click(image, position);
  expect(fireEvent.wheel(image, wheel)).toBe(false);
  fireEvent.wheel(image, { ...wheel, deltaMode: 1, deltaY: -3 });
  fireEvent.wheel(image, { ...wheel, deltaMode: 2, deltaY: 1 });
  fireEvent.wheel(image, { ...wheel, deltaY: -2000 });
  expect(interact.mock.calls).toEqual([
    ['tap', { x: 0.25, y: 0.75 }],
    ['scroll', { x: 0.25, y: 0.75, delta: 37 }],
    ['scroll', { x: 0.25, y: 0.75, delta: -48 }],
    ['scroll', { x: 0.25, y: 0.75, delta: 800 }],
    ['scroll', { x: 0.25, y: 0.75, delta: -1000 }],
  ]);
});

it('leaves browser zoom, horizontal pans, external events and out-of-frame clicks alone', () => {
  const { image, container, interact, unmount } = setup();
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { deltaX: 60 }]) {
    expect(fireEvent.wheel(image, { ...wheel, ...modifier })).toBe(true);
  }
  expect(fireEvent.wheel(container, wheel)).toBe(true);
  fireEvent.click(image, { ...position, clientX: 95 });
  unmount();
  expect(fireEvent.wheel(image, wheel)).toBe(true);
  expect(interact).not.toHaveBeenCalled();
});

it('streams incremental swipe deltas immediately across frame changes and ignores the trailing click', () => {
  const { image, interact, props, rerender } = setup();
  fireEvent.touchStart(image, { touches: [finger] });
  fireEvent.touchMove(image, { touches: [moved] });
  expect(interact.mock.calls).toEqual([['scroll', { x: 0.25, y: 0.5, delta: 200 }]]);
  const next = vi.fn();
  rerender(<PreviewSurface {...props} src="second.jpg" interact={next} />);
  const back = { ...finger, clientY: 300 };
  fireEvent.touchMove(image, { touches: [back] });
  fireEvent.touchEnd(image, { touches: [], changedTouches: [back] });
  fireEvent.click(image, back);
  expect(next.mock.calls).toEqual([['scroll', { x: 0.25, y: 0.625, delta: -100 }]]);
  fireEvent.touchStart(image, { touches: [finger] });
  fireEvent.touchMove(image, { touches: [{ ...finger, clientX: 262 }] });
  fireEvent.touchEnd(image, { touches: [], changedTouches: [finger] });
  fireEvent.click(image, position);
  expect(next.mock.calls.slice(1)).toEqual([['tap', { x: 0.25, y: 0.75 }]]);
});

it('cancels the whole pinch, horizontal or interrupted gesture even if one finger remains', () => {
  const { image, interact } = setup();
  for (const kind of ['pinch', 'horizontal', 'cancel']) {
    fireEvent.touchStart(image, { touches: [finger] });
    if (kind === 'pinch') fireEvent.touchStart(image, { touches: [finger, { ...finger, identifier: 9 }] });
    if (kind === 'horizontal') fireEvent.touchMove(image, { touches: [{ ...finger, clientX: 420 }] });
    if (kind === 'cancel') fireEvent.touchCancel(image);
    fireEvent.touchMove(image, { touches: [moved] });
    fireEvent.touchEnd(image, { touches: [], changedTouches: [finger] });
    fireEvent.click(image, position);
  }
  expect(interact).not.toHaveBeenCalled();
});

it('allows local panning when zoomed and sends only a deliberate tap', () => {
  const { image, interact, props, rerender } = setup();
  rerender(<PreviewSurface {...props} zoomed />);
  expect(image.style.touchAction).toBe('auto');
  expect(fireEvent.wheel(image, wheel)).toBe(true);
  fireEvent.touchStart(image, { touches: [finger] });
  fireEvent.touchMove(image, { touches: [moved] });
  fireEvent.touchEnd(image, { touches: [], changedTouches: [moved] });
  fireEvent.click(image, moved);
  expect(interact).not.toHaveBeenCalled();
  fireEvent.pointerDown(image, { pointerType: 'mouse' });
  fireEvent.click(image, position);
  expect(interact.mock.calls).toEqual([['tap', { x: 0.25, y: 0.75 }]]);
});

it('drops an in-progress gesture on pause or loss of input permission', () => {
  const { image, interact, props, rerender } = setup();
  fireEvent.touchStart(image, { touches: [finger] });
  rerender(<PreviewSurface {...props} enabled={false} />);
  expect(fireEvent.wheel(image, wheel)).toBe(true);
  fireEvent.click(image, position);
  fireEvent.touchMove(image, { touches: [moved] });
  rerender(<PreviewSurface {...props} />);
  fireEvent.touchMove(image, { touches: [finger] });
  fireEvent.touchEnd(image, { touches: [], changedTouches: [finger] });
  fireEvent.click(image, position);
  expect(interact).not.toHaveBeenCalled();
});
