// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Tools } from '@renderer/desk-web/Tools';
import type { WebCall } from '@renderer/desk-web/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Build tools in a browser', () => {
  it('reviews a single file and sends the exact version only after discard is confirmed', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.git')
        return {
          isRepository: true,
          branch: 'main',
          commit: 'abc',
          files: [{ relativePath: 'file.txt', status: 'modified' }],
          branches: [],
          conflictedCount: 0,
        };
      if (op === 'tools.checkpoints') return [];
      if (op === 'tools.gitDiscardReview')
        return {
          file: 'file.txt',
          working: 'newer',
          staged: 'index',
          committed: 'older',
          version: 'checked',
        };
      return { message: 'Discarded' };
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(
      <Tools
        call={call as WebCall}
        project="approved"
        grants={['trusted', 'execute', 'files', 'edit', 'approve']}
        lowData={false}
        view="git"
      />
    );
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByText('Review discard'));
    await screen.findByText('newer');
    expect(screen.getByText('index')).toBeTruthy();
    expect(screen.getByText('older')).toBeTruthy();
    fireEvent.click(screen.getByText('Discard this file’s changes'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.some(([op]) => op === 'tools.gitDiscard')).toBe(false);
    await waitFor(() => expect(screen.queryByText('Working…')).toBeNull());
    fireEvent.click(screen.getByText('Discard this file’s changes'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'tools.gitDiscard',
        expect.objectContaining({
          project: 'approved',
          value: 'file.txt',
          version: 'checked',
          confirm: 'gitDiscard',
        })
      )
    );
  });
  it('lists Git backups, recovery details and stash controls without implicitly performing a write', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.git')
        return {
          isRepository: true,
          branch: 'main',
          commit: 'abc',
          files: [],
          branches: [],
          conflictedCount: 0,
        };
      if (op === 'tools.gitBackups') return [{ name: 'backup/old', shortCommit: '0123456' }];
      if (op === 'tools.gitRestoreReview')
        return {
          version: 'v',
          name: 'backup/old',
          target: '0123456',
          files: [{ file: 'removed.txt', action: 'D' }],
        };
      if (op === 'tools.gitReflog')
        return [{ selector: 'HEAD@{0}', hash: 'abc', shortHash: 'abc', message: 'fixture commit' }];
      if (op === 'tools.stashes') return [{ ref: 'stash@{0}', hash: 'stash-hash', message: 'saved' }];
      return [];
    });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <Tools
        call={call as WebCall}
        project="approved"
        grants={['trusted', 'execute', 'files', 'edit', 'approve']}
        lowData={false}
        view="git"
      />
    );
    fireEvent.click(await screen.findByText('List backup branches'));
    fireEvent.click(await screen.findByText('Review restore'));
    await screen.findByText('Delete removed.txt');
    fireEvent.click(screen.getByText('Restore backup'));
    await waitFor(() => expect(screen.queryByText('Working…')).toBeNull());
    fireEvent.click(screen.getByText('Recent Git history'));
    await screen.findByText(/fixture commit/);
    fireEvent.click(screen.getByText('List stashes'));
    fireEvent.click(await screen.findByText('Drop stash@{0}'));
    await waitFor(() => expect(screen.queryByText('Working…')).toBeNull());
    expect(call.mock.calls.some(([op]) => op === 'tools.gitRestoreBackup' || op === 'tools.gitDropStash')).toBe(
      false
    );
  });
  it('uses the panel dimensions for the owned terminal', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.terminals') return [{ id: 'owned', running: true, title: 'Shell' }];
      if (op === 'tools.terminalOutput') return { entries: [], nextCursor: 0 };
      return { ok: true };
    });
    const ui = render(
      <Tools
        call={call as WebCall}
        project="approved"
        grants={['trusted', 'execute', 'terminal']}
        lowData={false}
        view="terminal"
      />
    );
    const fit = await screen.findByText('Fit terminal');
    const pane = ui.container.querySelector('pre')!;
    pane.style.lineHeight = '20px';
    pane.style.padding = '12px';
    Object.defineProperties(pane, { clientWidth: { value: 824 }, clientHeight: { value: 424 } });
    fireEvent.click(fit);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('tools.terminalResize', {
        project: 'approved',
        id: 'owned',
        cols: 100,
        rows: 20,
      })
    );
  });
  it('keeps unsent commands separate when switching and splitting terminal sessions', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.terminals')
        return [
          { id: 'a', title: 'First shell', running: true },
          { id: 'b', title: 'Second shell', running: true },
        ];
      if (op === 'tools.terminalOutput') return { entries: [], nextCursor: 0 };
      return { ok: true };
    });
    render(
      <Tools
        call={call as WebCall}
        project="approved"
        grants={['trusted', 'execute', 'terminal']}
        lowData
        view="terminal"
      />
    );
    fireEvent.change(await screen.findByLabelText('Command'), { target: { value: 'draft for A' } });
    fireEvent.change(screen.getByLabelText('Terminal session'), { target: { value: 'b' } });
    expect((screen.getByLabelText('Command') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'draft for B' } });
    fireEvent.click(screen.getByText('Split view'));
    const a = within(screen.getByRole('region', { name: 'First shell' }));
    const b = within(screen.getByRole('region', { name: 'Second shell' }));
    expect((a.getByLabelText('Command') as HTMLInputElement).value).toBe('draft for A');
    expect((b.getByLabelText('Command') as HTMLInputElement).value).toBe('draft for B');
    fireEvent.click(a.getByText('Run'));
    await waitFor(() => expect((a.getByLabelText('Command') as HTMLInputElement).value).toBe(''));
    expect(call).toHaveBeenCalledWith('tools.terminalRun', {
      id: 'a',
      project: 'approved',
      command: 'draft for A',
    });
    fireEvent.click(b.getByText('Interrupt'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('tools.terminalStop', { id: 'b', project: 'approved' }));
    fireEvent.click(screen.getByText('Single view'));
    expect((screen.getByLabelText('Command') as HTMLInputElement).value).toBe('draft for B');
    expect(call.mock.calls.filter(([op]) => op === 'tools.terminalRun')).toHaveLength(1);
  });
  it('displays the fingerprint and respects a declined agent-wide log clear', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.runtime') return { status: 'running', startedAt: 'today', canClear: true };
      if (op === 'tools.logs') return ['fixture log'];
      if (op === 'tools.presets') return [];
      if (op === 'tools.fingerprint')
        return {
          generatedAt: new Date().toISOString(),
          packageName: 'demo',
          packageVersion: '1.2',
          git: { available: true, branch: 'main', shortCommit: 'abc123' },
          next: { isNextProject: false },
        };
      return true;
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <Tools
        call={call as WebCall}
        project="approved"
        grants={['trusted', 'preview', 'edit', 'execute', 'files']}
        lowData={false}
        view="preview"
      />
    );
    await screen.findByText('running');
    fireEvent.click(screen.getByText('Fingerprint'));
    await screen.findByText(/demo 1.2/);
    await screen.findByText(/abc123/);
    fireEvent.click(screen.getByText('Logs'));
    fireEvent.click(await screen.findByText('Clear agent logs'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(call.mock.calls.some(([op]) => op === 'tools.clearLogs')).toBe(false);
    expect(screen.getByText('fixture log')).toBeTruthy();
  });
  it('keeps clipboard operations inside the current project with a distinct name for a copy', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.tree') return [{ name: 'example.txt' }];
      if (op === 'tools.clipboard') return { version: 'v', count: 1 };
      return { ok: true };
    });
    render(
      <Tools call={call as WebCall} project="approved" grants={['files', 'edit']} lowData={false} view="files" />
    );
    fireEvent.click(await screen.findByText('Copy'));
    fireEvent.click(await screen.findByText('Paste here'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'tools.paste',
        expect.objectContaining({
          project: 'approved',
          version: 'v',
          path: 'example.txt',
          next: 'example copy.txt',
          mode: 'copy',
        })
      )
    );
  });
  it('preserves both sides of a conflicting edit across tool switches in one session only', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.tree') return [{ name: 'note.txt' }];
      if (op === 'tools.read') return { version: 'old', text: 'original\r\n' };
      if (op === 'tools.save') return { version: 'new', conflict: true, text: 'local revision' };
      throw Error(op);
    });
    const props = { call: call as WebCall, project: 'project-a', grants: ['files', 'edit'], lowData: false };
    const view = render(<Tools {...props} view="files" />);
    fireEvent.click(await screen.findByText('note.txt'));
    const draft = (await screen.findByLabelText('Your draft')) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: 'my draft\n' } });
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('local revision');
    expect(call).toHaveBeenCalledWith('tools.save', {
      project: 'project-a',
      path: 'note.txt',
      text: 'my draft\r\n',
      version: 'old',
    });
    view.rerender(<Tools {...props} view="terminal" />);
    view.rerender(<Tools {...props} view="files" />);
    expect(((await screen.findByLabelText('Your draft')) as HTMLTextAreaElement).value).toBe('my draft\n');
    await screen.findByText('local revision');
    view.unmount();
    render(<Tools {...props} grants={['files', 'edit']} view="files" />);
    await screen.findByText('note.txt');
    expect(screen.queryByLabelText('Your draft')).toBeNull();
  });
  it('normalises taps to the actual frame and sends typed text only to its own project and view', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.runtime') return { status: 'running' };
      if (op === 'tools.previewOpen') return { id: 'private-view' };
      if (op === 'tools.frame') return { data: 'data:image/jpeg;base64,ABCD' };
      return true;
    });
    const props = { call: call as WebCall, project: 'approved', grants: ['preview', 'input'], lowData: true };
    const view = render(<Tools {...props} view="preview" />);
    await screen.findByText('running');
    fireEvent.click(screen.getByText('Open live preview'));
    const frame = await screen.findByAltText('Isolated project preview');
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
      width: 200,
      height: 100,
      top: 40,
      left: 30,
    } as DOMRect);
    fireEvent.click(frame, { clientX: 80, clientY: 90 });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('tools.previewInput', {
        project: 'approved',
        id: 'private-view',
        kind: 'tap',
        x: 0.25,
        y: 0.5,
      })
    );
    fireEvent.change(screen.getByLabelText('Text for project'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByText('Type'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('tools.previewInput', {
        project: 'approved',
        id: 'private-view',
        kind: 'text',
        value: 'Hello',
      })
    );
    fireEvent.click(screen.getByText('More keys'));
    fireEvent.click(screen.getByText('Shift+Tab'));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('tools.previewInput', {
        project: 'approved',
        id: 'private-view',
        kind: 'key',
        value: 'Tab',
        reverse: true,
      })
    );
    view.rerender(<Tools {...props} grants={['preview']} view="preview" />);
    expect(screen.queryByLabelText('Text for project')).toBeNull();
    fireEvent.click(frame, { clientX: 80, clientY: 90 });
    view.unmount();
    expect(call.mock.calls.filter(([op]) => op === 'tools.previewInput')).toHaveLength(3);
    expect(call).toHaveBeenCalledWith('tools.previewClose', { project: 'approved', id: 'private-view' });
  });
  it('compares matching frames and annotates full pages locally without project input access', async () => {
    const call = vi.fn(async (op: string) => {
      if (op === 'tools.runtime') return { status: 'running' };
      if (op === 'tools.previewOpen') return { id: 'private-view' };
      if (op === 'tools.frame') return { data: 'data:image/png;base64,ABCD' };
      return true;
    });
    const ctx = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      measureText: () => ({ width: 50 }),
      fillText: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const png = new Blob(['image'], { type: 'image/png' });
    const blob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(png));
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const url = vi.fn(() => 'blob:local-screenshot');
    render(<Tools call={call as WebCall} project="approved" grants={['preview']} lowData view="preview" />);
    await screen.findByText('running');
    fireEvent.click(screen.getByText('Open live preview'));
    await screen.findByAltText('Isolated project preview');
    fireEvent.click(screen.getByText('Keep before'));
    fireEvent.click(await screen.findByText('Compare slider'));
    fireEvent.change(screen.getByLabelText('Before and after divider'), { target: { value: '30' } });
    expect(screen.getByAltText('Project before changes').style.clipPath).toContain('70%');
    fireEvent.click(screen.getByText('Side by side'));
    fireEvent.click(screen.getByText('Full page'));
    const editor = await screen.findByLabelText('Screenshot editor');
    expect(call).toHaveBeenCalledWith('tools.frame', {
      id: 'private-view',
      project: 'approved',
      fullPage: true,
      screenshot: true,
    });
    const count = call.mock.calls.length;
    const image = editor.querySelector('img')!;
    Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 2000 } });
    fireEvent.load(image);
    const canvas = screen.getByLabelText('Screenshot to annotate');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      width: 400,
      height: 1000,
      top: 0,
      left: 0,
    } as DOMRect);
    fireEvent.click(screen.getByText('Highlight'));
    fireEvent.change(screen.getByLabelText('Annotation text'), { target: { value: 'Local note' } });
    // jsdom versions without PointerEvent otherwise discard pointer coordinates.
    fireEvent(canvas, new MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 100, button: 0 }));
    fireEvent(canvas, new MouseEvent('pointerup', { bubbles: true, clientX: 50, clientY: 200, button: 0 }));
    expect(ctx.strokeRect).toHaveBeenLastCalledWith(40, 200, 60, 200);
    expect(ctx.fillText).toHaveBeenCalledWith(
      'Local note',
      expect.any(Number),
      expect.any(Number),
      expect.any(Number)
    );
    try {
      Object.defineProperty(URL, 'createObjectURL', { value: url, configurable: true });
      fireEvent.click(screen.getByText('Download PNG'));
      await waitFor(() => expect(download).toHaveBeenCalled());
      expect(blob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
      expect(url).toHaveBeenCalledWith(png);
      expect(download.mock.instances[0]).toHaveProperty('download', 'project-full-page.png');
    } finally {
      if (original) Object.defineProperty(URL, 'createObjectURL', original);
      else Reflect.deleteProperty(URL, 'createObjectURL');
    }
    fireEvent.click(screen.getByText('Undo'));
    expect((screen.getByText('Clear marks') as HTMLButtonElement).disabled).toBe(true);
    expect(call.mock.calls).toHaveLength(count);
    fireEvent.click(screen.getByText('Close editor'));
    await screen.findByAltText('Isolated project preview');
    expect(call.mock.calls.some(([op]) => op === 'tools.previewInput')).toBe(false);
  });
  it('respects a declined push confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const call = vi.fn(async (op: string) =>
      op === 'tools.git' ? { branch: 'main', commit: 'head', isRepository: true, branches: [], files: [] } : []
    );
    render(
      <Tools
        call={call as WebCall}
        project="approved"
        grants={['files', 'execute', 'trusted', 'push', 'edit']}
        lowData={false}
        view="git"
      />
    );
    fireEvent.click(await screen.findByText('Push'));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(call.mock.calls.some(([op]) => op === 'tools.gitPush')).toBe(false);
  });
  it('shows an explanation instead of creating a shell when trust is missing', async () => {
    const call = vi.fn();
    render(
      <Tools call={call} project="approved" grants={['terminal', 'execute']} lowData={false} view="terminal" />
    );
    expect(screen.getByText(/needs trusted access/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });
});
