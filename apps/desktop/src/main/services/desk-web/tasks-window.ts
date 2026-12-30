import type { BrowserWindow } from 'electron';

let currentWindow: () => BrowserWindow | null = () => null;
export function setWebTaskWindow(getWindow: () => BrowserWindow | null) {
  currentWindow = getWindow;
}

export function notifyWebFolderChange() {
  const window = currentWindow();
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
  try {
    window.webContents.send('folder:changed');
  } catch {
    // A closing renderer must not turn a committed folder move into a failed request.
  }
}

export function notifyWebBuildChange(
  agentId: string,
  run?: { sessionId: string; taskId: string; runId: string; workspace: string }
) {
  const window = currentWindow();
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
    window.webContents.send('build-mode:history:changed', { agentId, ...run });
}

export function taskWindow() {
  const window = currentWindow();
  if (!window || window.isDestroyed() || window.webContents.isDestroyed())
    throw Error('Open OpenDeskMate on the PC to start a task.');
  return window;
}
