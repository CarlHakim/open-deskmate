// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Tools, type ToolProps } from '@renderer/desk-web/Tools';
import type { WebCall } from '@renderer/desk-web/api';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// Hold the first reply. Later actions get an immediate response if dispatched.
async function preview(hold = 'tools.previewInput') {
  vi.useFakeTimers();
  let resolve!: (value: boolean) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<boolean>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  let waiting = true;
  let frames = 0;
  const api = vi.fn(async (op: string, _input: Record<string, unknown> = {}) => {
    if (op === 'tools.runtime') return { status: 'running', startedAt: 'start' };
    if (op === 'tools.previewOpen') return { id: 'private-frame' };
    if (op === 'tools.frame') return { data: 'data:image/jpeg;base64,' + (++frames === 1 ? 'AAAA' : 'BBBB') };
    if (op === hold && waiting) {
      waiting = false;
      return pending;
    }
    return true;
  });
  const props: ToolProps = {
    call: api as WebCall,
    project: 'site',
    grants: ['preview', 'input'],
    view: 'preview',
    lowData: true,
  };
  const view = render(<Tools {...props} />);
  await advance(0);
  fireEvent.click(screen.getByText('Open live preview'));
  await advance(0);
  const image = screen.getByAltText('Isolated project preview');
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({
    width: 640,
    height: 400,
    left: 20,
    top: 50,
  } as DOMRect);
  const inputs = () => api.mock.calls.filter(([op]) => op === 'tools.previewInput').map(([, input]) => input);
  const reply = async (error?: Error) => {
    await act(async () => {
      if (error) reject(error);
      else resolve(true);
    });
    await advance(100);
  };
  return { view, props, api, image, inputs, reply, frames: () => frames };
}

const first = { clientX: 180, clientY: 150 };
const second = { clientX: 340, clientY: 250 };
const target = { project: 'site', id: 'private-frame' };

it('sends taps in order without moving the image with a Working row while waiting for the PC', async () => {
  const { image, inputs, reply } = await preview();
  fireEvent.click(image, first);
  fireEvent.click(image, second);
  await advance(40);
  expect(inputs()).toMatchObject([{ ...target, kind: 'tap', x: 0.25, y: 0.25 }]);
  expect(screen.queryByText('Working…')).toBeNull();
  await reply();
  expect(inputs()).toMatchObject([
    { ...target, kind: 'tap', x: 0.25, y: 0.25 },
    { ...target, kind: 'tap', x: 0.5, y: 0.5 },
  ]);
});

it('combines consecutive wheel movements behind a tap while preserving their target and distance', async () => {
  const { image, inputs, reply } = await preview();
  fireEvent.click(image, first);
  for (const deltaY of [8, 10, 12]) fireEvent.wheel(image, { ...second, deltaY, cancelable: true });
  await advance(40);
  expect(inputs()).toHaveLength(1);
  await reply();
  expect(inputs()).toMatchObject([
    { ...target, kind: 'tap' },
    { ...target, kind: 'scroll', x: 0.5, y: 0.5, delta: 60 },
  ]);
});

it('wakes the low-data frame poll after a tap even without a stream', async () => {
  const { image, inputs, frames, reply } = await preview();
  const before = frames();
  fireEvent.click(image, first);
  await reply();
  expect(inputs()).toHaveLength(1);
  expect(frames()).toBeGreaterThan(before);
  expect(screen.getByAltText('Isolated project preview').getAttribute('src')).toContain('BBBB');
});

it('does not replay an uncertain tap or send the queued action after an input error', async () => {
  const { image, inputs, reply } = await preview();
  fireEvent.click(image, first);
  fireEvent.click(image, second);
  await advance(40);
  expect(inputs()).toHaveLength(1);
  await reply(new Error('Input reply lost'));
  await advance(5000);
  expect(inputs()).toMatchObject([{ ...target, kind: 'tap', x: 0.25, y: 0.25 }]);
});

it('drops stale pending taps after a long network delay', async () => {
  const { image, inputs, reply } = await preview();
  fireEvent.click(image, first);
  fireEvent.click(image, second);
  await advance(1800);
  await reply();
  expect(inputs()).toHaveLength(1);
  expect(screen.getByText(/Preview was delayed/)).toBeTruthy();
});

it('submits the same form only once while its reply is pending', async () => {
  const { inputs, reply } = await preview();
  const field = screen.getByLabelText('Text for project');
  fireEvent.change(field, { target: { value: 'sample' } });
  fireEvent.submit(field.closest('form')!);
  fireEvent.submit(field.closest('form')!);
  await reply();
  expect(inputs()).toMatchObject([{ ...target, kind: 'text', value: 'sample' }]);
});

it('gets one fresh image for a new screen size while remaining paused', async () => {
  const { frames, reply } = await preview('tools.previewResize');
  fireEvent.click(screen.getByTitle('Pause'));
  const before = frames();
  fireEvent.click(screen.getByLabelText('Tablet preview'));
  await reply();
  await advance(6000);
  expect(frames()).toBe(before + 1);
  expect(screen.getByTitle('Resume')).toBeTruthy();
});

it.each(['pause', 'disconnect', 'revoke', 'unmount'])('discards unsent inputs on %s', async (action) => {
  const { view, props, image, inputs, reply } = await preview();
  fireEvent.click(image, first);
  fireEvent.click(image, second);
  await advance(40);
  expect(inputs()).toHaveLength(1);
  if (action === 'pause') fireEvent.click(screen.getByTitle('Pause'));
  if (action === 'disconnect') {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fireEvent(window, new Event('offline'));
  }
  if (action === 'revoke') view.rerender(<Tools {...props} grants={['preview']} />);
  if (action === 'unmount') view.unmount();
  await reply();
  if (action === 'pause') fireEvent.click(screen.getByTitle('Resume'));
  if (action === 'disconnect') {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    fireEvent(window, new Event('online'));
  }
  await advance(3200);
  expect(inputs()).toHaveLength(1);
});

it('labels preview options and keeps the toolbar steady while a screen resize is outstanding', async () => {
  const { api, reply } = await preview('tools.previewResize');
  const options = screen.getByRole('button', { name: 'Preview options' });
  expect(options.textContent).toContain('Options');
  fireEvent.click(options);
  expect(options.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(options);
  fireEvent.click(screen.getByLabelText('Tablet preview'));
  await advance(40);
  expect(api).toHaveBeenCalledWith('tools.previewResize', { ...target, size: 'tablet' });
  expect(screen.queryByText('Working…')).toBeNull();
  await reply();
  expect(screen.getByLabelText('Tablet preview').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText('Working…')).toBeNull();
});
