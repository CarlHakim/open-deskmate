// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BuildScopeDialog } from '@/components/build/BuildScopeDialog';

const mock = vi.hoisted(() => ({ inspectBuildScope: vi.fn() }));
vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => mock }));
afterEach(cleanup);

it('allows inspecting and editing a proposal without dispatching until approval', async () => {
  const onApprove = vi.fn();
  const onCancel = vi.fn();
  mock.inspectBuildScope.mockResolvedValue({ inspected: ['index.html'], suggestions: [{ change: 'Set the page language',
    file: 'index.html', operation: 'update', check: 'Check the language', contains: 'lang=' }] });
  render(<BuildScopeDialog prompt="Make the app better" openEnded agentId="agent" workspace="project" onCancel={onCancel} onApprove={onApprove} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Set the page language' }));
  expect(onApprove).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Criterion for your final review'), { target: { value: 'Check the French language declaration.' } });
  fireEvent.change(screen.getByLabelText('Required text 1'), { target: { value: 'lang="fr"' } });
  fireEvent.change(screen.getByLabelText('Workspace input paths, one per line'), { target: { value: 'translations/fr.md' } });
  fireEvent.click(screen.getByRole('button', { name: 'Approve and run' }));
  expect(onApprove).toHaveBeenCalledExactlyOnceWith({
    change: 'Set the page language', check: 'Check the French language declaration.', sourceFiles: ['translations/fr.md'],
    files: [{ path: 'index.html', operation: 'update', contains: 'lang="fr"' }], editPaths: ['index.html'],
  });
  expect(mock.inspectBuildScope).toHaveBeenCalledWith({ agentId: 'agent', relativePath: 'project' });
});
