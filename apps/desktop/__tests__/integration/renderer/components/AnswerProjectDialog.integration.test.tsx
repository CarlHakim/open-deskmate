/** @vitest-environment jsdom */
import React from 'react';
import { vi, it, expect, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { render } from '../render-with-theme';
import { AnswerProjectDialog, validProjectFolder } from '@/components/build/AnswerProjectDialog';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const project = { title:'Chart', source:'<svg/>', language:'svg', agentId:'artist', prompt:'Build' };
const root = 'C:\\agent-workspaces\\artist';

it.each(['..', 'a/b', 'C:\\other', 'main.', 'NUL', 'com1.log', '.git', 'example*', ' dir'])('rejects invalid folder %s', name => {
  expect(validProjectFolder(name)).toBe(false);
});

it('creates an independent folder below the source agent root and retries a duplicate without stopping the preview early', async () => {
  const api = {
    getBuildWorkspaceRoot: vi.fn().mockResolvedValue({workspaceRoot:root}),
    stageBuildAnswer: vi.fn().mockResolvedValue('source.txt'),
    createBuildWorkspaceFolder: vi.fn().mockRejectedValueOnce(new Error('Path already exists')).mockResolvedValue({}),
    stopBuildRuntime: vi.fn(),
  };
  vi.stubGlobal('accomplish',api);
  const onCreated = vi.fn();
  render(<AnswerProjectDialog project={project} agentId="artist" root={root} busy={false} running onCancel={vi.fn()} onCreated={onCreated} />);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, {target:{value:'Reports'}});
  fireEvent.click(screen.getByText('Stop preview and create folder'));
  await screen.findByText(/already in use/);
  expect(api.stopBuildRuntime).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:'New reports'}});
  expect(screen.getByText(root + '\\New reports')).toBeTruthy();
  fireEvent.click(screen.getByText('Stop preview and create folder'));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith('New reports','source.txt'));
  expect(api.createBuildWorkspaceFolder).toHaveBeenLastCalledWith({agentId:'artist',workspaceRelativePath:'.',relativePath:'New reports'});
  expect(api.stageBuildAnswer).toHaveBeenCalledTimes(1);
  expect(api.stopBuildRuntime).toHaveBeenCalledTimes(1);
});

it('can cancel without creating files', () => {
  const cancel = vi.fn();
  render(<AnswerProjectDialog project={project} agentId="artist" root={root} busy={false} running={false} onCancel={cancel} onCreated={vi.fn()} />);
  expect(screen.getByText('Create folder')).toBeDisabled();
  fireEvent.click(screen.getByText('Cancel'));
  expect(cancel).toHaveBeenCalledOnce();
});
