// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Tools, type ToolProps } from '@renderer/desk-web/Tools';
import type { WebCall } from '@renderer/desk-web/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fixture(overrides: Partial<ToolProps> = {}) {
  const api = vi.fn(async (op: string) => {
    if (op === 'tools.runtime') return { status: 'running', startedAt: 'start', canClear: true };
    if (op === 'tools.previewOpen') return { id: 'private-frame' };
    if (op === 'tools.frame') return { data: 'data:image/png;base64,ABCD' };
    if (op === 'tools.logs') return ['server listening'];
    if (op === 'tools.presets') return [];
    return true;
  });
  const props: ToolProps = {
    call: api as WebCall,
    view: 'preview',
    project: 'site',
    grants: ['preview', 'build', 'files', 'upload'],
    lowData: true,
    studio: true,
    ...overrides,
  };
  return { api, props, operations: () => api.mock.calls.map(([op]) => op) };
}

async function open() {
  await screen.findByText('running');
  fireEvent.click(screen.getByText('Open live preview'));
  return screen.findByAltText('Isolated project preview');
}

function mark() {
  const editor = screen.getByLabelText('Screenshot editor');
  const image = editor.querySelector('img')!;
  Object.defineProperties(image, { naturalWidth: { value: 390 }, naturalHeight: { value: 844 } });
  fireEvent.load(image);
  const surface = screen.getByLabelText('Screenshot to annotate');
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({
    width: 390,
    height: 844,
    left: 0,
    top: 0,
  } as DOMRect);
  fireEvent.change(screen.getByLabelText('Annotation text'), { target: { value: 'Move this button' } });
  fireEvent(surface, new MouseEvent('pointerdown', { bubbles: true, clientX: 32, clientY: 100, button: 0 }));
  fireEvent(surface, new MouseEvent('pointerup', { bubbles: true, clientX: 74, clientY: 220, button: 0 }));
}

function imageTools() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    measureText: () => ({ width: 120 }),
    fillText: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  return vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((done) => done(new Blob(['image'], { type: 'image/png' })));
}

it('switches screen sizes through the private view and keeps zoom and expansion local', async () => {
  const onMaximize = vi.fn();
  const onRuntime = vi.fn();
  const { props, operations, api } = fixture({ onMaximize, onRuntime });
  render(<Tools {...props} />);
  await screen.findByText('running');
  expect(onRuntime).toHaveBeenCalledWith('running');
  fireEvent.click(screen.getByRole('button', { name: 'Phone preview' }));
  expect(operations()).toEqual(['tools.runtime']);
  await open();
  expect(api).toHaveBeenCalledWith('tools.previewOpen', { project: 'site', size: 'phone' });
  const count = operations().length;
  fireEvent.change(screen.getByLabelText('Preview zoom'), { target: { value: '150' } });
  expect((screen.getByLabelText('Preview zoom') as HTMLSelectElement).value).toBe('150');
  fireEvent.click(screen.getByLabelText('Expand preview'));
  expect(operations()).toHaveLength(count);
  expect(onMaximize).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText('Tablet preview'));
  await waitFor(() => expect(screen.getByLabelText('Tablet preview').getAttribute('aria-pressed')).toBe('true'));
  expect(api).toHaveBeenCalledWith('tools.previewResize', { project: 'site', id: 'private-frame', size: 'tablet' });
  expect(operations()).not.toContain('tools.start');
  expect(operations()).not.toContain('tools.previewInput');
});

it('adds a screenshot to the chat draft without sending a prompt or running another tool', async () => {
  const attachShot = vi.fn();
  const { props, api, operations } = fixture({ attachShot });
  render(<Tools {...props} />);
  await open();
  const count = operations().length;
  fireEvent.click(screen.getByLabelText('Attach screenshot to chat'));
  await waitFor(() => expect(attachShot).toHaveBeenCalledOnce());
  expect(operations().slice(count)).toEqual(['tools.frame']);
  expect(api).toHaveBeenLastCalledWith('tools.frame', { project: 'site', id: 'private-frame', screenshot: true });
  expect(attachShot.mock.calls[0][0]).toBeInstanceOf(File);
  expect(attachShot.mock.calls[0][1]).toContain('desktop layout');
});

