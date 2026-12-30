/**
 * TaskManager - Manages multiple concurrent OpenCode CLI task executions
 *
 * This class implements a process manager pattern to support true parallel
 * session execution. Each task gets its own OpenCodeAdapter instance with
 * isolated PTY process, state, and event handling.
 */

import { app } from 'electron';
import { getWebRun } from '../services/desk-web/tasks-policy';
import { OpenCodeAdapter, isOpenCodeCliInstalled, OpenCodeCliNotFoundError } from './adapter';
import { getSkillsPath } from './config-generator';
import { getNpxPath, getBundledNodePaths, getNpmPath, getNodePath } from '../utils/bundled-node';
import { getBrowserProfile } from '../store/appSettings';
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { resolveTsxCli } from '../utils/tsx-cli';
import fs from 'fs';
import os from 'os';
import { detectTaskNeedsBrowser } from '../services/task-intent';
import { buildDeliverableRepair, prepareBuildDeliverables, verifyBuildDeliverables } from '../services/build-mode/deliverable-contract';
import { prepareAnswerVerifier } from '../services/answer-contract';
import { getBuildReviewRequirement, MissingBuildInputError } from '../services/build-mode/task-scope';
import { inspectEditBoundary, prepareEditBoundary } from '../services/build-mode/scope-drift';
import { randomUUID } from 'node:crypto';
import { finishRecordedBuild } from '../services/harness-lab/recorded-builds';
import { resolveBuildHarnessForTask, watchBuildCanary } from '../services/harness-lab/task-version';
import type {
  TaskConfig,
  Task,
  TaskResult,
  TaskStatus,
  OpenCodeMessage,
  PermissionRequest,
} from '@accomplish/shared';

let devBrowserChildPid: number | null = null;

function killProcessTree(pid: number): void {
  if (!Number.isFinite(pid) || pid <= 0) return;
  try {
    if (process.platform === 'win32') {
      // Kill node + any spawned Chromium processes.
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      return;
    }
    // On POSIX, try to kill the entire process group first (spawned with detached: true).
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      process.kill(pid, 'SIGTERM');
    }
  } catch (err) {
    console.warn('[TaskManager] Failed to kill process tree:', pid, err);
  }
}

export function stopDevBrowserServer(): void {
  if (devBrowserChildPid) {
    console.log('[TaskManager] Stopping dev-browser server (pid:', devBrowserChildPid, ')');
    killProcessTree(devBrowserChildPid);
    devBrowserChildPid = null;
  }
}

/**
 * Check if system Chrome is installed
 */
