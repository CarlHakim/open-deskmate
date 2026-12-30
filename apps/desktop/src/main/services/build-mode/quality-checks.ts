import { spawn } from 'child_process';
import { createHash } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { app, BrowserWindow } from 'electron';
import type {
  BuildQualityCheckKind,
  BuildQualityCheckResult,
  BuildQualityCheckRun,
  BuildQualityCheckRunRequest,
} from '@accomplish/shared';
import { buildDevProcessManager } from './dev-process-manager';
import { resolvePathInWorkspace } from './file-service';
import { listBuildModePresets } from '../../store/buildModePresets';
import { getBundledNodePaths } from '../../utils/bundled-node';
import { killProcessTree } from '../../utils/kill-process-tree';
import { cleanWorkspaceRevision } from './workspace-revision';

const DEFAULT_CHECK_ORDER: BuildQualityCheckKind[] = ['typecheck', 'lint', 'test', 'build', 'runtime-health', 'preview'];
const OUTPUT_LIMIT = 16_000;
const COMMAND_TIMEOUT_MS = 2 * 60 * 1000;

const latestRuns = new Map<string, BuildQualityCheckRun>();

function runKey(agentId: string, workspaceRelativePath: string): string {
  return `${agentId}:${workspaceRelativePath || '.'}`;
}