it('stages an annotated PNG and coordinates only after explicit user actions', async () => {
  const blob = imageTools();
  const ask = vi.fn();
  const attachShot = vi.fn();
  const { props, operations } = fixture({ ask, attachShot });
  render(<Tools {...props} />);
  await open();
  fireEvent.click(screen.getByText('Annotate'));
  await screen.findByLabelText('Screenshot editor');
  mark();
  expect(blob).not.toHaveBeenCalled();
  expect(attachShot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Ask about selection'));
  expect(ask).toHaveBeenCalledWith(expect.stringContaining('from (32, 100) to (74, 220)'));
  expect(blob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Attach to chat'));
  await waitFor(() => expect(attachShot).toHaveBeenCalledOnce());
  const [file, text] = attachShot.mock.calls[0];
  expect(file).toBeInstanceOf(File);
  expect(file.type).toBe('image/png');
  expect(text).toContain('Move this button');
  expect(operations()).not.toContain('tools.previewInput');
  expect(operations()).not.toContain('task.start');
  expect(operations()).not.toContain('upload');
});

it('cancels a pending screenshot export on a permission change and never restores the old image', async () => {
  const blob = imageTools();
  let finish: BlobCallback | undefined;
  blob.mockImplementation((fn) => {
    finish = fn;
  });
  const attachShot = vi.fn();
  const { props } = fixture({ attachShot });
  const view = render(<Tools {...props} />);
  await open();
  fireEvent.click(screen.getByText('Annotate'));
  await screen.findByLabelText('Screenshot editor');
  mark();
  fireEvent.click(screen.getByText('Attach to chat'));
  expect(finish).toBeTypeOf('function');
  view.rerender(<Tools {...props} grants={['preview', 'build', 'files']} />);
  await act(async () => finish!(new Blob(['private'], { type: 'image/png' })));
  expect(attachShot).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Screenshot editor')).toBeNull();
  await open();
  fireEvent.click(screen.getByText('Annotate'));
  await screen.findByLabelText('Screenshot editor');
  expect(screen.queryByText('Attach to chat')).toBeNull();
});

it('retains the unsent annotation when switching tabs but only in the same project and permission session', async () => {
  imageTools();
  const { props } = fixture({ ask: vi.fn() });
  const view = render(<Tools {...props} />);
  await open();
  fireEvent.click(screen.getByText('Annotate'));
  await screen.findByLabelText('Screenshot editor');
  mark();
  view.unmount();
  const restored = render(<Tools {...props} />);
  await screen.findByLabelText('Screenshot editor');
  expect((screen.getByText('Undo') as HTMLButtonElement).disabled).toBe(false);
  restored.rerender(<Tools {...props} project="second" />);
  await screen.findByText('running');
  expect(screen.queryByLabelText('Screenshot editor')).toBeNull();
});

it('requires PC execution permission for the Logs dock and edit permission to clear logs', async () => {
  const { props, operations } = fixture({ logsOnly: true });
  const view = render(<Tools {...props} />);
  await screen.findByText(/logs require preview and Windows command access/);
  expect(operations()).toEqual([]);
  view.rerender(<Tools {...props} grants={['preview', 'trusted', 'execute']} />);
  await screen.findByText('server listening');
  expect(operations()).toEqual(['tools.runtime', 'tools.logs']);
  expect(screen.queryByText('Clear agent logs')).toBeNull();
  expect(screen.queryByText('Open live preview')).toBeNull();
});

it('closes a private view even if Windows finishes opening it after leaving the project', async () => {
  const { props, api } = fixture();
  const view = render(<Tools {...props} />);
  await screen.findByText('running');
  let done: (v: { id: string }) => void = () => {};
  api.mockImplementationOnce(
    () =>
      new Promise<{ id: string }>((resolve) => {
        done = resolve;
      })
  );
  fireEvent.click(screen.getByText('Open live preview'));
  view.unmount();
  await act(async () => done({ id: 'released' }));
  expect(api).toHaveBeenCalledWith('tools.previewClose', { project: 'site', id: 'released' });
});
