// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, renderHook, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { Tools, type ToolProps } from '@renderer/desk-web/Tools';
import { useEditorGuard } from '@renderer/desk-web/editor-guard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const files = [{ name: 'src', folder: true }, { name: 'docs', folder: true }, { name: 'readme.md' }];
const src = [{ name: 'src/first.ts' }, { name: 'src/second.ts' }];
function setup(options: Partial<ToolProps> = {}) {
  const api = vi.fn(async (op: string, data: Record<string, unknown>) => {
    const { path } = data;
    if (op === 'tools.tree') return path === 'src' ? src : path === 'docs' ? [] : files;
    if (op === 'tools.read')
      return { text: path === 'src/first.ts' ? 'const x = 1;\r\n' : '# Original title', version: 'initial' };
    if (op === 'tools.search') return [{ name: 'src/first.ts', line: 'const x = 1;' }];
    if (op === 'tools.save') return { text: data.text, version: 'v2', conflict: false };
    if (op === 'tools.clipboard') return { version: 'clipboard', count: 1 };
    return { ok: true };
  });
  const props: ToolProps = {
    project: 'project-1',
    grants: ['files', 'edit', 'build', 'upload'],
    lowData: false,
    view: 'files',
    call: api as ToolProps['call'],
    studio: true,
    ...options,
  };
  const page = render(<Tools {...props} />);
  return { api, props, page };
}
const explorer = () => within(screen.getByLabelText('Project explorer'));
const editor = () => within(screen.getByLabelText('Code editor'));
const choose = async (name: string) => fireEvent.click(await explorer().findByText(name));
const draft = async () => (await screen.findByLabelText('Your draft')) as HTMLTextAreaElement;
const clickEditor = (name: string) => fireEvent.click(editor().getByRole('button', { name }));