function createRunId(): string {
  return `checks_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function trimOutput(output: string): string {
  if (output.length <= OUTPUT_LIMIT) return output;
  return `${output.slice(output.length - OUTPUT_LIMIT)}\n[output truncated]`;
}

function labelFor(kind: BuildQualityCheckKind): string {
  switch (kind) {
    case 'typecheck':
      return 'Typecheck';
    case 'lint':
      return 'Lint';
    case 'test':
      return 'Tests';
    case 'build':
      return 'Build';
    case 'runtime-health':
      return 'Runtime health';
    case 'preview':
      return 'Preview';
    default:
      return kind;
  }
}

function buildCommandEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: process.env.CI || '1' };
  const bundledPaths = getBundledNodePaths();
  if (bundledPaths) {
    const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') || 'PATH';
    const delimiter = process.platform === 'win32' ? ';' : ':';
    env[pathKey] = `${bundledPaths.binDir}${delimiter}${env[pathKey] || ''}`;
  }
  return env;
}

async function runCommandCheck(kind: BuildQualityCheckKind, command: string | null | undefined, cwd: string, signal?: AbortSignal): Promise<BuildQualityCheckResult> {
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  if (!command?.trim()) {
    return {
      kind,
      label: labelFor(kind),
      status: 'skipped',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: 0,
      summary: 'No command configured.',
    };
  }

  return await new Promise<BuildQualityCheckResult>((resolve) => {
    signal?.throwIfAborted();
    let output = '';
    let settled = false;
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: buildCommandEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finish = (status: 'success' | 'failed', exitCode: number | null, summary: string) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      clearTimeout(timeout);
      resolve({
        kind,
        label: labelFor(kind),
        command,
        status,
        exitCode,
        startedAt,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedMs,
        summary,
        output: trimOutput(output.trim()),
      });
    };

    const abort = () => {
      killProcessTree(child.pid ?? 0);
      finish('failed', null, 'Check cancelled.');
    };
    const timeout = setTimeout(() => {
      killProcessTree(child.pid ?? 0);
      finish('failed', null, `Timed out after ${Math.round(COMMAND_TIMEOUT_MS / 1000)}s.`);
    }, COMMAND_TIMEOUT_MS);
    timeout.unref?.();
    signal?.addEventListener('abort', abort, { once: true });

    child.stdout?.on('data', (chunk: Buffer | string) => {
      output = trimOutput(output + chunk.toString());
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      output = trimOutput(output + chunk.toString());
    });
    child.on('error', (error) => {
      clearTimeout(timeout);
      output = trimOutput(`${output}\n${error.message}`);
      finish('failed', null, error.message);
    });
    child.on('exit', (exitCode) => {
      clearTimeout(timeout);
      finish(exitCode === 0 ? 'success' : 'failed', exitCode, exitCode === 0 ? 'Passed.' : `Exited with code ${exitCode ?? 'unknown'}.`);
    });
  });
}

function savePreviewScreenshot(runId: string, png: Buffer) {
  if (png.length < 33 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return null;
  const dir = path.join(app.getPath('userData'), 'build-review-screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const screenshotPath = path.join(dir, `${runId}.png`);
  fs.writeFileSync(screenshotPath, png);
  return { path: screenshotPath, sha256: createHash('sha256').update(png).digest('hex') };
}

async function capturePreviewScreenshot(previewUrl: string, runId: string, signal?: AbortSignal): Promise<{ path: string; sha256: string } | null> {
  let window: BrowserWindow | null = null;
  let deadline: NodeJS.Timeout | undefined;
  let cancel: (() => void) | undefined;
  try {
    signal?.throwIfAborted();
    window = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    const preview = window;
    const image = await Promise.race([
      (async () => {
        await preview.loadURL(previewUrl);
        await new Promise(resolve => setTimeout(resolve, 600));
        return preview.webContents.capturePage();
      })(),
      new Promise<never>((_, reject) => {
        cancel = () => reject(new Error('Preview capture stopped.'));
        deadline = setTimeout(cancel, 12_000);
        signal?.addEventListener('abort', cancel, { once: true });
      }),
    ]);
    if (image.isEmpty() || image.getSize().width < 1 || image.getSize().height < 1) return null;
    return savePreviewScreenshot(runId, image.toPNG());
  } catch {
    return null;
  } finally {
    clearTimeout(deadline);
    if (cancel) signal?.removeEventListener('abort', cancel);
    if (window && !window.isDestroyed()) {
      window.destroy();
    }
  }
}

type IsolatedCapture = () => Promise<{ status: number; png: Buffer }>;
async function runPreviewCheck(previewUrl: string | undefined, runId: string, signal?: AbortSignal, isolated?: IsolatedCapture): Promise<BuildQualityCheckResult> {
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  if (isolated) {
    try {
      const { status, png } = await isolated();
      signal?.throwIfAborted();
      if (status < 200 || status >= 300) throw Error(`The project returned HTTP ${status}.`);
      const artifact = savePreviewScreenshot(runId, png);
      if (!artifact) throw Error('Could not capture the verified project.');
      return {
        kind: 'preview', label: labelFor('preview'), status: 'success', startedAt,
        completedAt: new Date().toISOString(), durationMs: Date.now() - startedMs,
        summary: `The isolated preview returned HTTP ${status}. Screenshot captured.`,
        artifactPath: artifact.path, artifactSha256: artifact.sha256, artifactLabel: 'Preview screenshot',
      };
    } catch (error) {
      return {
        kind: 'preview', label: labelFor('preview'), status: 'failed', startedAt,
        completedAt: new Date().toISOString(), durationMs: Date.now() - startedMs,
        summary: error instanceof Error ? error.message : 'The isolated preview could not be verified.',
      };
    }
  }
  if (!previewUrl) {
    return {
      kind: 'preview',
      label: labelFor('preview'),
      status: 'skipped',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: 0,
      summary: 'No preview URL available.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(previewUrl, { signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal });
    const artifactPath = response.ok ? await capturePreviewScreenshot(previewUrl, runId, signal) : null;
    return {
      kind: 'preview',
      label: labelFor('preview'),
      status: response.ok && artifactPath ? 'success' : 'failed',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedMs,
      summary: response.ok && artifactPath
        ? `Preview responded with HTTP ${response.status}; screenshot captured.`
        : response.ok
          ? `Preview responded with HTTP ${response.status}; screenshot was unavailable.`
        : `Preview returned HTTP ${response.status}.`,
      output: previewUrl,
      artifactPath: artifactPath?.path,
      artifactSha256: artifactPath?.sha256,
      artifactLabel: artifactPath ? 'Preview screenshot' : undefined,
    };
  } catch (error) {
    return {
      kind: 'preview',
      label: labelFor('preview'),
      status: 'failed',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - startedMs,
      summary: error instanceof Error ? error.message : String(error),
      output: previewUrl,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function runBuildQualityChecks(request: BuildQualityCheckRunRequest, options?: { expectedRoot: string; signal?: AbortSignal; isolatedPreview?: IsolatedCapture }): Promise<BuildQualityCheckRun> {
  const agentId = String(request.agentId || '').trim();
  if (!agentId) throw new Error('agentId is required');
  const workspaceRelativePath = String(request.workspaceRelativePath || '.').trim() || '.';
  const workspaceRoot = resolvePathInWorkspace(agentId, workspaceRelativePath);
  if (options && await fs.promises.realpath(workspaceRoot) !== options.expectedRoot) {
    throw new Error('Configured Build checks point to a different project.');
  }
  const snapshot = await buildDevProcessManager.getSnapshot(agentId, workspaceRelativePath, true);
  const activePresetList = listBuildModePresets(agentId);
  const activePreset = activePresetList.activePresetId
    ? activePresetList.presets.find((preset) => preset.id === activePresetList.activePresetId)
    : undefined;
  const commands = {
    typecheck: request.commandOverrides?.typecheck
      || activePreset?.commands.typecheckCommand
      || snapshot.detection.commands.typecheckCommand,
    lint: request.commandOverrides?.lint
      || activePreset?.commands.lintCommand
      || snapshot.detection.commands.lintCommand,
    test: request.commandOverrides?.test
      || activePreset?.commands.testCommand
      || snapshot.detection.commands.testCommand,
    build: request.commandOverrides?.build
      || activePreset?.commands.buildCommand
      || snapshot.detection.commands.buildCommand,
  };
  const kinds = (request.kinds?.length ? request.kinds : DEFAULT_CHECK_ORDER)
    .filter((kind, index, array) => array.indexOf(kind) === index);
  const before = kinds.includes('test') && commands.test ? cleanWorkspaceRevision(workspaceRoot) : undefined;

  const run: BuildQualityCheckRun = {
    id: createRunId(),
    agentId,
    workspaceRoot,
    workspaceRelativePath,
    status: 'running',
    checks: [],
    startedAt: new Date().toISOString(),
    diffSignature: request.diffSignature,
    changedFileCount: request.changedFileCount,
    trigger: request.trigger,
  };
  latestRuns.set(runKey(agentId, workspaceRelativePath), run);

  for (const kind of kinds) {
    options?.signal?.throwIfAborted();
    if (kind === 'runtime-health') {
      const { runtime } = await buildDevProcessManager.getSnapshot(agentId, workspaceRelativePath);
      const status = runtime.status !== 'running' ? 'skipped' : runtime.healthy === true ? 'success' : 'failed';
      run.checks.push({
        kind,
        label: labelFor(kind),
        status,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: 0,
        summary: runtime.status === 'running'
          ? (runtime.healthMessage || (runtime.healthy === true ? 'Runtime is healthy.' : 'Runtime health could not be confirmed.'))
          : 'Runtime is not running.',
      });
      continue;
    }
    if (kind === 'preview') {
      run.checks.push(await runPreviewCheck(snapshot.runtime.previewUrl, run.id, options?.signal, options?.isolatedPreview));
      continue;
    }
    run.checks.push(await runCommandCheck(kind, commands[kind], workspaceRoot, options?.signal));
    latestRuns.set(runKey(agentId, workspaceRelativePath), { ...run, checks: [...run.checks] });
  }

  const executed = run.checks.filter((check) => check.status !== 'skipped');
  const requiredUnavailable = Boolean(request.kinds?.length && executed.length !== kinds.length);
  run.status = requiredUnavailable || executed.some(check => check.status === 'failed') ? 'failed'
    : executed.length ? 'success' : 'skipped';
  run.completedAt = new Date().toISOString();
  if (before && cleanWorkspaceRevision(workspaceRoot) === before) run.workspaceRevision = before;
  latestRuns.set(runKey(agentId, workspaceRelativePath), run);
  return run;
}

export function getLatestBuildQualityCheckRun(agentId: string, workspaceRelativePath = '.'): BuildQualityCheckRun | null {
  return latestRuns.get(runKey(agentId, workspaceRelativePath || '.')) || null;
}
