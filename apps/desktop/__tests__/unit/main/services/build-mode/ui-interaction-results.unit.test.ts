import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runBuildUiInteractionTestFromTool } from '@main/services/build-mode/runtime-tools';

const browser = vi.hoisted(() => ({
  inspect: vi.fn(),
  load: vi.fn(),
  destroy: vi.fn(),
  getSnapshot: vi.fn(),
}));
vi.mock('@main/services/build-mode/dev-process-manager', () => ({ buildDevProcessManager: { getSnapshot: browser.getSnapshot } }));
vi.mock('@main/services/build-mode/terminal-manager', () => ({ buildTerminalManager: {} }));
vi.mock('@main/services/build-mode/quality-checks', () => ({ runBuildQualityChecks: vi.fn() }));
vi.mock('@main/services/build-mode/git-service', () => ({ readBuildGitSummary: vi.fn() }));
vi.mock('@main/store/buildModePresets', () => ({ listBuildModePresets: vi.fn() }));
vi.mock('electron', () => ({ app: {}, BrowserWindow: class {
  webContents = {
    setWindowOpenHandler() {}, on() {},
    capturePage: async () => { throw new Error('Screenshot unavailable'); },
    executeJavaScriptInIsolatedWorld: browser.inspect,
  };
  loadURL = browser.load;
  destroy = browser.destroy;
  isDestroyed() { return false; }
} }));

describe('UI interaction step results', () => {
  const click = {type: 'click', selector: '#submit'};
  const assertion = {type: 'expect_text', text: 'Submitted'};
  const run = (actions: unknown) => runBuildUiInteractionTestFromTool('agent', '.', actions);
  beforeEach(() => {
    vi.resetAllMocks();
    browser.getSnapshot.mockResolvedValue({runtime: {previewUrl: 'http://localhost:3000'}});
  });

  it('rejects the whole sequence before opening a page when a later action is invalid', async () => {
    for (const invalid of [{type: 'press_key'}, {type: 'type', selector: '#name'}, {type:'expect_text',text:''}, {type:'other'}]) {
      expect(await run([click, invalid])).toMatchObject({ok: false, error: expect.stringContaining('Action 2'), interactionEffects:'none',steps:[]});
    }
    expect(await run(Array(21).fill(click))).toMatchObject({ok:false,interactionEffects:'none',steps:[]});
    expect(browser.getSnapshot).not.toHaveBeenCalled();
  });

  it('returns a pre-dispatch failure and releases the window if the preview fails to load', async () => {
    browser.load.mockRejectedValue(new Error('Cannot load preview'));
    expect(await run([click])).toMatchObject({ok:false, error:'Cannot load preview', interactionEffects:'none', steps:[]});
    expect(browser.inspect).not.toHaveBeenCalled();
    expect(browser.destroy).toHaveBeenCalledOnce();
  });

  it('records a dispatched click and stops before another click when an assertion fails', async () => {
    browser.inspect.mockResolvedValueOnce({ok:true,detail:'Clicked'}).mockResolvedValueOnce(false);
    expect(await run([click, assertion, click])).toMatchObject({ok:true, interactionEffects:'dispatched', steps:[
      {action:'click',ok:true,effect:'dispatched'}, {action:'expect_text',ok:false,effect:'none'},
    ]});
    expect(browser.inspect).toHaveBeenCalledTimes(2);
    expect(browser.destroy).toHaveBeenCalledOnce();
  });

  it('distinguishes a missing target from an interrupted input dispatch', async () => {
    browser.inspect.mockResolvedValueOnce({ok:false,detail:'Target selector not found.'});
    expect(await run([click,click])).toMatchObject({interactionEffects:'none',steps:[{action:'click',ok:false,effect:'none'}]});
    browser.inspect.mockRejectedValueOnce(new Error('Window closed'));
    expect(await run([click,click])).toMatchObject({interactionEffects:'unknown',steps:[{action:'click',ok:false,effect:'unknown'}]});
    expect(browser.inspect).toHaveBeenCalledTimes(2);
  });
});
