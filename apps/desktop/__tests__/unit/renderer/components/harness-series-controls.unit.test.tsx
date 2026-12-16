// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { HarnessLabView } from '@accomplish/shared';
import { HarnessSeriesControls } from '@/components/build/HarnessSeriesControls';
import { HarnessLabPanel } from '@/components/build/HarnessLabPanel';
import { TooltipProvider } from '@/components/ui/tooltip';

const bridge = vi.hoisted(() => ({ harnessLab: vi.fn() }));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => bridge }));

it.each([['.', 'project root'], ['frontend', 'frontend']])('displays the scope for %s and sends the original path to the Lab', async (relativePath,label) => {
  bridge.harnessLab.mockResolvedValue({ enabled: true, model: 'No supported solver', trials: [], defaultTokenLimit: 32000 });
  render(<TooltipProvider><HarnessLabPanel agentId="scope-test" relativePath={relativePath} /></TooltipProvider>);
  fireEvent.click(screen.getByText('Harness lab'));
  expect(await screen.findByText('Build · scope-test · '+label+'.', {exact:false})).toBeInTheDocument();
  expect(bridge.harnessLab).toHaveBeenCalledWith({agentId:'scope-test',relativePath},{action:'view'});
});

it('requires a separate approval for the reviewed total and exposes workspace deployment independently', () => {
  const send = vi.fn(async () => { });
  const view: HarnessLabView = {
    enabled: true, sourceAvailable: false, model: 'fixture', defaultTokenLimit: 50000, minimumTokenLimit: 2000,
    baseSource: '', suggestedSource: '', suggestedPrompt: '', sourceModule: '', trials: [], activeDigest: null, generation: 0, canRollback: false,
  };
  const panel = render(<HarnessSeriesControls view={view} busy={false} send={send} />);
  fireEvent.click(screen.getByText('Automated experiments'));
  fireEvent.change(screen.getByLabelText('Total token limit'), { target: { value: '125000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review series' }));
  expect(send).toHaveBeenLastCalledWith({ action: 'prepareSeries', maxTokens: 125000, maxGenerations: 3, noGainLimit: 2 });
  expect(screen.queryByRole('button', { name: /approve up to/i })).not.toBeInTheDocument();
  panel.rerender(<HarnessSeriesControls view={{
...view, automation: {
id: 's', state: 'prepared', maxTokens: 125000, maxGenerations: 3, noGainLimit: 2, noGains: 0,
      spent: 0, reserved: 0, steps: [], reason: 'Ready'
}
}} busy={false} send={send} />);
  fireEvent.click(screen.getByRole('button', { name: /approve up to/i }));
  expect(send).toHaveBeenLastCalledWith({ action: 'runSeries', seriesId: 's' });
  const deploy = screen.getByRole('checkbox', { name: /automatically apply/i });
  expect(deploy).not.toBeChecked();
  fireEvent.click(deploy);
  expect(send).toHaveBeenLastCalledWith({ action: 'grantSeriesDeployment', enabled: true });
});