describe('Web project explorer and editor', () => {
  it('reloads clean tabs on a changed-file link, while protecting a draft on the same path', async () => {
    const { api, props, page } = setup();
    await choose('readme.md');
    const field = await draft();
    expect(field.value).toBe('# Original title');
    api.mockResolvedValueOnce({ text: '# Agent edit', version: 'v3' });
    page.rerender(<Tools {...props} activeFile="readme.md" />);
    await waitFor(() => expect(field.value).toBe('# Agent edit'));
    page.rerender(<Tools {...props} />);
    fireEvent.change(field, { target: { value: '# My edits' } });
    page.rerender(<Tools {...props} activeFile="readme.md" />);
    expect(api.mock.calls.filter(([op]) => op === 'tools.read')).toHaveLength(2);
    expect(field.value).toBe('# My edits');
    clickEditor('Save');
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('tools.save', expect.objectContaining({ version: 'v3', text: '# My edits' }))
    );
  });
  it('retains a draft typed while a changed-file request is in flight', async () => {
    const { api, props, page } = setup();
    await choose('readme.md');
    const field = await draft();
    let finish!: () => void;
    api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ text: '# New on PC', version: 'v2' });
        })
    );
    page.rerender(<Tools {...props} activeFile="readme.md" />);
    fireEvent.change(field, { target: { value: '# In progress' } });
    finish();
    await screen.findByText('# New on PC');
    expect(field.value).toBe('# In progress');
    expect((editor().getByText('Save') as HTMLButtonElement).disabled).toBe(true);
  });
  it('warns on reload across hidden phone editors and project switches until saved, scoped to this session', async () => {
    const { page, props } = setup({ studio: false });
    const guard = renderHook((grants: string[]) => useEditorGuard(grants), { initialProps: props.grants });
    const warned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await choose('readme.md');
    expect(warned()).toBe(false);
    fireEvent.change(await draft(), { target: { value: 'preserve me' } });
    page.rerender(<Tools {...props} project="another" />);
    await explorer().findByText('readme.md');
    expect(warned()).toBe(true);
    page.rerender(<div>Chat</div>);
    expect(warned()).toBe(true);
    guard.rerender([...props.grants]);
    expect(warned()).toBe(false);
    guard.rerender(props.grants);
    expect(warned()).toBe(true);
    page.rerender(<Tools {...props} />);
    expect((await draft()).value).toBe('preserve me');
    clickEditor('Save');
    await waitFor(() => expect(warned()).toBe(false));
    fireEvent.change(await draft(), { target: { value: 'another edit' } });
    expect(warned()).toBe(true);
    guard.unmount();
    expect(warned()).toBe(false);
  });
  it('uses a lazy folder tree, switches tabs, preserves a draft, saves only on demand and shows modified files', async () => {
    const opened = vi.fn(),
      edited = vi.fn();
    const { api } = setup({
      onOpenFile: opened,
      onEdited: edited,
      changedFiles: [{ path: 'src/first.ts', status: 'Modified' }],
    });
    await choose('src');
    expect(api.mock.calls.map((c) => c[0])).toEqual(['tools.tree', 'tools.tree']);
    await choose('first.ts');
    expect(explorer().getByLabelText('Modified')).toBeTruthy();
    fireEvent.change(await draft(), { target: { value: 'const x = 2;\n' } });
    await choose('readme.md');
    await waitFor(() => expect(opened).toHaveBeenLastCalledWith('readme.md'));
    fireEvent.click(editor().getByRole('button', { name: /^first\.ts.*Unsaved edits/ }));
    expect((await draft()).value).toBe('const x = 2;\n');
    clickEditor('Save');
    await waitFor(() => expect(edited).toHaveBeenCalledWith('src/first.ts'));
    expect(api).toHaveBeenCalledWith('tools.save', {
      project: 'project-1',
      path: 'src/first.ts',
      version: 'initial',
      text: 'const x = 2;\r\n',
    });
    expect(explorer().getByText('second.ts')).toBeTruthy();
  });
  it('opens a file requested by the overview and allows file comparisons without changing the saved copy', async () => {
    const { api } = setup({ activeFile: 'src/first.ts' });
    fireEvent.change(await draft(), { target: { value: 'new code' } });
    clickEditor('Compare files');
    expect(editor().getByText('Current draft')).toBeTruthy();
    expect(editor().getByText('new code')).toBeTruthy();
    await choose('readme.md');
    await waitFor(() => expect(editor().getByLabelText('Your draft')).toBeTruthy());
    clickEditor('Compare files');
    fireEvent.change(editor().getByLabelText('Compare with'), { target: { value: 'src/first.ts' } });
    expect(editor().getByText('new code')).toBeTruthy();
    expect(api.mock.calls.some((c) => c[0] === 'tools.save')).toBe(false);
  });
  it('confirms discarding dirty tabs and uses Find and Replace without saving or executing prompts', async () => {
    const ask = vi.fn(),
      confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { api } = setup({ ask });
    await choose('readme.md');
    const text = await draft();
    clickEditor('Find and replace');
    fireEvent.change(editor().getByLabelText('Find in file'), { target: { value: 'Original' } });
    fireEvent.change(editor().getByLabelText('Replace with'), { target: { value: 'Revised' } });
    clickEditor('Next match');
    clickEditor('Explain selection');
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('Original'));
    expect(ask.mock.calls[0][0]).not.toContain('title');
    clickEditor('Replace');
    expect(text.value).toBe('# Revised title');
    clickEditor('Close readme.md');
    expect(confirm).toHaveBeenCalled();
    expect((await draft()).value).toBe('# Revised title');
    expect(api.mock.calls.map((c) => c[0])).toEqual(['tools.tree', 'tools.read']);
  });
  it('supports phone navigation, reopening and discarding a dirty file while changing permissions clears drafts', async () => {
    const { page, props } = setup({ studio: false });
    await choose('readme.md');
    fireEvent.change(await draft(), { target: { value: 'draft only' } });
    clickEditor('Show explorer');
    expect(screen.queryByLabelText('Your draft')).toBeNull();
    await choose('Back to readme.md');
    expect((await draft()).value).toBe('draft only');
    page.rerender(<Tools {...props} grants={['files']} />);
    await choose('readme.md');
    expect((await draft()).readOnly).toBe(true);
    expect((await draft()).value).toBe('# Original title');
    expect(screen.queryByText('Save')).toBeNull();
    expect(screen.queryByText('Fix file')).toBeNull();
  });
  it('scopes file search to the expanded folder and allows keyboard renaming', async () => {
    const { api } = setup();
    await choose('src');
    await explorer().findByText('first.ts');
    fireEvent.change(explorer().getByLabelText('Search folder'), { target: { value: 'const' } });
    fireEvent.click(explorer().getByLabelText('Search'));
    const snippet = await explorer().findByText('const x = 1;');
    expect(api).toHaveBeenCalledWith('tools.search', { project: 'project-1', path: 'src', query: 'const' });
    fireEvent.keyDown(snippet, { key: 'F2' });
    fireEvent.change(explorer().getByLabelText('Name'), { target: { value: 'updated.ts' } });
    fireEvent.click(explorer().getByLabelText('Rename'));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('tools.rename', {
        project: 'project-1',
        path: 'src/first.ts',
        next: 'src/updated.ts',
      })
    );
  });
  it('does not perform a drag move until confirmed and uses the existing versioned clipboard route', async () => {
    const { api } = setup();
    const transfer = { setData: vi.fn(), files: [], types: [] };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const source = await explorer().findByText('readme.md');
    const move = () => {
      fireEvent.dragStart(source, { dataTransfer: transfer });
      fireEvent.drop(explorer().getByText('docs'), { dataTransfer: transfer });
    };
    move();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(api.mock.calls.some((c) => c[0] === 'tools.paste')).toBe(false);
    move();
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        'tools.paste',
        expect.objectContaining({
          project: 'project-1',
          path: 'readme.md',
          mode: 'cut',
          next: 'docs/readme.md',
          confirm: 'docs/readme.md',
          version: 'clipboard',
        })
      )
    );
  });
  it('ignores external text and file drops without the separate upload permission', async () => {
    const { api } = setup({ grants: ['files', 'edit'] });
    const target = await explorer().findByText('docs');
    fireEvent.drop(target, { dataTransfer: { files: [new File(['hello'], 'secret.txt')] } });
    fireEvent.drop(target, { dataTransfer: { files: [], getData: () => '/private' } });
    expect(api.mock.calls.map((c) => c[0])).toEqual(['tools.tree']);
  });
});
