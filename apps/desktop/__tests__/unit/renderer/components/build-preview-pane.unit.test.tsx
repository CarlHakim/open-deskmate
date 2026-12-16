// @vitest-environment jsdom
import { createRef, type ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import BuildPreviewPane from '@/components/build/BuildPreviewPane';
import { TooltipProvider } from '@/components/ui/tooltip';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function previewProps(): ComponentProps<typeof BuildPreviewPane> {
  return {
    view: 'preview',
    onView: vi.fn(),
    onHide: vi.fn(),
    snapshot: null,
    fingerprint: null,
    refreshing: false,
    onRefresh: vi.fn(),
    browserUrl: 'http://localhost:5173',
    onOpenBrowser: vi.fn(),
    frameUrl: 'about:blank',
    captureRef: createRef<HTMLDivElement>(),
    captureComparison: vi.fn(),
    capturing: false,
    selectArea: vi.fn(),
    captureFullPage: vi.fn(),
    selectionOverlay: null,
    children: <div>Preview stopped</div>,
  };
}

function pane(props: ComponentProps<typeof BuildPreviewPane>) {
  return (
    <TooltipProvider>
      <BuildPreviewPane {...props} />
    </TooltipProvider>
  );
}

const button = (name: string) => screen.getByRole('button', { name });

it('preserves the live document while changing viewport width and fitting to a narrower pane', () => {
  let resize: (width: number) => void;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        resize = (width) => callback([{ contentRect: { width } }]);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  render(pane(previewProps()));
  const frame = screen.getByTitle('Build Preview');
  expect(button('Desktop preview')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Tablet preview'));
  act(() => resize(384));
  expect(frame).toHaveStyle({ width: '768px', transform: 'scale(0.5)', height: '200%' });
  fireEvent.click(button('Mobile preview'));
  act(() => resize(390));
  expect(frame).toHaveStyle({ width: '390px', transform: 'scale(1)' });
  fireEvent.click(button('Desktop preview'));
  expect(frame.style.width).toBe('');
  expect(frame.style.transform).toBe('');
  expect(screen.getByTitle('Build Preview')).toBe(frame);
  fireEvent.click(button('Reload preview'));
  expect(screen.getByTitle('Build Preview')).not.toBe(frame);
});

it('lets the user maximize, restore, inspect and refresh project details without reloading the preview', async () => {
  const props = previewProps();
  props.fingerprint = {
    workspaceRoot: 'C:/Projects/Demo',
    workspaceRelativePath: 'Demo',
    generatedAt: '2026-01-03T08:00:00Z',
    git: { available: true, branch: 'main', shortCommit: 'abc123', dirty: true },
    next: { isNextProject: false, buildDirExists: false },
  };
  render(pane(props));
  const frame = screen.getByTitle('Build Preview');
  expect(screen.getByLabelText('Preview URL')).toHaveValue(props.browserUrl);
  fireEvent.click(button('Maximize panel'));
  expect(button('Restore panel size')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(button('Maximize panel')).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Build Fingerprint')).toBeNull();
  fireEvent.click(button('Build fingerprint'));
  expect(await screen.findByText('C:/Projects/Demo')).toBeVisible();
  expect(screen.getByText('main · abc123 · dirty')).toBeVisible();
  fireEvent.click(button('Refresh build fingerprint'));
  expect(props.onRefresh).toHaveBeenCalledOnce();
  expect(screen.getByTitle('Build Preview')).toBe(frame);
});

it('keeps screenshots, file editing, hide and external preview actions connected', async () => {
  const props = previewProps();
  const { rerender } = render(pane(props));
  fireEvent.click(button('Screenshot'));
  fireEvent.click(await screen.findByText('Select area'));
  expect(props.selectArea).toHaveBeenCalledOnce();
  fireEvent.click(button('Screenshot'));
  fireEvent.click(await screen.findByText('Full preview'));
  expect(props.captureFullPage).toHaveBeenCalledOnce();
  fireEvent.click(button('Open in browser'));
  expect(props.onOpenBrowser).toHaveBeenCalledOnce();
  fireEvent.click(button('File Editor'));
  expect(props.onView).toHaveBeenCalledWith('editor');
  rerender(pane({ ...props, view: 'editor', children: <div>Open document</div> }));
  expect(screen.queryByTitle('Build Preview')).toBeNull();
  expect(screen.getByText('Open document')).toBeVisible();
  expect(button('Screenshot')).toBeDisabled();
  expect(button('Build fingerprint')).toBeEnabled();
  fireEvent.click(button('Preview'));
  expect(props.onView).toHaveBeenCalledWith('preview');
  fireEvent.click(button('Hide Runtime Preview'));
  expect(props.onHide).toHaveBeenCalledOnce();
});

it('retains the stopped state and disables actions that require a running runtime', () => {
  render(pane({ ...previewProps(), frameUrl: undefined, browserUrl: null }));
  expect(screen.getByText('Preview stopped')).toBeVisible();
  expect(button('Reload preview')).toBeDisabled();
  expect(button('Screenshot')).toBeDisabled();
  expect(button('Open in browser')).toBeDisabled();
  expect(button('File Editor')).toBeEnabled();
});
