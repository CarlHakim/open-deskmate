// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TitleTooltips } from '@/components/ui/TitleTooltips';
import { Tooltip, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('styles portalled hints, follows label changes and restores the current title on exit', async () => {
  render(<><TitleTooltips />{createPortal(<button aria-describedby="hint" title="Start"><span>Run</span></button>, document.body)}</>);
  const button = screen.getByRole('button');
  fireEvent.pointerOver(screen.getByText('Run'));
  expect(button.title).toBe('');
  vi.advanceTimersByTime(260);
  expect(screen.getByRole('tooltip')).toHaveClass('app-tooltip');
  expect(screen.getByRole('tooltip')).toHaveTextContent('Start');
  button.title = 'Stop';
  await Promise.resolve();
  expect(screen.getByRole('tooltip')).toHaveTextContent('Stop');
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(button.getAttribute('aria-describedby')).toBe('hint');
  fireEvent.pointerOut(button);
  expect(button.title).toBe('Stop');
});

it('suppresses native titles inside a rich tooltip without showing a second hint', () => {
  render(<><TitleTooltips /><TooltipProvider><Tooltip><TooltipTrigger asChild>
    <button title="Native">Help</button>
  </TooltipTrigger></Tooltip></TooltipProvider></>);
  const button = screen.getByRole('button');
  fireEvent.pointerOver(button);
  vi.advanceTimersByTime(500);
  expect(button.title).toBe('');
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.pointerOut(button);
  expect(button.title).toBe('Native');
});

it('cancels brief hovers and cleans up after a message disappears', () => {
  const view = render(<><TitleTooltips /><button title="Path">File</button></>);
  const button = screen.getByRole('button');
  fireEvent.pointerOver(button);
  fireEvent.pointerOut(button);
  vi.advanceTimersByTime(500);
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.pointerOver(button);
  vi.advanceTimersByTime(260);
  expect(screen.getByRole('tooltip')).toHaveTextContent('Path');
  view.rerender(<><TitleTooltips /></>);
  vi.advanceTimersByTime(300);
  expect(screen.queryByRole('tooltip')).toBeNull();
});
