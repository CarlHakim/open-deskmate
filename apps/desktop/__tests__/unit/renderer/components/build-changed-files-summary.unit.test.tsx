// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildOperatorProgress } from '@/components/build/BuildOperatorProgress';
import { BuildChangedFilesSummaryCard } from '@/components/build/BuildChangedFilesSummaryCard';

afterEach(cleanup);

const summary = {
  totalAddedLines: 5,
  totalDeletedLines: 3,
  files: [
    { relativePath: 'src/Hero.tsx', addedLines: 3, deletedLines: 2 },
    { relativePath: 'tests/Hero.tsx', addedLines: 2, deletedLines: 1 },
  ],
};

it('retains the file count, line totals and review actions with the file list collapsed', () => {
  const onReview = vi.fn();
  const onUndo = vi.fn();
  render(<BuildChangedFilesSummaryCard summary={summary} canUndo undoBusy={false} onReview={onReview} onUndo={onUndo} />);
  const toggle = screen.getByRole('button', { name: /2 files edited/ });
  fireEvent.click(screen.getByRole('button', { name: /Review changes in tests\/Hero.tsx/ }));
  expect(onReview).toHaveBeenLastCalledWith('tests/Hero.tsx');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(toggle).toHaveTextContent('2 files edited');
  expect(toggle).toHaveTextContent('+5');
  expect(toggle).toHaveTextContent('−3');
  expect(screen.queryByRole('button', { name: /Review changes in/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(onReview).toHaveBeenLastCalledWith();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(onUndo).toHaveBeenCalledTimes(1);
  fireEvent.click(toggle);
  expect(screen.getAllByRole('button', { name: /Review changes in/ })).toHaveLength(2);
});

it('keeps pending and unavailable undo disabled without blocking review', () => {
  const props = { summary, onReview: vi.fn(), onUndo: vi.fn() };
  const view = render(<BuildChangedFilesSummaryCard {...props} canUndo={false} undoBusy={false} />);
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  view.rerender(<BuildChangedFilesSummaryCard {...props} canUndo undoBusy />);
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Review changes' })).toBeEnabled();
  view.rerender(<BuildChangedFilesSummaryCard {...props} summary={{ ...summary, files: [] }} canUndo={false} undoBusy={false} />);
  expect(screen.queryByRole('region', { name: 'Edited files' })).toBeNull();
});

it('keeps checks accessible beside the file summary even after the file list is collapsed', () => {
  const progress = <BuildOperatorProgress plan={[]} working={false}
    checks={[{ key: 'test', label: 'Unit tests', status: 'passed' }]} />;
  render(<BuildChangedFilesSummaryCard summary={summary} canUndo undoBusy={false}
    progress={progress} onReview={vi.fn()} onUndo={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /2 files edited/ }));
  const verify = screen.getByRole('button', { name: 'Verification, 1 passed' });
  expect(screen.getByRole('region', { name: 'Edited files' })).toContainElement(verify);
  fireEvent.click(verify);
  expect(screen.getByRole('dialog', { name: 'Build verification' })).toHaveTextContent('Unit tests');
});