function isSystemChromeInstalled(): boolean {
  if (process.platform === 'darwin') {
    return fs.existsSync('/Applications/Google Chrome.app');
  } else if (process.platform === 'win32') {
    // Check common Windows Chrome locations
    const programFiles = process.env['PROGRAMFILES'] || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    return (
      fs.existsSync(path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe')) ||
      fs.existsSync(path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    );
  }
  // Linux - check common paths
  return fs.existsSync('/usr/bin/google-chrome') || fs.existsSync('/usr/bin/chromium-browser');
}

function getDevBrowserDataDirs(): string[] {
  const homeDir = os.homedir();
  const dirs = new Set<string>();

  if (process.platform === 'darwin') {
    dirs.add(path.join(homeDir, 'Library', 'Application Support', 'Accomplish', 'dev-browser'));
  } else if (process.platform === 'win32') {
    dirs.add(path.join(process.env.APPDATA || homeDir, 'Accomplish', 'dev-browser'));
  } else {
    dirs.add(path.join(homeDir, '.accomplish', 'dev-browser'));
  }

  if (app.isReady()) {
    dirs.add(path.join(app.getPath('userData'), 'dev-browser'));
  }

  return Array.from(dirs);
}

function getPreferredDevBrowserPlaywrightDir(): string | null {
  const dataDirs = getDevBrowserDataDirs();
  const dataDir = dataDirs.length > 0 ? dataDirs[0] : null;
  return dataDir ? path.join(dataDir, 'playwright-browsers') : null;
}

/**
 * Check if Playwright Chromium is installed
 */
function isPlaywrightInstalled(): boolean {
  const homeDir = os.homedir();
  const possiblePaths = new Set<string>();

  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    possiblePaths.add(process.env.PLAYWRIGHT_BROWSERS_PATH);
  }

  for (const dataDir of getDevBrowserDataDirs()) {
    possiblePaths.add(path.join(dataDir, 'playwright-browsers'));
  }

  possiblePaths.add(path.join(homeDir, 'Library', 'Caches', 'ms-playwright')); // macOS
  possiblePaths.add(path.join(homeDir, '.cache', 'ms-playwright')); // Linux

  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    possiblePaths.add(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
  }

  for (const playwrightDir of possiblePaths) {
    if (fs.existsSync(playwrightDir)) {
      try {
        const entries = fs.readdirSync(playwrightDir);
        if (entries.some((entry) => entry.startsWith('chromium'))) {
          return true;
        }
      } catch {
        continue;
      }
    }
  }
  return false;
}

/**
 * Install Playwright Chromium browser.
 * Returns a promise that resolves when installation is complete.
 * Uses bundled Node.js to ensure it works in packaged app.
 */
async function installPlaywrightChromium(
  onProgress?: (message: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const skillsPath = getSkillsPath();
    const devBrowserDir = path.join(skillsPath, 'dev-browser');

    // Use bundled npx for packaged app compatibility
    const npxPath = getNpxPath();
    const bundledPaths = getBundledNodePaths();

    console.log(`[TaskManager] Installing Playwright Chromium using bundled npx: ${npxPath}`);
    onProgress?.('Downloading browser...');

    // Build environment with bundled node in PATH
    let spawnEnv: NodeJS.ProcessEnv = { ...process.env };
    if (bundledPaths) {
      const delimiter = process.platform === 'win32' ? ';' : ':';
      spawnEnv.PATH = `${bundledPaths.binDir}${delimiter}${process.env.PATH || ''}`;
    }
    const preferredPlaywrightDir = getPreferredDevBrowserPlaywrightDir();
    if (preferredPlaywrightDir) {
      spawnEnv.PLAYWRIGHT_BROWSERS_PATH = preferredPlaywrightDir;
    }

    const child = spawn(npxPath, ['playwright', 'install', 'chromium'], {
      cwd: devBrowserDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: spawnEnv,
      windowsHide: true,
    });

    child.stdout?.on('data', (data: Buffer) => {
      const line = data.toString().trim();
      if (line) {
        console.log(`[Playwright Install] ${line}`);
        // Send progress info: percentage updates and "Downloading X" messages
        if (line.includes('%') || line.toLowerCase().startsWith('downloading')) {
          onProgress?.(line);
        }
      }
    });

    child.stderr?.on('data', (data: Buffer) => {
      const line = data.toString().trim();
      if (line) {
        console.log(`[Playwright Install] ${line}`);
      }
    });

    child.on('close', (code) => {
      if (code === 0) {
        console.log('[TaskManager] Playwright Chromium installed successfully');
        onProgress?.('Browser installed successfully!');
        resolve();
      } else {
        reject(new Error(`Playwright install failed with code ${code}`));
      }
    });

    child.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Ensure the dev-browser server is running.
 * Called before starting tasks to pre-warm the browser.
 *
 * If neither system Chrome nor Playwright is installed, downloads Playwright first.
 *
 * Note: We don't check if server is already running via fetch() because
 * that triggers macOS "Local Network" permission dialog. Instead, we just
 * spawn server.sh which handles the "already running" case internally.
 */
async function ensureDevBrowserServer(
  onProgress?: (progress: { stage: string; message?: string }) => void
): Promise<void> {
  const preferSystemChrome = process.platform !== 'win32';
  // Check if we have a browser available
  const hasChrome = preferSystemChrome && isSystemChromeInstalled();
  const hasPlaywright = isPlaywrightInstalled();

  console.log(
    `[TaskManager] Browser check: Chrome=${hasChrome}, Playwright=${hasPlaywright}, preferSystemChrome=${preferSystemChrome}`
  );

  // If no browser available, install Playwright first
  if (!hasChrome && !hasPlaywright) {
    console.log('[TaskManager] No browser available, installing Playwright Chromium...');
    onProgress?.({
      stage: 'setup',
      message: 'Chrome not found. Downloading browser (one-time setup, ~2 min)...',
    });

    try {
      await installPlaywrightChromium((msg) => {
        onProgress?.({ stage: 'setup', message: msg });
      });
    } catch (error) {
      console.error('[TaskManager] Failed to install Playwright:', error);
      // Don't throw - let agent handle the failure
    }
  }

  // First check if server is already running (fast path)
  try {
    const res = await fetch('http://127.0.0.1:9224', { signal: AbortSignal.timeout(2000) });
    if (res.ok) {
      console.log('[TaskManager] dev-browser server already running');
      return;
    }
  } catch {
    // Server not running, continue to start it
    console.log('[TaskManager] dev-browser server not running, starting...');
  }

  // Now start the server
  try {
    const skillsPath = getSkillsPath();
    const devBrowserDir = path.join(skillsPath, 'dev-browser');
    const serverScriptPath = path.join(devBrowserDir, 'scripts', 'start-server.ts');
    if (!fs.existsSync(serverScriptPath)) {
      console.error('[TaskManager] dev-browser start-server.ts not found:', serverScriptPath);
      throw new Error(`dev-browser start-server.ts not found: ${serverScriptPath}`);
    }

    // Build environment with bundled Node.js in PATH
    const bundledPaths = getBundledNodePaths();
    let spawnEnv: NodeJS.ProcessEnv = { ...process.env };
    if (bundledPaths) {
      const delimiter = process.platform === 'win32' ? ';' : ':';
      spawnEnv.PATH = `${bundledPaths.binDir}${delimiter}${process.env.PATH || ''}`;
      spawnEnv.NODE_BIN_PATH = bundledPaths.binDir;
    } else {
      console.warn('[TaskManager] Bundled Node.js not found. Falling back to system Node.');
    }
    spawnEnv.DEV_BROWSER_USE_SYSTEM_CHROME = preferSystemChrome ? 'true' : 'false';
    spawnEnv.DEV_BROWSER_PROFILE = getBrowserProfile();

    if (process.platform === 'win32') {
      const nodeModulesDir = path.join(devBrowserDir, 'node_modules');
      if (!fs.existsSync(nodeModulesDir)) {
        console.log('[TaskManager] dev-browser dependencies not found. Installing...');
        const npmPath = getNpmPath();
        const installResult = spawnSync(npmPath, ['install'], {
          cwd: devBrowserDir,
          env: spawnEnv,
          shell: true,
          stdio: 'inherit',
          windowsHide: true,
        });
        if (installResult.status !== 0) {
          console.warn('[TaskManager] dev-browser npm install failed; server may not start.');
        }
      }

      const tsxCli = resolveTsxCli(devBrowserDir);
      if (!tsxCli) {
        console.error('[TaskManager] tsx CLI not found in dev-browser node_modules.');
        throw new Error('tsx CLI not found in dev-browser node_modules. Run: npm install in the dev-browser skill folder');
      }

      const nodePath = bundledPaths?.nodePath || getNodePath();
      const logPath = path.join(app.getPath('userData'), 'dev-browser.log');
      const logFd = fs.openSync(logPath, 'a');
      console.log('[TaskManager] dev-browser log file:', logPath);

      const child = spawn(nodePath, [tsxCli, serverScriptPath], {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        cwd: devBrowserDir,
        env: spawnEnv,
        windowsHide: true,
      });
      devBrowserChildPid = child.pid ?? null;
      fs.closeSync(logFd);

      // Track if child exits early (before server is ready)
      let earlyExit = false;
      let exitCode: number | null = null;
      child.on('error', (error) => {
        console.error('[TaskManager] Failed to spawn dev-browser server:', error);
        earlyExit = true;
      });
      child.on('exit', (code) => {
        exitCode = code;
        if (code !== 0 && code !== null) {
          console.error(`[TaskManager] dev-browser server exited early with code ${code}`);
          earlyExit = true;
        }
      });
      child.unref();

      // Give the process a moment to fail fast if there's a startup error
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (earlyExit) {
        throw new Error(`dev-browser server failed to start (exit code: ${exitCode}). Check ${logPath} for details.`);
      }
    } else {
      const serverScript = path.join(devBrowserDir, 'server.sh');
      const logPath = path.join(app.getPath('userData'), 'dev-browser.log');
      const logFd = fs.openSync(logPath, 'a');
      console.log('[TaskManager] dev-browser log file:', logPath);

      const child = spawn('bash', [serverScript], {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        cwd: devBrowserDir,
        env: spawnEnv,
        windowsHide: true,
      });
      fs.closeSync(logFd);
      devBrowserChildPid = child.pid ?? null;
      child.on('error', (error) => {
        console.error('[TaskManager] Failed to spawn dev-browser server:', error);
      });
      child.unref();
    }

    console.log('[TaskManager] Dev-browser server spawn initiated');

    if (process.platform === 'win32') {
      const ready = await waitForDevBrowserServer(onProgress);
      if (!ready) {
        throw new Error('dev-browser server failed to start');
      }
    }
  } catch (error) {
    console.error('[TaskManager] Failed to start dev-browser server:', error);
    throw error;
  }
}

async function waitForDevBrowserServer(
  onProgress?: (progress: { stage: string; message?: string }) => void
): Promise<boolean> {
  const url = 'http://127.0.0.1:9224';
  const maxAttempts = 30;
  const delayMs = 1000;

  console.log('[TaskManager] Waiting for dev-browser server...');
  onProgress?.({ stage: 'setup', message: 'Starting browser automation server...' });

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (res.ok) {
        console.log('[TaskManager] dev-browser server is ready.');
        onProgress?.({ stage: 'setup', message: 'Browser automation server is ready.' });
        return true;
      }
    } catch {
      // Ignore and retry.
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  console.warn('[TaskManager] dev-browser server did not become ready in time.');
  onProgress?.({
    stage: 'setup',
    message: 'Browser automation server is still starting. First run may take longer.',
  });
  return false;
}

/**
 * Callbacks for task events - scoped to a specific task
 */
export interface TaskCallbacks {
  onMessage: (message: OpenCodeMessage) => void;
  onProgress: (progress: { stage: string; message?: string }) => void;
  onPermissionRequest: (request: PermissionRequest) => void;
  onComplete: (result: TaskResult) => void;
  onError: (error: Error) => void;
  onStatusChange?: (status: TaskStatus) => void;
  onDebug?: (log: { type: string; message: string; data?: unknown }) => void;
}

/**
 * Internal representation of a managed task
 */
interface ManagedTask {
  pendingCleanup?: Promise<void>;
  verification?: AbortController;
  stopRequested?: boolean;
  taskId: string;
  adapter: OpenCodeAdapter;
  config: TaskConfig;
  callbacks: TaskCallbacks;
  cleanup: () => void;
  createdAt: Date;
}

/**
 * Queued task waiting for execution
 */
interface QueuedTask {
  taskId: string;
  config: TaskConfig;
  callbacks: TaskCallbacks;
  createdAt: Date;
}

/**
 * Default maximum number of concurrent tasks
 * Can be configured via constructor
 */
const DEFAULT_MAX_CONCURRENT_TASKS = 10;

/**
 * TaskManager manages OpenCode CLI task executions with parallel execution
 *
 * Multiple tasks can run concurrently up to maxConcurrentTasks.
 * Each task gets its own isolated PTY process and browser pages (prefixed with task ID).
 */
export class TaskManager {
  private activeTasks: Map<string, ManagedTask> = new Map();
  private taskQueue: QueuedTask[] = [];
  private admitting = new Set<string>();
  private maxConcurrentTasks: number;

  constructor(options?: { maxConcurrentTasks?: number }) {
    this.maxConcurrentTasks = options?.maxConcurrentTasks ?? DEFAULT_MAX_CONCURRENT_TASKS;
  }

  /**
   * Start a new task. Multiple tasks can run in parallel up to maxConcurrentTasks.
   * If at capacity, new tasks are queued and start automatically when a task completes.
   */
  async startTask(
    taskId: string,
    config: TaskConfig,
    callbacks: TaskCallbacks
  ): Promise<Task> {
    if (this.admitting.has(taskId) || this.activeTasks.has(taskId) || this.taskQueue.some(q => q.taskId === taskId)) {
      throw new Error(`Task ${taskId} is already running or queued`);
    }
    this.admitting.add(taskId);
    try {
      if (!await isOpenCodeCliInstalled()) throw new OpenCodeCliNotFoundError();
      await resolveBuildHarnessForTask(taskId, config, true);
      if (this.activeTasks.size >= this.maxConcurrentTasks) {
        return this.queueTask(taskId, config, callbacks);
      }
      return this.executeTask(taskId, config, callbacks);
    } finally {
      this.admitting.delete(taskId);
    }
  }

  /**
   * Queue a task for later execution
   */
  private queueTask(
    taskId: string,
    config: TaskConfig,
    callbacks: TaskCallbacks
  ): Task {
    // Check queue limit (allow same number of queued tasks as max concurrent)
    if (this.taskQueue.length >= this.maxConcurrentTasks) {
      throw new Error(
        `Maximum queued tasks (${this.maxConcurrentTasks}) reached. Please wait for tasks to complete.`
      );
    }

    const queuedTask: QueuedTask = {
      taskId,
      config,
      callbacks,
      createdAt: new Date(),
    };

    this.taskQueue.push(queuedTask);
    console.log(`[TaskManager] Task ${taskId} queued. Queue length: ${this.taskQueue.length}`);

    // Return a task object with 'queued' status
    return {
      id: taskId,
      prompt: config.prompt,
      agentId: config.agentId,
      status: 'queued',
      messages: [],
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Execute a task immediately (internal)
   */
  private async executeTask(
    taskId: string,
    config: TaskConfig,
    callbacks: TaskCallbacks
  ): Promise<Task> {
    const needsBrowser = !getWebRun(config)?.tools && detectTaskNeedsBrowser(config);
    const runtimeConfig: TaskConfig = {
      ...config,
      requiresBrowser: needsBrowser,
    };

    // Create a new adapter instance for this task
    let adapter = new OpenCodeAdapter(taskId);
    let contract: Awaited<ReturnType<typeof prepareBuildDeliverables>>;
    let repairChecks: TaskResult['buildDeliverableChecks'];
    const repeatedIssues = new Map<string, number>();
    const repairAttempts = new Map<string, number>();
    const schema = runtimeConfig.chatDelivery?.answerSchema ?? runtimeConfig.outputSchema;
    const answerParts = new Map<string,string>();
    let answerMessage: string | undefined, overAnswerLimit = false, answerChars = 0;
    let verifyAnswer: ReturnType<typeof prepareAnswerVerifier> | undefined;
    let ownerReview: (Pick<NonNullable<TaskResult['buildReview']>, 'checkpoint' | 'criterion' | 'scopeChangeFingerprint'>) | undefined;
    let editBoundary: Awaited<ReturnType<typeof prepareEditBoundary>>;
    let terminal = false;
    const canary = watchBuildCanary(taskId, config);
    let delivered = false;

    // Wire up event listeners
    const onMessage = (message: OpenCodeMessage) => {
      if (verifyAnswer) {
        if (message.type === 'tool_use' || message.type === 'tool_result' || message.type === 'tool_call'
            || message.type === 'text' && message.part.messageID !== answerMessage) {
          answerParts.clear(); answerChars = 0; overAnswerLimit = false;
        }
        if (message.type === 'text') {
          answerMessage = message.part.messageID;
          answerChars += message.part.text.length - (answerParts.get(message.part.id)?.length ?? 0);
          if (answerChars > 256 * 1024 || answerParts.size > 256) overAnswerLimit = true;
          if (!overAnswerLimit) answerParts.set(message.part.id,message.part.text);
        }
      }
      callbacks.onMessage(message);
    };

    const onProgress = (progress: { stage: string; message?: string }) => {
      callbacks.onProgress(progress);
    };

    const onPermissionRequest = (request: PermissionRequest) => {
      callbacks.onPermissionRequest(request);
    };

    const completionCleanupDelayMs = 150;
    const scheduleCleanup = () => {
      managedTask.pendingCleanup ??= new Promise<void>((resolve) => {
        setTimeout(() => {
          try {
            if (this.activeTasks.get(taskId) !== managedTask) return;
            this.cleanupTask(taskId);
            this.processQueue();
          } finally {
            resolve();
          }
        }, completionCleanupDelayMs);
      });
    };

    const finish = (result: TaskResult) => {
      if (delivered || this.activeTasks.get(taskId) !== managedTask) return;
      delivered = true;
      if (result.status === 'success' && ownerReview) {
        result = { ...result, status: 'interrupted', error: 'Build awaits your review of the approved acceptance criterion.',
          buildReview: { ...ownerReview, id: randomUUID(), status: 'pending' } };
      }
      if (result.buildCheckRepair) {
        result = { ...result };
        delete result.buildCheckRepair;
        delete result.buildRepairKey;
        delete result.buildPendingChecks;
      }
      if (repairAttempts.size) {
        // A no-dispatch receipt from a repair describes only that turn.
        result = { ...result, buildNoRequestsDispatched: undefined,
          buildDeliverableChecks: result.buildDeliverableChecks ?? repairChecks };
      }
      canary?.(result);
      if (config.buildMode && config.privacyMode !== 'incognito') finishRecordedBuild(taskId, result);
      callbacks.onComplete(result);
      scheduleCleanup();
    };

    const continueBuildRepair = async (result: TaskResult, prompt: string, progress: string, key: string, allowFreshSession = false) => {
      const sessionId = result.sessionId || adapter.getSessionId() || undefined;
      const attempts = repairAttempts.get(key) ?? 0;
      if (!runtimeConfig.buildMode || managedTask.stopRequested || (!sessionId && !allowFreshSession)
          || result.recoveryHold || result.buildRecoveryReview?.kind === 'action-effects' || result.buildReview
          || result.buildMissingInputs?.length || result.buildNoRequestsDispatched) {
        finish(result);
        return;
      }
      // Changing edit hashes alone cannot demonstrate progress on the same blocker.
      const issue = result.error ?? key;
      const repeats = repeatedIssues.get(issue) ?? 0;
      if (attempts >= (result.buildCheckRepair ? 2 : 1) || (result.buildCheckRepair && repeats >= 3)) {
        finish(result.buildCheckRepair ? { ...result, error: 'Build paused after repeated recovery turns ended with the same unresolved issue. ' + (result.error ?? '') } : result);
        return;
      }
      try {
        const drift = editBoundary && await inspectEditBoundary(editBoundary);
        if (this.activeTasks.get(taskId) !== managedTask) return;
        if (managedTask.stopRequested) { finish({ ...result, status:'interrupted' }); return; }
        if (drift) {
          // A final acceptance review could mark this unfinished task complete.
          // Preserve the failed checks while the owner reviews the changed scope.
          finish({ ...result, status:'interrupted', error:[result.error, drift.explanation].filter(Boolean).join('\n\n') });
          return;
        }
        cleanup();
        adapter = new OpenCodeAdapter(taskId);
        managedTask.adapter = adapter;
        attachListeners();
        terminal = false;
        repairAttempts.set(key, attempts + 1);
        repeatedIssues.set(issue, repeats + 1);
        if (attempts || repeats) prompt += result.buildRepairKey === 'missing-final-reply'
          ? '\nThe last turn also ended without an answer. Summarize the confirmed results and identify any work still outstanding.'
          : '\nThe previous approach left the same issue unresolved. Use a different source of evidence or a different repair, then verify the result. If progress is impossible, explain the specific blocker and what you verified.';
        answerParts.clear(); answerMessage = undefined; overAnswerLimit = false; answerChars = 0;
        callbacks.onProgress({ stage: 'working', message: progress });
        if (managedTask.stopRequested || this.activeTasks.get(taskId) !== managedTask) {
          finish({ ...result, status:'interrupted' });
          return;
        }
        await adapter.startTask({ ...runtimeConfig, taskId, sessionId,
          prompt: sessionId ? prompt : runtimeConfig.prompt + '\n\n' + prompt,
          attachedFiles: sessionId ? undefined : runtimeConfig.attachedFiles }, true, result.buildPendingChecks);
      } catch (error) {
        finish({ ...result, status:'interrupted', error:'Build repair paused. ' + (error instanceof Error ? error.message : String(error)) });
      }
    };

    const finishVerified = (result: TaskResult) => {
      if (verifyAnswer && (result.status === 'success' || result.buildDeliverableChecks)) {
        const mayRepairAnswer = runtimeConfig.buildMode && result.status === 'success';
        const answerSchemaCheck = verifyAnswer(overAnswerLimit ? '' : [...answerParts.values()].join('\n'));
        result = { ...result, answerSchemaCheck, ...(!answerSchemaCheck.passed && {status:'interrupted' as const,
          error:[result.error, 'JSON answer incomplete. ' + answerSchemaCheck.detail].filter(Boolean).join('\n')}) };
        if (!answerSchemaCheck.passed && mayRepairAnswer) {
          void continueBuildRepair(result, 'Use the existing results and return the final answer as one JSON document matching the approved schema. '
            + 'The answer failed validation: ' + answerSchemaCheck.detail, 'Correcting the final Build answer within the remaining task allowance.', 'answer');
          return;
        }
      }
      if (!editBoundary || result.status !== 'success') { finish(result); return; }
      void inspectEditBoundary(editBoundary).then(drift => {
        if (drift) ownerReview = { checkpoint: runtimeConfig.buildBaselineId!, scopeChangeFingerprint: drift.fingerprint,
          criterion: [ownerReview?.criterion, drift.explanation].filter(Boolean).join('\n\n') };
        finish(managedTask.stopRequested ? { ...result, status: 'interrupted' } : result);
      }).catch(() => finish({ ...result, status: 'interrupted', error: 'Could not verify the current project against its approved edit scope.' }));
    };
    const onComplete = (result: TaskResult) => {
      if (terminal) return;
      terminal = true;
      if (result.status === 'interrupted' && result.buildCheckRepair) {
        const missingReply = result.buildRepairKey === 'missing-final-reply';
        const instruction = missingReply ? 'Follow the original request and its scope. Reuse the completed tool results. '
          : 'Continue the approved Build task yourself. Use the failed tool result and inspect the affected state. Preserve completed work, choose a different action where needed and verify the requested outcome. ';
        const progress = missingReply ? 'Continuing from the last tool result to finish the reply.'
          : 'Continuing the unfinished Build checks within the remaining task allowance. ' + (result.error ?? '');
        void continueBuildRepair(result, instruction + (result.error ?? ''), progress, 'check:' + (result.buildRepairKey ?? result.error ?? 'pending'));
        return;
      }
      if (!contract || result.status !== 'success') { finishVerified(result); return; }
      const current = contract;
      managedTask.verification = new AbortController();
      void verifyBuildDeliverables(current, result, { signal: managedTask.verification.signal }).then(async verified => {
        if (this.activeTasks.get(taskId) !== managedTask) return;
        if (managedTask.stopRequested) { finish({ ...verified, status: 'interrupted' }); return; }
        const repair = runtimeConfig.buildMode && buildDeliverableRepair(current, verified);
        if (!repair) { finishVerified(verified); return; }
        repairChecks = verified.buildDeliverableChecks;
        await continueBuildRepair(verified, repair, 'Repairing unfinished Build deliverables within the remaining task allowance.', 'deliverables', true);
      }).catch(error => finish({ ...result, status: 'interrupted',
        error: 'Could not finish the approved Build deliverables. ' + (error instanceof Error ? error.message : String(error)),
        buildDeliverableChecks: repairChecks }));
    };

    const onError = (error: Error) => {
      if (terminal) return;
      terminal = true;
      if (repairAttempts.size) { finish({ status: 'interrupted', sessionId: adapter.getSessionId() || undefined, error: 'Build repair paused. ' + error.message }); return; }
      delivered = true;
      callbacks.onError(error);
      // Auto-cleanup on error and process queue
      scheduleCleanup();
    };

    const onDebug = (log: { type: string; message: string; data?: unknown }) => {
      callbacks.onDebug?.(log);
    };

    // Attach listeners
    const attachListeners = () => {
      adapter.on('message', onMessage);
      adapter.on('progress', onProgress);
      adapter.on('permission-request', onPermissionRequest);
      adapter.on('complete', onComplete);
      adapter.on('error', onError);
      adapter.on('debug', onDebug);
    };
    attachListeners();

    // Create cleanup function
    const cleanup = () => {
      adapter.off('message', onMessage);
      adapter.off('progress', onProgress);
      adapter.off('permission-request', onPermissionRequest);
      adapter.off('complete', onComplete);
      adapter.off('error', onError);
      adapter.off('debug', onDebug);
      adapter.dispose();
    };

    // Register the managed task
    const managedTask: ManagedTask = {
      taskId,
      adapter,
      config: runtimeConfig,
      callbacks,
      cleanup,
      createdAt: new Date(),
    };
    this.activeTasks.set(taskId, managedTask);

    console.log(`[TaskManager] Executing task ${taskId}. Active tasks: ${this.activeTasks.size}`);

    // Create task object immediately so UI can navigate
    const task: Task = {
      id: taskId,
      prompt: runtimeConfig.prompt,
      agentId: runtimeConfig.agentId,
      status: 'running',
      messages: [],
      createdAt: new Date().toISOString(),
    };

    callbacks.onProgress({ stage: 'setup', message: 'Preparing task...' });

    // Start browser setup and agent asynchronously
    // This allows the UI to navigate immediately while setup happens
    (async () => {
      try {
        getWebRun(runtimeConfig)?.check();
        if (runtimeConfig.recoveryHold) {
          await new Promise<void>(resolve => setImmediate(resolve));
          const hold = runtimeConfig.recoveryHold;
          finish({ status: 'interrupted', sessionId: hold.sessionId, recoveryHold: hold, buildNoRequestsDispatched: true,
            error: 'The saved runner session is damaged. The last recorded ' + hold.action + ' action was ' + hold.outcome
              + '. Check its effect, then reply “I reviewed the previous actions.” followed by your next instruction.' });
          return;
        }
        ownerReview = getBuildReviewRequirement(runtimeConfig);
        if (schema) {
          verifyAnswer = prepareAnswerVerifier(schema);
          runtimeConfig.prompt += '\n\nReturn the final answer as one JSON document matching this approved schema:\n' + JSON.stringify(schema);
        }
        if (runtimeConfig.buildMode && runtimeConfig.buildBaselineId) editBoundary = await prepareEditBoundary(runtimeConfig);
        if (runtimeConfig.buildMode && runtimeConfig.buildDeliverables?.length || runtimeConfig.chatDelivery?.files?.length) {
          contract = await prepareBuildDeliverables({ ...runtimeConfig, taskId });
          if (contract) {
            const conflicts = contract.outputs.filter((rule, i) => rule.operation === 'create'
              ? contract!.before[i] !== null : rule.operation === 'update' && contract!.before[i] === null);
            if (conflicts.length) {
              const checks = conflicts.map(rule => {
                const detail = rule.operation === 'create' ? 'The file already exists. Choose a new name or approve an update.' : 'There is no existing file to update.';
                return { path: rule.path, passed: false, detail,
                  requirements:[{name:'Starting file state',verdict:'failed' as const,detail}] };
              });
              finish({ status: 'interrupted', buildNoRequestsDispatched: true, buildDeliverableChecks: checks,
                error: contract.mode + ' paused before dispatch. ' + checks.map(check => check.path + ': ' + check.detail).join('\n') });
              return;
            }
            runtimeConfig.prompt += '\n\nApproved output files (relative to the selected workspace):\n' + JSON.stringify(contract.outputs);
          }
        }
        if (this.activeTasks.get(taskId) !== managedTask || managedTask.stopRequested) {
          finish({ status: 'interrupted' });
          return;
        }
        // Ensure browser stack only when the task actually needs web automation.
        if (needsBrowser) {
          await ensureDevBrowserServer(callbacks.onProgress);
        } else {
          callbacks.onProgress({ stage: 'setup', message: 'Skipping browser startup (not needed for this task).' });
        }

        // Now start the agent
        if (this.activeTasks.get(taskId) !== managedTask || managedTask.stopRequested) {
          finish({ status: 'interrupted' });
          return;
        }
        await adapter.startTask({ ...runtimeConfig, taskId });
      } catch (error) {
        if (error instanceof MissingBuildInputError) {
          finish({ status: 'interrupted', sessionId: runtimeConfig.sessionId, buildMissingInputs: error.paths, buildNoRequestsDispatched: true, error: error.message });
          return;
        }
        // Cleanup on failure and process queue
        callbacks.onError(error instanceof Error ? error : new Error(String(error)));
        scheduleCleanup();
      }
    })();

    return task;
  }

  /**
   * Process the queue - start queued tasks if we have capacity
   */
  private async processQueue(): Promise<void> {
    // Start queued tasks while we have capacity
    while (this.taskQueue.length > 0 && this.activeTasks.size < this.maxConcurrentTasks) {
      const nextTask = this.taskQueue.shift()!;
      console.log(`[TaskManager] Processing queue. Starting task ${nextTask.taskId}. Active: ${this.activeTasks.size}, Remaining in queue: ${this.taskQueue.length}`);

      // Notify that task is now running
      nextTask.callbacks.onStatusChange?.('running');

      try {
        await this.executeTask(nextTask.taskId, nextTask.config, nextTask.callbacks);
      } catch (error) {
        console.error(`[TaskManager] Error starting queued task ${nextTask.taskId}:`, error);
        nextTask.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
      }
    }

    if (this.taskQueue.length === 0) {
      console.log('[TaskManager] Queue empty, no more tasks to process');
    }
  }

  /**
   * Cancel a specific task (running or queued)
   */
  async cancelTask(taskId: string): Promise<void> {
    // Check if it's a queued task
    const queueIndex = this.taskQueue.findIndex(q => q.taskId === taskId);
    if (queueIndex !== -1) {
      console.log(`[TaskManager] Cancelling queued task ${taskId}`);
      this.cancelQueuedTask(taskId);
      return;
    }

    // Otherwise, it's a running task
    const managedTask = this.activeTasks.get(taskId);
    if (!managedTask) {
      console.warn(`[TaskManager] Task ${taskId} not found for cancellation`);
      return;
    }

    console.log(`[TaskManager] Cancelling running task ${taskId}`);
    managedTask.stopRequested = true;
    managedTask.verification?.abort();

    try {
      await managedTask.adapter.cancelTask();
    } finally {
      // A follow-up can reuse this ID before the previous adapter settles.
      if (this.activeTasks.get(taskId) === managedTask) {
        this.cleanupTask(taskId);
        this.processQueue();
      }
    }
  }

  /**
   * Interrupt a running task (graceful Ctrl+C)
   * Unlike cancel, this doesn't kill the process - it just interrupts the current operation
   * and allows the agent to wait for the next user input.
   */
  async interruptTask(taskId: string): Promise<void> {
    const managedTask = this.activeTasks.get(taskId);
    if (!managedTask) {
      console.warn(`[TaskManager] Task ${taskId} not found for interruption`);
      return;
    }

    console.log(`[TaskManager] Interrupting task ${taskId}`);
    managedTask.stopRequested = true;
    managedTask.verification?.abort();
    await managedTask.adapter.interruptTask();
  }

  /**
   * Cancel a queued task and optionally revert to a previous status
   * Used for cancelling follow-ups on completed tasks
   */
  cancelQueuedTask(taskId: string): boolean {
    const queueIndex = this.taskQueue.findIndex(q => q.taskId === taskId);
    if (queueIndex === -1) {
      return false;
    }

    console.log(`[TaskManager] Removing task ${taskId} from queue`);
    const [queued] = this.taskQueue.splice(queueIndex, 1);
    queued.callbacks.onComplete({ status: 'interrupted', error: 'Task cancelled before dispatch.' });
    return true;
  }

  /**
   * Check if there are any running tasks
   */
  hasRunningTask(): boolean {
    return this.activeTasks.size > 0;
  }

  /**
   * Check if a specific task is queued
   */
  isTaskQueued(taskId: string): boolean {
    return this.taskQueue.some(q => q.taskId === taskId);
  }

  /**
   * Get queue position (1-based) for a task, or 0 if not queued
   */
  getQueuePosition(taskId: string): number {
    const index = this.taskQueue.findIndex(q => q.taskId === taskId);
    return index === -1 ? 0 : index + 1;
  }

  /**
   * Get the current queue length
   */
  getQueueLength(): number {
    return this.taskQueue.length;
  }

  /**
   * Send a response to a specific task's PTY (for permissions/questions)
   */
  async sendResponse(taskId: string, response: string): Promise<void> {
    const managedTask = this.activeTasks.get(taskId);
    if (!managedTask) {
      throw new Error(`Task ${taskId} not found or not active`);
    }

    await managedTask.adapter.sendResponse(response);
  }

  /**
   * Get the session ID for a specific task
   */
  getSessionId(taskId: string): string | null {
    const managedTask = this.activeTasks.get(taskId);
    return managedTask?.adapter.getSessionId() ?? null;
  }

  /**
   * Check if a task is active
   */
  hasActiveTask(taskId: string): boolean {
    return this.activeTasks.has(taskId);
  }

  /** Only a finished turn can have a cleanup pending. Never wait for running work here. */
  getPendingCleanup(taskId: string): Promise<void> | undefined {
    return this.activeTasks.get(taskId)?.pendingCleanup;
  }

  /**
   * Get the number of active tasks
   */
  getActiveTaskCount(): number {
    return this.activeTasks.size;
  }

  /**
   * Get all active task IDs
   */
  getActiveTaskIds(): string[] {
    return Array.from(this.activeTasks.keys());
  }

  /**
   * Get task config for an active/queued task
   */
  getTaskConfig(taskId: string): TaskConfig | null {
    const active = this.activeTasks.get(taskId);
    if (active) {
      return active.config;
    }
    const queued = this.taskQueue.find((entry) => entry.taskId === taskId);
    return queued?.config ?? null;
  }

  /**
   * Get the currently running task ID (not queued)
   * Returns the first active task if multiple are running
   */
  getActiveTaskId(): string | null {
    const firstActive = this.activeTasks.keys().next();
    return firstActive.done ? null : firstActive.value;
  }

  /**
   * Cleanup a specific task (internal)
   */
  private cleanupTask(taskId: string): void {
    const managedTask = this.activeTasks.get(taskId);
    if (managedTask) {
      console.log(`[TaskManager] Cleaning up task ${taskId}`);
      managedTask.verification?.abort();
      managedTask.cleanup();
      this.activeTasks.delete(taskId);
      console.log(`[TaskManager] Task ${taskId} cleaned up. Active tasks: ${this.activeTasks.size}`);
    }
  }

  /**
   * Dispose all tasks and cleanup resources
   * Called on app quit
   */
  dispose(): void {
    console.log(`[TaskManager] Disposing all tasks (${this.activeTasks.size} active, ${this.taskQueue.length} queued)`);

    // Clear the queue
    this.taskQueue = [];

    for (const [taskId, managedTask] of this.activeTasks) {
      try {
        managedTask.verification?.abort();
        managedTask.cleanup();
      } catch (error) {
        console.error(`[TaskManager] Error cleaning up task ${taskId}:`, error);
      }
    }

    this.activeTasks.clear();
    console.log('[TaskManager] All tasks disposed');
  }
}

// Singleton TaskManager instance for the application
let taskManagerInstance: TaskManager | null = null;

/**
 * Get the global TaskManager instance
 */
export function getTaskManager(): TaskManager {
  if (!taskManagerInstance) {
    taskManagerInstance = new TaskManager();
  }
  return taskManagerInstance;
}

/**
 * Dispose the global TaskManager instance
 * Called on app quit
 */
export function disposeTaskManager(): void {
  if (taskManagerInstance) {
    taskManagerInstance.dispose();
    taskManagerInstance = null;
  }
  stopDevBrowserServer();
}
