import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const { checkProfile, closeAndWait, conversationMessages, requireSeedTranscript, runWithCleanup, smokeEnvironment, usesInstalledProfile, waitForCompletedTask } = require('../../../scripts/smoke-windows-package.cjs');
const { verifiedEvents } = require('../../../scripts/windows-harness-evidence.cjs');
const hosted = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows' };
const success = { code: 0, signal: null };
const closed = new Error('Target page, context or browser has been closed');

function browser(send: () => Promise<void>) {
  return { newBrowserCDPSession: async () => ({ send }) };
}

describe('Windows release smoke', () => {
  it('retains the original assertion when cleanup also fails and surfaces cleanup-only failures', async () => {
    const assertion = new Error('Stored conversation mismatch');
    const disconnect = new Error('Timed out disconnecting the smoke test browser');
    const cleanup = vi.fn().mockRejectedValue(disconnect);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(runWithCleanup(async () => { throw assertion; }, cleanup)).rejects.toBe(assertion);
      expect(warning).toHaveBeenCalledWith('Additional smoke test cleanup failure:', disconnect);
      await expect(runWithCleanup(async () => {}, cleanup)).rejects.toBe(disconnect);
      expect(cleanup).toHaveBeenCalledTimes(2);
      expect(warning).toHaveBeenCalledTimes(1);
    } finally {
      warning.mockRestore();
    }
  });

  it('accepts a target closing before its acknowledgement only with a clean exit', async () => {
    const target = browser(async () => { throw closed; });
    await expect(closeAndWait(target, Promise.resolve(success), 500)).resolves.toBeUndefined();
    await expect(closeAndWait(target, Promise.resolve({ code: 1, signal: null }), 500)).rejects.toThrow('code 1');
    await expect(closeAndWait(target, Promise.resolve({ code: null, signal: 'SIGTERM' }), 500)).rejects.toThrow('SIGTERM');
    const invalid = browser(async () => { throw new Error('Invalid protocol method'); });
    await expect(closeAndWait(invalid, Promise.resolve(success), 500)).rejects.toThrow('Invalid protocol method');
  });

  it('bounds creating the session, sending Browser.close and waiting for process exit', async () => {
    vi.useFakeTimers();
    try {
      const stalled = () => new Promise<never>(() => {});
      for (const [target, exit] of [
        [{ newBrowserCDPSession: stalled }, Promise.resolve(success)],
        [browser(stalled), Promise.resolve(success)],
        [browser(async () => {}), stalled()],
      ]) {
        const failed = expect(closeAndWait(target, exit, 500)).rejects.toThrow('failed to exit in time');
        await vi.advanceTimersByTimeAsync(500);
        await failed;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('awaits storage reads and returns the same completed snapshot containing the final answer', async () => {
    let finishRead!: (value: { status: string }) => void;
    const pendingRead = new Promise(resolve => { finishRead = resolve; });
    const completed = { status: 'completed', messages: [{ type: 'assistant', content: 'Finished' }] };
    const read = vi.fn()
      .mockReturnValueOnce(pendingRead)
      .mockResolvedValueOnce({ status: 'running', messages: [] })
      .mockResolvedValueOnce(completed);
    const result = waitForCompletedTask(read, 1000, 1);
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(1);
    finishRead({ status: 'pending' });
    await expect(result).resolves.toBe(completed);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('fails immediately on terminated tasks and bounds stalled storage reads', async () => {
    for (const status of ['failed', 'cancelled', 'interrupted']) {
      const read = vi.fn().mockResolvedValue({ status });
      await expect(waitForCompletedTask(read, 1000, 1)).rejects.toThrow(status);
      expect(read).toHaveBeenCalledTimes(1);
    }
    await expect(waitForCompletedTask(() => new Promise(() => {}), 25, 1)).rejects.toThrow('Timed out');
    await expect(waitForCompletedTask(() => Promise.resolve({ status: 'running' }), 25, 1)).rejects.toThrow('Timed out');
  });

  it('keeps GitHub and signing credentials out of the launched app', () => {
    const base = {
      Path: 'C:/mock/bin', GH_TOKEN: 'fixture', Github_Token: 'fixture', WIN_CSC_LINK: 'fixture',
      WIN_CSC_KEY_PASSWORD: 'fixture', CSC_LINK: 'fixture', CSC_KEY_PASSWORD: 'fixture', ACTIONS_RUNTIME_TOKEN: 'fixture',
    };
    expect(smokeEnvironment(base, { E2E_MOCK_TASK_EVENTS: '0' })).toEqual({
      Path: 'C:/mock/bin', E2E_MOCK_TASK_EVENTS: '0', CLEAN_START: '0',
    });
  });

  it('requires the real local model reply to follow the saved user prompt before upgrade', () => {
    const prompt = 'Verify my saved chat';
    const answer = 'Loopback reply with a unique marker';
    const user = { type: 'user', content: prompt };
    const assistant = { type: 'assistant', content: answer };
    expect(requireSeedTranscript({ messages: [user, assistant] }, prompt, answer)).toEqual([user, assistant]);
    expect(() => requireSeedTranscript({ messages: [user] }, prompt, answer)).toThrow('exact reply');
    expect(() => requireSeedTranscript({ messages: [assistant, user] }, prompt, answer)).toThrow('exact reply');
    expect(() => requireSeedTranscript({ messages: [user, { type: 'assistant', content: 'Mock response' }] }, prompt, answer)).toThrow('exact reply');
  });

  it('preserves ordered user and assistant messages as the older version saved them', () => {
    const user = { type: 'user', content: 'Please update this project' };
    const assistant = { type: 'assistant', content: 'I updated the project' };
    expect(conversationMessages({ messages: [user, { type: 'tool', content: 'Read' }, assistant] })).toEqual([user, assistant]);
    expect(conversationMessages({ messages: [user] })).toEqual([user]);
  });

  it('restricts the installed profile to the explicitly selected Windows test environment', () => {
    for (const action of ['seed', 'seed-lab', 'preserve']) {
      expect(usesInstalledProfile(undefined, action, 'win32', {})).toBe(false);
      expect(usesInstalledProfile('--installed-default-profile', action, 'win32', hosted)).toBe(true);
      expect(() => usesInstalledProfile('--installed-default-profile', action, 'win32', {})).toThrow();
      expect(() => usesInstalledProfile('--installed-default-profile', action, 'win32', { ...hosted, RUNNER_ENVIRONMENT: 'self-hosted' })).toThrow();
      expect(usesInstalledProfile('--disposable-vm-default-profile', action, 'win32', {})).toBe(true);
      expect(() => usesInstalledProfile('--disposable-vm-default-profile', action, 'linux', hosted)).toThrow();
    }
    expect(usesInstalledProfile(undefined, 'portable', 'win32', hosted)).toBe(false);
    for (const scope of ['--installed-default-profile', '--disposable-vm-default-profile', '--unknown']) {
      expect(() => usesInstalledProfile(scope, 'portable', 'win32', hosted)).toThrow();
    }
  });

  it('requires an independently hashed terminal event for the exact original trial and evidence', () => {
    const row = { id: 'original', state: 'inconclusive', digest: 'candidate', evidenceDigest: 'original observations' };
    const body = JSON.stringify({ seq: 1, previous: null, trialId: row.id, action: row.state,
      candidateDigest: row.digest, evidenceDigest: row.evidenceDigest });
    const digest = createHash('sha256').update(body).digest('hex');
    const manifest = JSON.stringify({ head: digest, events: [{ body, digest }] });
    expect(verifiedEvents(manifest, row)).toEqual([digest]);
    expect(() => verifiedEvents(manifest, { ...row, id: 'replacement' })).toThrow();
    expect(() => verifiedEvents(manifest, { ...row, evidenceDigest: 'replaced' })).toThrow();
    expect(() => verifiedEvents(manifest.replace('original observations', 'tampered'), row)).toThrow();
    expect(() => verifiedEvents(JSON.stringify({ head: digest, events: [] }), row)).toThrow();
  });

  it('only admits a clean installation on a hosted Windows account using its default profile', () => {
    expect(usesInstalledProfile('--installed-default-profile', 'clean-install', 'win32', hosted)).toBe(true);
    for (const scope of [undefined, '--disposable-vm-default-profile']) {
      expect(() => usesInstalledProfile(scope, 'clean-install', 'win32', hosted)).toThrow('fresh hosted Windows');
    }
    expect(() => usesInstalledProfile('--installed-default-profile', 'clean-install', 'win32',
      { ...hosted, RUNNER_ENVIRONMENT: 'self-hosted' })).toThrow();
  });

  it('requires first-run onboarding, the default settings and an empty conversation list', async () => {
    const settings = { onboardingComplete: false, debugMode: false, workspaceRoot: null };
    const waitFor = vi.fn().mockResolvedValue(undefined);
    const getByRole = vi.fn(() => ({ waitFor }));
    const evaluate = vi.fn().mockResolvedValue({ settings, tasks: [] });
    const check = () => checkProfile({ getByRole, evaluate }, 'test/profile', 'clean-install');
    await check();
    expect(getByRole).toHaveBeenCalledWith('heading', { name: 'Welcome to Open Deskmate', exact: true });
    for (const previous of [{ onboardingComplete: true }, { workspaceRoot: 'existing' }, { debugMode: true }]) {
      evaluate.mockResolvedValueOnce({ settings: { ...settings, ...previous }, tasks: [] });
      await expect(check()).rejects.toThrow();
    }
    evaluate.mockResolvedValueOnce({ settings, tasks: [{ id: 'existing' }] });
    await expect(check()).rejects.toThrow('previous conversations');
    waitFor.mockRejectedValueOnce(new Error('welcome screen missing'));
    await expect(check()).rejects.toThrow('welcome screen missing');
  });
});
