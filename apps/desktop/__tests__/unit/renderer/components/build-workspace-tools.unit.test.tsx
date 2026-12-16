// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildToolsBar, activeBuildTool, checkSummary, useBuildToolsPanel } from '@/components/build/BuildToolsBar';
import BuildRuntimeControls from '@/components/build/BuildRuntimeControls';
import { TooltipProvider } from '@/components/ui/tooltip';

afterEach(cleanup);
const visible = { terminal: true, runtimeLogs: true, diff: true };
const button = (name: string) => screen.getByRole('button', { name });

it('keeps visible tools reachable when the selected tool is hidden or locked', () => {
  const hidden = { ...visible, terminal: false };
  expect(activeBuildTool('terminal', hidden)).toBe('runtimeLogs');
  expect(activeBuildTool('split', hidden)).toBe('split');
  expect(activeBuildTool('split', { ...hidden, runtimeLogs: false })).toBe('diff');
  expect(activeBuildTool('split', { ...hidden, runtimeLogs: false, diff: false })).toBeUndefined();
});

function Panel({ logs = true, previewHidden = false }) {
  const visibility = { ...visible, runtimeLogs: logs };
  const panel = useBuildToolsPanel(visibility, previewHidden);
  return <TooltipProvider><BuildToolsBar visible={visibility} selection={panel.activeTool}
    expanded={panel.expandedTools} canCollapse={!previewHidden} changedFiles={0} checks={[]}
    onSelect={panel.selectTool} onToggle={panel.togglePanel} onReview={vi.fn()} /></TooltipProvider>;
}

it('toggles side by side back to the collapsed panel or the previous single tool', () => {
  render(<Panel />);
  const split = button('Show visible tools side by side');
  fireEvent.click(split);
  expect(button('Turn off side by side')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(split);
  expect(button('Expand tools')).toBeVisible();
  fireEvent.click(button('Runtime logs'));
  fireEvent.click(split);
  fireEvent.click(split);
  expect(button('Runtime logs')).toHaveAttribute('aria-pressed', 'true');
  expect(split).toHaveAttribute('aria-pressed', 'false');
});

it('returns to a visible tool if the previous one was hidden while split', () => {
  const { rerender } = render(<Panel previewHidden />);
  fireEvent.click(button('Runtime logs'));
  fireEvent.click(button('Show visible tools side by side'));
  rerender(<Panel previewHidden logs={false} />);
  fireEvent.click(button('Turn off side by side'));
  expect(button('Terminal')).toHaveAttribute('aria-pressed', 'true');
});

it('does not imply all checks passed if an agent check failed or is still running', () => {
  const success = { key: 'a', status: 'passed' as const, label: 'Build' };
  expect(checkSummary([])).toBeNull();
  expect(checkSummary([success])?.label).toBe('1 passed');
  expect(checkSummary([success, { ...success, status: 'running' }])?.label).toBe('1 running');
  expect(checkSummary([success, { ...success, status: 'failed' }])?.label).toBe('1 failed');
});

it('opens each tool, allows side by side, and collapses the active panel', () => {
  const props: ComponentProps<typeof BuildToolsBar> = {
    visible, selection: 'terminal', expanded: false, canCollapse: true, changedFiles: 3,
    checks: [{ key: 'a', status: 'passed', label: 'Tests' }],
    onReview: vi.fn(), onToggle: vi.fn(), onSelect: vi.fn(),
  };
  const { rerender } = render(<TooltipProvider><BuildToolsBar {...props} /></TooltipProvider>);
  fireEvent.click(button('Terminal'));
  fireEvent.click(button('Runtime logs'));
  fireEvent.click(button('Changes & Git'));
  expect(button('Changes & Git').textContent).toContain('3');
  fireEvent.click(button('Show visible tools side by side'));
  expect(props.onSelect).toHaveBeenCalledTimes(4);
  expect(vi.mocked(props.onSelect).mock.calls.flat()).toEqual(['terminal', 'runtimeLogs', 'diff', 'split']);
  fireEvent.click(button('Review checks, 1 passed'));
  expect(props.onReview).toHaveBeenCalledOnce();
  rerender(<TooltipProvider><BuildToolsBar {...props} expanded /></TooltipProvider>);
  fireEvent.click(button('Terminal'));
  expect(props.onToggle).toHaveBeenCalledOnce();
  rerender(<TooltipProvider><BuildToolsBar {...props} visible={{...visible, diff:false}} expanded canCollapse={false} /></TooltipProvider>);
  expect(screen.queryByRole('button', { name: 'Changes & Git' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Collapse tools' })).toBeNull();
});

it('keeps preview controls, build actions and automation available through the compact toolbar', () => {
  const props: ComponentProps<typeof BuildRuntimeControls> = {
    status: 'Stopped', busy: false, onAction: vi.fn(), presets: [], selectedPresetId: null,
    onPreset: vi.fn(), autoRestart: false, autoRepair: false, onRestartChange: vi.fn(), onRepairChange: vi.fn(),
    suggestScan: false, scanning: false, canScan: true, onScan: vi.fn(), onRecipes: vi.fn(),
  };
  const { rerender } = render(<TooltipProvider><BuildRuntimeControls {...props} /></TooltipProvider>);
  fireEvent.click(button('Start preview'));
  expect(props.onAction).toHaveBeenCalledWith('start');
  fireEvent.click(button('Build tools'));
  expect(button('Scan workspace')).toBeTruthy();
  expect(button('Open recipe library')).toBeTruthy();
  fireEvent.click(button('Auto-repair with AI'));
  fireEvent.click(button('Auto-restart'));
  expect(props.onRepairChange).toHaveBeenCalledWith(true);
  expect(props.onRestartChange).toHaveBeenCalledWith(true);
  fireEvent.click(button('Build project'));
  expect(props.onAction).toHaveBeenCalledWith('build');
  rerender(<TooltipProvider><BuildRuntimeControls {...props} busy /></TooltipProvider>);
  expect(button('Start preview').hasAttribute('disabled')).toBe(true);
});
