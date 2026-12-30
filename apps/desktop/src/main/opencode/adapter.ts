import { projectTaskHarness } from './task-harness-config';
import { nativeAnswerImages } from './answer-images';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'events';
import { app } from 'electron';
import fs from 'fs';
import type * as pty from 'node-pty';
import { subscriptionRun } from './subscriptions';
import { isPlan } from './runner-storage';
import { privateSessionDirectory, privateSessionEnvironment } from '../runtime/private-session';
import { getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint } from '../services/build-mode/workspace-checkpoint';
import { getBuildTokenBudgetEnv } from '../services/build-mode/token-budget';
import { pendingBuildCorrections, steeringDirectory } from '../services/build-mode/steering';
import { StreamParser } from './stream-parser';
import { killProcessTree } from '../utils/kill-process-tree';
import { isBuildQualityCheckTool, isBuildUiTest, isObservationTool, observedToolOutcome, qualityObligations } from './tool-outcome';
import { outstandingCheckGuidance, outstandingPreviewSteps, recordUiTest, recoveryGuidance, runtimeEffects, runtimeRecoveryGuidance, uiTestGoals, wasBuildActionInspected } from './build-action-recovery';
import { bindBuildRecoverySession, buildRecoveryGuardReady, isRecoveryDiagnosticCommand, isRecoveryShellTool, loadBuildRecoveryState,
  pendingBuildCheckRecheck, pendingQualityChecks, qualityCommandLabels, recordQualityChecks, recordBuildShellOutcome, wasBuildActionHeld } from './build-action-recovery';
import { readLastChatReply, type ExportedMessage } from './last-chat-reply';
import { isGeneralBuildAction, recordFailedBuildAction } from './build-action-recovery';
import {
  getOpenCodeCliPath,
  isOpenCodeBundled,
  getBundledOpenCodeVersion,
} from './cli-path';
import { getAllApiKeys, getApiKey } from '../store/secureStorage';
import { getDebugMode } from '../store/appSettings';
import { generateOpenCodeConfig } from './config-generator';
import { getExtendedNodePath } from '../utils/system-path';
import { getBundledNodePaths, logBundledNodeInfo } from '../utils/bundled-node';
import path from 'path';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { detectTaskComplexity, detectTaskNeedsBrowser, getRuntimeSpeedMode } from '../services/task-intent';
import { resolveSelectedModelForTask } from '../services/agent-context';
import { getWebRun } from '../services/desk-web/tasks-policy';
import { startWebProjectServer } from './web-project-server';
import { resolveBuildHarnessForTask, observeAppVisit } from '../services/harness-lab/task-version';
import { issueToolScope } from '../runtime/task-tool-scope';
import type {
  TaskConfig,
  Task,
  TaskMessage,
  TaskResult,
  OpenCodeMessage,
  OpenCodeStepFinishMessage,
  PermissionRequest,
} from '@accomplish/shared';

const TOOL_LOOP_CONSECUTIVE_REPEAT_LIMIT = 3;
const TOOL_LOOP_SIGNATURE_REPEAT_LIMIT = 5;
const TOOL_LOOP_TOTAL_CALL_LIMIT = 80;
const TOOL_LOOP_SIGNATURE_MAX_LENGTH = 4000;

/**
 * Error thrown when OpenCode CLI is not available
 */
export class OpenCodeCliNotFoundError extends Error {
  constructor() {
    super(
      'OpenCode CLI is not available. The bundled CLI may be missing or corrupted. Please reinstall the application.'
    );
    this.name = 'OpenCodeCliNotFoundError';
  }
}

function normalizeToolArgumentForSignature(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') {
    return value.trim().replace(/\s+/g, ' ').slice(0, 2000);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => normalizeToolArgumentForSignature(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= 8) return '[object]';
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort().slice(0, 80)) {
      output[key] = normalizeToolArgumentForSignature(source[key], depth + 1);
    }
    return output;
  }
  return String(value);
}

export function buildToolCallSignature(toolName: string, input: unknown): string {
  const normalizedToolName = (toolName || 'unknown').trim().toLowerCase();
  let normalizedInput = '';
  try {
    normalizedInput = JSON.stringify(normalizeToolArgumentForSignature(input));
  } catch {
    normalizedInput = String(input);
  }
  return `${normalizedToolName}:${normalizedInput}`.slice(0, TOOL_LOOP_SIGNATURE_MAX_LENGTH);
}

// Match a direct verification request in the goal, never the boilerplate
// about testing that the Build composer appends to every request.
function isVerificationGoal(prompt: string): boolean {
  const goal = prompt.trimStart().replace(/^Build Mode goal:\s*/i, '').split(/\r?\n/, 1)[0];
  return /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:continue\s+)?(?:verify(?:ing)?|test(?:ing)?|check(?:ing)?|confirm(?:ing)?|validate|validating)\b/i.test(goal);
}

function isPollingWaitTool(toolName: string): boolean {
  const normalized = (toolName || '').trim().toLowerCase();
  return /(?:^|_)subagent_wait(?:_many)?$/.test(normalized);
}

type ToolLoopGuardDecision = {
  shouldStop: boolean;
  reason?: string;
};

export class ToolLoopGuard {
  private observations = new Map<string, { outcome: string; count: number }>();
  private totalCalls = 0;
  private lastSignature: string | null = null;
  private consecutiveCount = 0;

  record(toolName: string, input: unknown, options: { isError?: boolean; output?: string; buildMode?: boolean } = {}): ToolLoopGuardDecision {
    this.totalCalls += 1;
    const signature = buildToolCallSignature(toolName, input);
    const outcome = (options.isError ? 'error:' : 'success:') + createHash('sha256').update(options.output ?? '').digest('hex');
    const prior = this.observations.get(signature);
    const count = prior?.outcome === outcome ? prior.count + 1 : 1;
    this.observations.delete(signature);
    this.observations.set(signature, { outcome, count });
    if (this.observations.size > 256) this.observations.delete(this.observations.keys().next().value!);

    if (signature === this.lastSignature && prior?.outcome === outcome) {
      this.consecutiveCount += 1;
    } else {
      this.lastSignature = signature;
      this.consecutiveCount = 1;
    }

    if (this.consecutiveCount >= TOOL_LOOP_CONSECUTIVE_REPEAT_LIMIT) {
      return {
        shouldStop: true,
        reason: `${toolName || 'Tool'} returned the same ${options.isError ? 'error' : 'result'} ${this.consecutiveCount} times in a row for the same input.`,
      };
    }

    if (count >= TOOL_LOOP_SIGNATURE_REPEAT_LIMIT) {
      return {
        shouldStop: true,
        reason: `${toolName || 'Tool'} returned the same outcome for the same input ${count} times in this run.`,
      };
    }

    if (!options.buildMode && this.totalCalls >= TOOL_LOOP_TOTAL_CALL_LIMIT) {
      return {
        shouldStop: true,
        reason: `The model reached the per-run tool call limit of ${TOOL_LOOP_TOTAL_CALL_LIMIT}.`,
      };
    }

    return { shouldStop: false };
  }
}

/**
 * Error thrown when node-pty is unavailable or fails to load
 */
export class NodePtyUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NodePtyUnavailableError';
  }
}

/**
 * Check if OpenCode CLI is available (bundled or installed)
 */
export async function isOpenCodeCliInstalled(): Promise<boolean> {
  return isOpenCodeBundled();
}

/**
 * Get OpenCode CLI version
 */
export async function getOpenCodeCliVersion(): Promise<string | null> {
  return getBundledOpenCodeVersion();
}

export interface OpenCodeAdapterEvents {
  message: [OpenCodeMessage];
  'tool-use': [string, unknown];
  'tool-result': [string];
  'permission-request': [PermissionRequest];
  progress: [{ stage: string; message?: string }];
  complete: [TaskResult];
  error: [Error];
  debug: [{ type: string; message: string; data?: unknown }];
}

export class OpenCodeAdapter extends EventEmitter<OpenCodeAdapterEvents> {
  private static readonly INTERRUPT_FORCE_KILL_MS = 350;

  private ptyProcess: pty.IPty | null = null;
  private ptyModule: typeof import('node-pty') | null = null;
  private childProcess: ChildProcessWithoutNullStreams | null = null;
  private hasPtyOutput: boolean = false;
  private streamParser: StreamParser;
  private currentSessionId: string | null = null;
  private requestedSessionId: string | null = null;
  private currentTaskId: string | null = null;
  private buildSteeringDirectory: string | undefined;
  private currentTaskStartedAtMs: number | null = null;
  private currentConfigPath: string | null = null;
  private workspaceConfigPath?: string;
  private toolScope?: ReturnType<typeof issueToolScope>;
  private webProject?: Awaited<ReturnType<typeof startWebProjectServer>>;
  private toolScopeGeneration = 0;

  private revokeToolScope(): void {
    this.toolScopeGeneration++;
    this.webProject?.close();
    this.webProject = undefined;
    this.toolScope?.revoke();
    this.toolScope = undefined;
  }
  private currentConfig: TaskConfig | null = null;
  private messages: TaskMessage[] = [];
  private rawOutputBuffer = '';
  private hasParsedMessages = false;
  private hasCompleted: boolean = false;
  private recoveringUnreportedTurn = false;
  private pendingComplete: TaskResult | null = null;
  private lastStepFinishReason: string | null = null;
  private replySource: NonNullable<TaskResult['replyReceipt']>['source'] = 'stream';
  private readonly reportedSteps = new Set<string>();
  private sawAssistantText: boolean = false;
  private lostToolEvent = false;
  private readonly unresolvedChecks = new Map<string, { revision: number; ended?: number }>();
  private lastBuildEdit?: string;
  private previewWarning?: string;
  private checkRevision = 0;
  private exportedAction = false;
  private sawAssistantTextAfterLastToolFinish: boolean = false;
  private completeTimer: NodeJS.Timeout | null = null;
  private interruptForceKillTimer: NodeJS.Timeout | null = null;
  private isDisposed: boolean = false;
  private wasInterrupted: boolean = false;
  private toolLoopGuard = new ToolLoopGuard();
  private toolLoopGuardTriggered: boolean = false;
  private seenToolLoopInvocationIds = new Set<string>();
  private pendingToolCalls = new Map<string, { id: string; alias?: string; name: string; input: unknown; checkRevision: number }>();
  /** Temp file holding the prompt (to avoid shell escaping issues on Windows) */
  private runnerDatabase?: string;
  private promptFilePath: string | null = null;
  private get verboseStreamLogs(): boolean {
    return this.currentConfig?.privacyMode !== 'incognito' && (process.env.OPENDESKMATE_VERBOSE_STREAM === '1' || getDebugMode());
  }

  /**
   * Create a new OpenCodeAdapter instance
   * @param taskId - Optional task ID for this adapter instance (used for logging)
   */
  constructor(taskId?: string) {
    super();
    this.currentTaskId = taskId || null;
    this.streamParser = new StreamParser();
    this.setupStreamParsing();
  }

  /**
   * Start a new task with OpenCode CLI
   */
  async startTask(config: TaskConfig, recoveringUnreportedTurn = false, inheritedChecks?: readonly string[]): Promise<Task> {
    // Check if adapter has been disposed
    if (this.isDisposed) {
      throw new Error('Adapter has been disposed and cannot start new tasks');
    }

    this.revokeToolScope();
    const generation = this.toolScopeGeneration;
    const assertStarting = () => {
      if (this.toolScopeGeneration !== generation) throw new Error('Task stopped before the CLI started.');
    };
    // Check if OpenCode CLI is installed before attempting to start
    const cliInstalled = await isOpenCodeCliInstalled();
    assertStarting();
    if (!cliInstalled) {
      throw new OpenCodeCliNotFoundError();
    }

    this.runnerDatabase = undefined;
    const taskId = config.taskId || this.generateTaskId();
    // A same-adapter recovery follows process exit, which clears the task ID.
    // A new task has its own adapter and starts without inherited checks.
    const pendingChecks = inheritedChecks ?? (recoveringUnreportedTurn ? [...this.unresolvedChecks.keys()] : []);
    this.buildSteeringDirectory = config.buildMode ? steeringDirectory(taskId, config) : undefined;
    const queued = this.buildSteeringDirectory ? pendingBuildCorrections(this.buildSteeringDirectory) : [];
    if (queued.length) {
      config = { ...config, prompt: [...queued.map(record => record.text), config.prompt].join('\n\n') };
    }
    this.currentTaskId = taskId;
    this.currentConfig = { ...config, taskId };
    this.recoveringUnreportedTurn = recoveringUnreportedTurn;
    this.currentTaskStartedAtMs = Date.now();
    this.requestedSessionId = config.sessionId || null;
    this.currentSessionId = config.sessionId || null;
    this.messages = [];
    this.rawOutputBuffer = '';
    this.hasParsedMessages = false;
    this.streamParser.reset();
    this.hasCompleted = false;
    if (this.completeTimer) clearTimeout(this.completeTimer);
    this.completeTimer = null;
    this.pendingComplete = null;
    this.lastStepFinishReason = null;
    this.replySource = 'stream';
    this.reportedSteps.clear();
    this.sawAssistantTextAfterLastToolFinish = false;
    this.sawAssistantText = false;
    this.lostToolEvent = false;
    this.lastBuildEdit = undefined;
    this.previewWarning = undefined;
    this.unresolvedChecks.clear();
    this.checkRevision = 0;
    for (const kind of pendingChecks) this.unresolvedChecks.set(kind, { revision: 0, ended: this.currentTaskStartedAtMs });
    this.exportedAction = false;
    this.wasInterrupted = false;
    this.toolLoopGuard = new ToolLoopGuard();
    this.toolLoopGuardTriggered = false;
    this.seenToolLoopInvocationIds = new Set<string>();
    this.pendingToolCalls.clear();
    // Clean up previous child process if adapter is reused
    if (this.childProcess) {
      try {
        this.childProcess.kill();
      } catch {
        // ignore
      }
      this.childProcess = null;
    }
    this.clearInterruptForceKillTimer();
    // Clean up previous prompt file if adapter is reused
    if (this.promptFilePath) {
      try { fs.unlinkSync(this.promptFilePath); } catch { /* ignore */ }
      this.promptFilePath = null;
    }

    // Generate OpenCode config file with MCP settings and agent
    console.log('[OpenCode CLI] Generating OpenCode config with MCP settings and agent...');
    const workspaceHarness = await resolveBuildHarnessForTask(taskId, config);
    const allowUserQuestions = config.allowUserQuestions === true && !config.parentTaskId && !config.hiddenFromHistory;
    const web = getWebRun(config);
    const configPath = await generateOpenCodeConfig({
      restrictedWeb: !!web?.tools,
      webProject: web?.tools?.root ? (web.tools.edit ? 'edit' : 'read') : undefined,
      webInspect: web?.tools?.inspect,
      bindTaskTools: true,
      allowUserQuestions,
      workspaceHarness,
      privateDirectory: config.privacyMode === 'incognito' ? privateSessionDirectory(taskId) : undefined,
      agentId: config.agentId,
      taskId,
      systemPromptAppend: config.sessionId
        ? config.resumeSystemPromptAppend ?? config.systemPromptAppend
        : config.systemPromptAppend,
      toolsetOverrideIds: config.toolsetOverrideIds,
      deferredToolDiscoveryOverride: config.deferredToolDiscoveryOverride,
      includeBrowserSkill: config.requiresBrowser === true,
      buildMode: config.buildMode === true,
      buildWorkspaceRelativePath: config.buildWorkspaceRelativePath,
    });
    this.currentConfigPath = configPath;
    this.workspaceConfigPath = configPath;
    console.log('[OpenCode CLI] Config generated at:', configPath);

    const cliArgs = await this.buildCliArgs(config);

    // Get the bundled CLI path
    const baseEnv = await this.buildEnvironment(config);
    const subscription = await subscriptionRun(cliArgs, baseEnv, !!config.buildMode, config.privacyMode === 'incognito');
    const { command, args: baseArgs } = subscription ?? getOpenCodeCliPath();
    const startMsg = `Starting: ${command} ${[...baseArgs, ...cliArgs].join(' ')}`;
    console.log('[OpenCode CLI]', startMsg);
    this.emit('debug', { type: 'info', message: startMsg });

    // Build environment with API keys
    const env = subscription?.env ?? baseEnv;
    delete env.OPENDESKMATE_WEB_PROJECT_URL;
    delete env.OPENDESKMATE_WEB_PROJECT_KEY;
    if (web?.tools) {
      env.OPENDESKMATE_WEB_POLICY = JSON.stringify({ ...web.tools, live: true });
      env.OPENCODE_DISABLE_EXTERNAL_SKILLS = 'true';
    }
    else delete env.OPENDESKMATE_WEB_POLICY;
    this.runnerDatabase = env.OPENCODE_DB || (env.XDG_DATA_HOME ? path.join(env.XDG_DATA_HOME, 'opencode', 'opencode.db') : undefined);
    env.OPENCODE_DISABLE_PROJECT_CONFIG = 'true';
    env.OPENCODE_DISABLE_AUTOUPDATE = 'true';
    assertStarting();
    this.toolScope = issueToolScope({ taskId, agentId: config.agentId || 'main', build: !!config.buildMode,
      workingDirectory: config.workingDirectory, workspace: config.buildWorkspaceRelativePath || '.', incognito: config.privacyMode === 'incognito', allowUserQuestions });
    env.OPENDESKMATE_TOOL_SCOPE = this.toolScope.token;
    delete env.OPENDESKMATE_BUILD_SCOPE_FILE;
    delete env.OPENDESKMATE_BUILD_RECOVERY_FROM_SESSION;
    env.OPENDESKMATE_BUILD_REQUEST = config.buildMode ? '1' : '0';
    env.OPENDESKMATE_QUALITY_RECEIPTS = config.buildMode && config.privacyMode !== 'incognito' ? '1' : '0';
    env.OPENDESKMATE_EVIDENCE_LAYOUT = projectTaskHarness(!!config.buildMode, workspaceHarness).layout;
    if (config.buildMode) {
      Object.assign(env, await getBuildTokenBudgetEnv(config.buildBudgetScopeId || taskId));
      env.OPENDESKMATE_REQUIRE_ACTION_RECOVERY = '1';
      env.OPENDESKMATE_BUILD_STEERING_DIR = this.buildSteeringDirectory;
      if (!config.sessionId && config.buildRecoveryFromSessionId) {
        env.OPENDESKMATE_BUILD_RECOVERY_FROM_SESSION = config.buildRecoveryFromSessionId;
      }
      env.OPENDESKMATE_BUILD_STEERING_INCLUDED = JSON.stringify(queued.map(record => record.id));
      const modelFlag = cliArgs.indexOf('--model');
      env.OPENDESKMATE_BUILD_BUDGET_PROVIDER = modelFlag >= 0 ? cliArgs[modelFlag + 1]?.split('/')[0] : '';
      env.OPENCODE_EXPERIMENTAL_NATIVE_LLM = 'false';
      // Only the v2 plugin can register the guarded agent.
      const inlineConfig = env.OPENCODE_CONFIG_CONTENT ? JSON.parse(env.OPENCODE_CONFIG_CONTENT) : {};
      if (Array.isArray(inlineConfig.enabled_providers) && !inlineConfig.enabled_providers.includes(env.OPENDESKMATE_BUILD_BUDGET_PROVIDER)) {
        throw new Error('The selected Build provider is disabled in the active OpenCode configuration.');
      }
      env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ ...inlineConfig, enabled_providers: [env.OPENDESKMATE_BUILD_BUDGET_PROVIDER] });
      if (config.buildBaselineId) {
        env.OPENDESKMATE_BUILD_BASELINE_ID = config.buildBaselineId;
        env.OPENDESKMATE_BUILD_CHECKPOINT_DIR = getWorkspaceCheckpointDirectory(config.buildBaselineId);
        if (config.privacyMode !== 'incognito' && !config.parentTaskId
            && sharedWorkspaceCheckpoint(config.buildBaselineId, config.buildBudgetScopeId, config.workingDirectory)) {
          const scopeFile = path.join(env.OPENDESKMATE_BUILD_CHECKPOINT_DIR, 'task-scope.json');
          if (fs.existsSync(scopeFile)) env.OPENDESKMATE_BUILD_SCOPE_FILE = scopeFile;
        }
      }
    }

    const allArgs = [...baseArgs, ...cliArgs];
    const cmdMsg = `Command: ${command}`;
    const argsMsg = `Args: ${allArgs.join(' ')}`;
    // Use temp directory as default cwd to avoid TCC permission prompts.
    // Home directory (~/) triggers TCC when the CLI scans for projects/configs
    // because it lists Desktop, Documents, etc.
    const safeCwd = config.workingDirectory || app.getPath('temp');
    const cwdMsg = `Working directory: ${safeCwd}`;

    console.log('[OpenCode CLI]', cmdMsg);
    console.log('[OpenCode CLI]', argsMsg);
    console.log('[OpenCode CLI]', cwdMsg);

    this.emit('debug', { type: 'info', message: cmdMsg });
    this.emit('debug', { type: 'info', message: argsMsg, data: { args: allArgs } });
    this.emit('debug', { type: 'info', message: cwdMsg });

    // Windows: prefer stdout pipes for the native OpenCode exe. PTY line wrapping can
    // corrupt or drop long JSON events after tool calls, which makes runs appear to stop
    // after webfetch. Keep an escape hatch for older OpenCode builds that require a PTY.
    const forcePtyOnWindows = process.env.OPENDESKMATE_WINDOWS_FORCE_PTY === '1';
    const forceNoPtyOnWindows = process.env.OPENDESKMATE_WINDOWS_FORCE_NO_PTY === '1';
    const isNativeWindowsOpenCodeExe = path.basename(command).toLowerCase() === 'opencode.exe';
    const usePtyOnWindows =
      forcePtyOnWindows || (!forceNoPtyOnWindows && !isNativeWindowsOpenCodeExe);

    assertStarting();
    web?.check();
    if (web?.tools?.root) {
      const project = await startWebProjectServer(web);
      try {
        assertStarting();
        web.check();
      } catch (error) {
        project.close();
        throw error;
      }
      this.webProject = project;
      env.OPENDESKMATE_WEB_PROJECT_URL = project.url;
      env.OPENDESKMATE_WEB_PROJECT_KEY = project.key;
    }
    if (process.platform === 'win32') {
      const stringEnv = Object.fromEntries(
        Object.entries(env).filter(([, v]) => typeof v === 'string')
      ) as Record<string, string>;

      if (usePtyOnWindows) {
        try {
          const ptyModule = await this.getPtyModule();
          assertStarting();
          await this.spawnPtyWindows({
            ptyModule,
            command,
            allArgs,
            cwd: safeCwd,
            env: stringEnv,
          });
        } catch (err) {
          assertStarting();
          console.warn('[OpenCode CLI] node-pty unavailable; falling back to hidden spawn.', err);
          await this.spawnWithoutPtyWindows({
            command,
            allArgs,
            cwd: safeCwd,
            env: stringEnv,
          });
        }
      } else {
        await this.spawnWithoutPtyWindows({
          command,
          allArgs,
          cwd: safeCwd,
          env: stringEnv,
        });
      }
    } else {
      // Always use PTY for proper terminal emulation on non-Windows.
      // We spawn via shell because posix_spawnp doesn't interpret shebangs.
      // Quote each CLI arg for shell safety (prompt is handled separately via temp file)
      const quotedArgs = [command, ...allArgs].map(arg => {
        // Unix: use single quotes
        if (arg.includes("'") || arg.includes(' ') || arg.includes('"')) {
          return `'${arg.replace(/'/g, "'\\''")}'`;
        }
        return arg;
      });

      // Insert the prompt argument after 'run' but before flags.
      // On Unix, quote the prompt with single quotes (literal strings).
      const shellCmd = this.getPlatformShell();
      const runIdx = quotedArgs.indexOf('run');
      if (this.promptFilePath && runIdx >= 0) {
        // Unix: single-quoted strings are literal (no expansion)
        const prompt = fs.readFileSync(this.promptFilePath, 'utf-8');
        const escaped = prompt.replace(/'/g, "'\\''");
        quotedArgs.splice(runIdx + 1, 0, `'${escaped}'`);
      }

      let fullCommand = quotedArgs.join(' ');
      // Truncate log output to avoid flooding console with file content
      const shellCmdMsg = `Starting OpenCode with ${shellCmd}`;
      console.log('[OpenCode CLI]', shellCmdMsg);
      this.emit('debug', { type: 'info', message: shellCmdMsg });

      // Use platform-appropriate shell
      const shellArgs = this.getShellArgs(fullCommand, shellCmd);
      const shellMsg = `Using shell: ${shellCmd}`;
      console.log('[OpenCode CLI]', shellMsg);
      this.emit('debug', { type: 'info', message: shellMsg });

      const ptyModule = await this.getPtyModule();
      assertStarting();
      this.ptyProcess = ptyModule.spawn(shellCmd, shellArgs, {
        name: 'xterm-256color',
        cols: 200,
        rows: 30,
        cwd: safeCwd,
        env: env as { [key: string]: string },
      });
      const pidMsg = `PTY Process PID: ${this.ptyProcess.pid}`;
      console.log('[OpenCode CLI]', pidMsg);
      this.emit('debug', { type: 'info', message: pidMsg });

      // Handle PTY data (combines stdout/stderr)
      this.ptyProcess.onData((data: string) => {
        // Filter out ANSI escape codes and terminal control sequences for cleaner parsing
        const cleanData = data
          .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
          .replace(/\x1B\][^\x07]*\x07/g, '')
          .replace(/\x1B\][^\x1B]*(?:\x1B\\)/g, '')
          .replace(/\r/g, '')
          // Strip control chars that break JSON parsing (keep \n for line splitting).
          .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '');
        if (cleanData.trim()) {
          this.hasPtyOutput = true;
          if (this.verboseStreamLogs) {
            const truncated = cleanData.substring(0, 500) + (cleanData.length > 500 ? '...' : '');
            console.log('[OpenCode CLI stdout]:', truncated);
          }
          // Send full data to debug panel
          if (this.currentConfig?.privacyMode !== 'incognito') this.emit('debug', { type: 'stdout', message: cleanData });

          // Keep a raw buffer in case JSON parsing fails (non-JSON CLI output).
          this.appendRawOutput(cleanData);
          if (this.rawOutputBuffer.length > 200_000) {
            this.rawOutputBuffer = this.rawOutputBuffer.slice(-200_000);
          }

          this.streamParser.feed(cleanData);
        }
      });

      // Handle PTY exit
      this.ptyProcess.onExit(({ exitCode, signal }) => {
        const exitMsg = `PTY Process exited with code: ${exitCode}, signal: ${signal}`;
        console.log('[OpenCode CLI]', exitMsg);
        this.emit('debug', { type: 'exit', message: exitMsg, data: { exitCode, signal } });
        if (exitCode && !this.hasPtyOutput) {
          this.emit('debug', {
            type: 'warn',
            message: 'PTY exited without output; check shell invocation or model selection.',
          });
        }
        // Flush any trailing JSON without a newline before completing.
        this.streamParser.flush();
        this.handleProcessExit(exitCode);
      });
    }

    return {
      id: taskId,
      prompt: config.prompt,
      status: 'running',
      messages: [],
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
    };
  }

  /**
   * Resume an existing session
   */
  async resumeSession(sessionId: string, prompt: string): Promise<Task> {
    return this.startTask({
      prompt,
      sessionId,
    });
  }

  /**
   * Send user response for permission/question
   * Note: This requires the PTY to be active
   */
  async sendResponse(response: string): Promise<void> {
    if (this.childProcess) {
      this.childProcess.stdin.write(response + '\n');
      console.log('[OpenCode CLI] Response sent via stdin');
      return;
    }

    if (!this.ptyProcess) {
      throw new Error('No active process');
    }

    this.ptyProcess.write(response + '\n');
    console.log('[OpenCode CLI] Response sent via PTY');
  }

  /**
   * Cancel the current task (hard kill)
   */
  async cancelTask(): Promise<void> {
    this.revokeToolScope();
    this.wasInterrupted = true;
    this.clearInterruptForceKillTimer();

    if (this.childProcess) {
      try {
        killProcessTree(this.childProcess.pid ?? 0);
        // Fallback if taskkill/process-group kill isn't available.
        this.childProcess.kill();
      } catch {
        // ignore
      }
      this.childProcess = null;
      return;
    }

    if (this.ptyProcess) {
      // Kill the PTY process (best-effort). On some Windows setups, node-pty kill()
      // can throw (e.g., AttachConsole failures). Fall back to taskkill by pid.
      try {
        this.ptyProcess.kill();
      } catch {
        try {
          killProcessTree(this.ptyProcess.pid ?? 0);
        } catch {
          // ignore
        }
      }
      this.ptyProcess = null;
    }
  }

  /**
   * Interrupt the current task (graceful Ctrl+C)
   * Sends SIGINT to allow the CLI to stop gracefully and wait for next input.
   * Unlike cancelTask(), this doesn't kill the process - it just interrupts the current operation.
   */
  async interruptTask(): Promise<void> {
    this.revokeToolScope();
    if (this.childProcess) {
      this.wasInterrupted = true;
      this.clearInterruptForceKillTimer();
      try {
        // Best-effort: some CLIs may treat ETX on stdin as cancel.
        this.childProcess.stdin.write('\x03');
      } catch {
        // ignore
      }
      try {
        // On Windows, SIGINT is unreliable for non-console child processes (and we run with windowsHide).
        // Use taskkill to ensure the Stop button actually stops the running prompt.
        if (process.platform === 'win32') {
          killProcessTree(this.childProcess.pid ?? 0);
          this.childProcess.kill();
        } else {
          this.childProcess.kill('SIGINT');
        }
      } catch {
        // ignore
      }
      console.log('[OpenCode CLI] Sent interrupt signal (non-PTY)');
      return;
    }

    if (!this.ptyProcess) {
      console.log('[OpenCode CLI] No active process to interrupt');
      return;
    }

    // Mark as interrupted so we can handle the exit appropriately
    this.wasInterrupted = true;

    // Send Ctrl+C (ASCII 0x03) to the PTY to interrupt current operation
    this.ptyProcess.write('\x03');
    console.log('[OpenCode CLI] Sent Ctrl+C interrupt signal');
    this.scheduleInterruptForceKill();
  }

  private async spawnWithoutPtyWindows(params: {
    command: string;
    allArgs: string[];
    cwd: string;
    env: { [key: string]: string };
  }): Promise<void> {
    const args = this.buildArgsWithPrompt(params.allArgs);

    const spawnMsg = `Spawning (no PTY): ${params.command}`;
    console.log('[OpenCode CLI]', spawnMsg);
    this.emit('debug', { type: 'info', message: spawnMsg });

    this.childProcess = spawn(params.command, args, {
      cwd: params.cwd,
      env: params.env,
      // Keep the native exe hidden while using stdout pipes for JSON-mode output.
      // A PTY can be forced with OPENDESKMATE_WINDOWS_FORCE_PTY=1 if needed.
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    // OpenCode on Windows can block waiting for stdin EOF when not attached to a PTY.
    // We don't use stdin for normal task execution, so close it immediately.
    try {
      this.childProcess.stdin.end();
    } catch {
      // ignore
    }

    const pidMsg = `Process PID: ${this.childProcess.pid ?? 'unknown'}`;
    console.log('[OpenCode CLI]', pidMsg);
    this.emit('debug', { type: 'info', message: pidMsg });

    const onData = (data: Buffer, stream: 'stdout' | 'stderr') => {
      const raw = data.toString('utf-8');
      // Match PTY cleaning behavior.
      const cleanData = raw
        .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
        .replace(/\x1B\][^\x07]*\x07/g, '')
        .replace(/\x1B\][^\x1B]*(?:\x1B\\)/g, '')
        .replace(/\r/g, '')
        .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '');

      if (!cleanData.trim()) return;
      this.hasPtyOutput = true;
      if (this.currentConfig?.privacyMode !== 'incognito') this.emit('debug', { type: stream, message: cleanData });

      this.appendRawOutput(cleanData);
      if (this.rawOutputBuffer.length > 200_000) {
        this.rawOutputBuffer = this.rawOutputBuffer.slice(-200_000);
      }

      // OpenCode's JSON event stream is on stdout. In dev we may enable --print-logs,
      // which emits plain-text logs to stderr. Avoid feeding stderr into the JSON parser
      // to reduce parse noise and prevent edge-case buffering issues.
      if (stream === 'stdout') {
        this.streamParser.feed(cleanData);
      }
    };

    this.childProcess.stdout.on('data', (d) => onData(d, 'stdout'));
    this.childProcess.stderr.on('data', (d) => onData(d, 'stderr'));

    this.childProcess.on('error', (error) => {
      console.error('[OpenCode CLI] Process spawn error:', error);
      this.emit('error', error);
      this.scheduleComplete({
        status: 'error',
        sessionId: this.currentSessionId || undefined,
        error: error.message,
      });
    });

    this.childProcess.on('close', (code, signal) => {
      const exitMsg = `Process exited with code: ${code ?? 'null'}, signal: ${signal ?? 'null'}`;
      console.log('[OpenCode CLI]', exitMsg);
      this.emit('debug', { type: 'exit', message: exitMsg, data: { exitCode: code, signal } });
      // Flush any trailing JSON without a newline before completing.
      this.streamParser.flush();
      this.childProcess = null;
      this.handleProcessExit(code ?? 0);
    });
  }

  private async spawnPtyWindows(params: {
    ptyModule: typeof import('node-pty');
    command: string;
    allArgs: string[];
    cwd: string;
    env: { [key: string]: string };
  }): Promise<void> {
    const args = this.buildArgsWithPrompt(params.allArgs);

    const spawnMsg = `Spawning (PTY): ${params.command}`;
    console.log('[OpenCode CLI]', spawnMsg);
    this.emit('debug', { type: 'info', message: spawnMsg });

    this.ptyProcess = params.ptyModule.spawn(params.command, args, {
      name: 'xterm-256color',
      cols: 200,
      rows: 30,
      cwd: params.cwd,
      env: params.env,
    });

    const pidMsg = `PTY Process PID: ${this.ptyProcess.pid}`;
    console.log('[OpenCode CLI]', pidMsg);
    this.emit('debug', { type: 'info', message: pidMsg });

    this.ptyProcess.onData((data: string) => {
      const cleanData = data
        .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
        .replace(/\x1B\][^\x07]*\x07/g, '')
        .replace(/\x1B\][^\x1B]*(?:\x1B\\)/g, '')
        .replace(/\r/g, '')
        .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '');

      if (!cleanData.trim()) return;
      this.hasPtyOutput = true;
      if (this.verboseStreamLogs) {
        const truncated = cleanData.substring(0, 500) + (cleanData.length > 500 ? '...' : '');
        console.log('[OpenCode CLI stdout]:', truncated);
      }
      if (this.currentConfig?.privacyMode !== 'incognito') this.emit('debug', { type: 'stdout', message: cleanData });

      this.appendRawOutput(cleanData);
      if (this.rawOutputBuffer.length > 200_000) {
        this.rawOutputBuffer = this.rawOutputBuffer.slice(-200_000);
      }

      this.streamParser.feed(cleanData);
    });

    this.ptyProcess.onExit(({ exitCode, signal }) => {
      const exitMsg = `PTY Process exited with code: ${exitCode}, signal: ${signal}`;
      console.log('[OpenCode CLI]', exitMsg);
      this.emit('debug', { type: 'exit', message: exitMsg, data: { exitCode, signal } });
      this.streamParser.flush();
      this.handleProcessExit(exitCode);
    });
  }

  private buildArgsWithPrompt(allArgs: string[]): string[] {
    // Insert the prompt argument after 'run' but before flags.
    const args = [...allArgs];
    const runIdx = args.indexOf('run');
    if (this.promptFilePath && runIdx >= 0) {
      const prompt = fs.readFileSync(this.promptFilePath, 'utf-8');
      args.splice(runIdx + 1, 0, prompt);
    }
    return args;
  }

  /**
   * Get the current session ID
   */
  getSessionId(): string | null {
    return this.currentSessionId;
  }

  /**
   * Get the current task ID
   */
  getTaskId(): string | null {
    return this.currentTaskId;
  }

  /**
   * Check if the adapter has been disposed
   */
  isAdapterDisposed(): boolean {
    return this.isDisposed;
  }

  /**
   * Dispose the adapter and clean up all resources
   * Called when task completes, is cancelled, or on app quit
   */
  dispose(): void {
    if (this.isDisposed) {
      return;
    }

    console.log(`[OpenCode Adapter] Disposing adapter for task ${this.currentTaskId}`);
    this.isDisposed = true;
    this.clearInterruptForceKillTimer();

    // Kill PTY process if running
    if (this.ptyProcess) {
      try {
        this.ptyProcess.kill();
      } catch (error) {
        console.error('[OpenCode Adapter] Error killing PTY process:', error);
      }
      this.ptyProcess = null;
    }

    // Kill non-PTY child process if running (Windows path)
    if (this.childProcess) {
      try {
        this.childProcess.kill();
      } catch (error) {
        console.error('[OpenCode Adapter] Error killing child process:', error);
      }
      this.childProcess = null;
    }

    // Clean up temp prompt file
    if (this.promptFilePath) {
      try {
        fs.unlinkSync(this.promptFilePath);
      } catch {
        // Ignore — file may already be gone
      }
      this.promptFilePath = null;
    }

    // Clear state
    if (this.workspaceConfigPath) {
      try { fs.unlinkSync(this.workspaceConfigPath); } catch { /* Already removed. */ }
      this.workspaceConfigPath = undefined;
    }
    this.revokeToolScope();
    this.currentSessionId = null;
    this.currentTaskId = null;
    this.messages = [];
    this.hasCompleted = true;

    // Reset stream parser
    this.streamParser.reset();

    // Remove all listeners
    this.removeAllListeners();

    console.log('[OpenCode Adapter] Adapter disposed');
  }

  /**
   * Build environment variables with all API keys
   */
  private async buildEnvironment(config?: TaskConfig): Promise<NodeJS.ProcessEnv> {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
    };
    const opencodeConfigHome = path.join(app.getPath('userData'), 'opencode-xdg');
    try {
      fs.mkdirSync(opencodeConfigHome, { recursive: true });
      env.XDG_CONFIG_HOME = opencodeConfigHome;
    } catch (error) {
      console.warn('[OpenCode CLI] Failed to prepare app-scoped XDG_CONFIG_HOME:', error);
    }

    if (config?.privacyMode === 'incognito' && config.taskId) {
      Object.assign(env, privateSessionEnvironment(config.taskId));
    }
    if (app.isPackaged) {
      // Run the bundled CLI with Electron acting as Node (no system Node required).
      env.ELECTRON_RUN_AS_NODE = '1';

      // Log bundled Node.js configuration
      logBundledNodeInfo();

      // Add bundled Node.js to PATH (highest priority)
      const bundledNode = getBundledNodePaths();
      if (bundledNode) {
        // Prepend bundled Node.js bin directory to PATH
        const delimiter = process.platform === 'win32' ? ';' : ':';
        env.PATH = `${bundledNode.binDir}${delimiter}${env.PATH || ''}`;
        // Also expose as NODE_BIN_PATH so agent can use it in bash commands
        env.NODE_BIN_PATH = bundledNode.binDir;
        console.log('[OpenCode CLI] Added bundled Node.js to PATH:', bundledNode.binDir);
      }

      if (process.platform === 'win32') {
        const delimiter = ';';
        const system32 = 'C:\\Windows\\System32';
        const powershell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0';
        const currentPath = env.PATH || '';
        const pathParts = currentPath.split(delimiter).filter(Boolean);
        if (!pathParts.includes(system32)) {
          pathParts.push(system32);
        }
        if (!pathParts.includes(powershell)) {
          pathParts.push(powershell);
        }
        env.PATH = pathParts.join(delimiter);
      }

      // For packaged apps on macOS, also extend PATH to include common Node.js locations as fallback.
      // This avoids using login shell which triggers folder access permissions.
      if (process.platform === 'darwin') {
        env.PATH = getExtendedNodePath(env.PATH);
        console.log('[OpenCode CLI] Extended PATH for packaged app');
      }
    }

    if (config?.buildMode) {
      env.ACCOMPLISH_BUILD_MODE = '1';
      env.ACCOMPLISH_BUILD_WORKSPACE_RELATIVE = config.buildWorkspaceRelativePath || '.';
    }

    // Subscription routing strips key variables. Avoid loading the key store at all.
    const selectedModel = resolveSelectedModelForTask(config?.taskId, config?.agentId);
    const subscription = isPlan(selectedModel?.provider ?? '');
    const apiKeys = subscription ? undefined : await getAllApiKeys();

    if (apiKeys?.anthropic) {
      env.ANTHROPIC_API_KEY = apiKeys.anthropic;
      console.log('[OpenCode CLI] Using Anthropic API key from settings');
    }
    if (apiKeys?.openai) {
      env.OPENAI_API_KEY = apiKeys.openai;
      console.log('[OpenCode CLI] Using OpenAI API key from settings');
    }
    if (apiKeys?.google) {
      env.GOOGLE_GENERATIVE_AI_API_KEY = apiKeys.google;
      console.log('[OpenCode CLI] Using Google API key from settings');
    }
    if (apiKeys?.xai) {
      env.XAI_API_KEY = apiKeys.xai;
      console.log('[OpenCode CLI] Using xAI API key from settings');
    }

    // Set Ollama host if configured
    if (
      !subscription && selectedModel?.provider &&
      selectedModel.provider !== 'anthropic' &&
      selectedModel.provider !== 'openai' &&
      selectedModel.provider !== 'google' &&
      selectedModel.provider !== 'xai' &&
      selectedModel.provider !== 'ollama'
    ) {
      const customProviderKey = await getApiKey(selectedModel.provider);
      if (customProviderKey) {
        // OpenAI-compatible custom providers commonly read OPENAI_API_KEY.
        env.OPENAI_API_KEY = customProviderKey;
      }
    }
    if (selectedModel?.provider === 'ollama' && selectedModel.baseUrl) {
      env.OLLAMA_HOST = selectedModel.baseUrl;
      console.log('[OpenCode CLI] Using Ollama host:', selectedModel.baseUrl);
    }

    // Log config environment variable
    const configPath = this.currentConfigPath || process.env.OPENCODE_CONFIG;
    console.log('[OpenCode CLI] OPENCODE_CONFIG in env:', configPath ?? 'unset');
    if (configPath) {
      env.OPENCODE_CONFIG = configPath;
      console.log('[OpenCode CLI] Passing OPENCODE_CONFIG to subprocess:', env.OPENCODE_CONFIG);
    }

    // Pass task ID to environment for task-scoped page naming in parallel execution
    if (this.currentTaskId) {
      env.ACCOMPLISH_TASK_ID = this.currentTaskId;
      console.log('[OpenCode CLI] Task ID in environment:', this.currentTaskId);
    }
    if (config?.agentId) {
      env.ACCOMPLISH_AGENT_ID = config.agentId;
    }

    this.emit('debug', { type: 'info', message: 'Environment configured with API keys' });

    return env;
  }

  private async buildCliArgs(config: TaskConfig): Promise<string[]> {
    // Get selected model from settings
    const selectedModel = resolveSelectedModelForTask(config.taskId, config.agentId);

    // Write the prompt to a temp file to avoid shell escaping issues.
    // On Windows, PowerShell interprets special characters ($, :, (), etc.)
    // inside double-quoted strings, which corrupts prompts that contain
    // special characters. A temp file bypasses shell interpretation entirely.
    const promptDir = config.privacyMode === 'incognito' && this.currentTaskId ? privateSessionDirectory(this.currentTaskId) : app.getPath('temp');
    const promptFile = path.join(promptDir, `opencode-prompt-${randomUUID()}.txt`);
    fs.writeFileSync(promptFile, config.prompt, 'utf-8');
    this.promptFilePath = promptFile;

    // OpenCode CLI uses: opencode run "message" --format json
    // The prompt is inserted into the shell command separately (see startTask)
    // using shell-safe file reading instead of direct string embedding.
    const args = [
      'run',
      '--format', 'json',
    ];

    // IMPORTANT: Always pass an explicit model to avoid interactive prompts/hangs.
    // Prefer the user-selected model directly (google/*, openai/*, anthropic/*, xai/*, opencode/*).
    // Only fall back when no model is configured.
    const selectedId = selectedModel?.model?.trim();
    const speedMode = getRuntimeSpeedMode(config);
    const complexity = detectTaskComplexity(config.prompt);
    const needsBrowser = detectTaskNeedsBrowser(config);
    const likelySkillOrToolTask =
      needsBrowser ||
      complexity !== 'simple' ||
      /\b(file|folder|rename|move|delete|write|edit|create|install|configure|skill|playbook|news|research|scrape|search|build|code|debug|refactor|test)\b/i.test(
        config.prompt
      );
    const fallbackModelByMode: Record<'fast' | 'balanced' | 'deep', string> = {
      // Keep fast responses for very small direct Q&A, but prefer stronger model
      // whenever we expect tool/skill execution.
      fast: likelySkillOrToolTask ? 'opencode/big-pickle' : 'opencode/gpt-5-nano',
      balanced: likelySkillOrToolTask ? 'opencode/big-pickle' : 'opencode/gpt-5-nano',
      deep: 'opencode/big-pickle',
    };
    const modelForCli = selectedId && selectedId.length > 0
      ? selectedId
      : fallbackModelByMode[speedMode];
    args.push('--model', modelForCli);
    if (!config.sessionId) {
      const title = config.privacyMode === 'incognito' ? 'Incognito chat' : config.prompt
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 80) || 'Local Ollama task';
      args.push('--title', title);
    }
    console.log(
      '[OpenCode CLI] Using OpenCode model for CLI:',
      modelForCli,
      `(speed=${speedMode}, complexity=${complexity}, needsBrowser=${needsBrowser}, skillOrTool=${likelySkillOrToolTask})`
    );
    if (!selectedId) {
      console.warn('[OpenCode CLI] No model selected; using fallback:', modelForCli);
    }

    // Optional: enable OpenCode internal logs (emits to stderr). Disabled by default because
    // on Windows we run under a PTY (stdout+stderr merged), and OpenCode log lines include
    // embedded JSON snippets that can confuse naive NDJSON parsers.
    if (process.env.OPENDESKMATE_OPENCODE_PRINT_LOGS === '1') {
      args.push('--print-logs', '--log-level', 'INFO');
    }

    // Resume session if specified
    if (config.sessionId) {
      args.push('--session', config.sessionId);
    }

    // Use the Accomplish agent for browser automation guidance
    args.push('--standalone', '--agent', 'odm-guarded');

    // Attach files via CLI --file flag instead of inlining content into the
    // prompt. This avoids the Windows command-line length limit (~32K chars)
    // which silently truncates large inlined file content.
    if (config.attachedFiles && config.attachedFiles.length > 0) {
      for (const filePath of config.attachedFiles) {
        args.push('--file', filePath);
      }
    }

    return args;
  }

  private async getPtyModule(): Promise<typeof import('node-pty')> {
    if (this.ptyModule) {
      return this.ptyModule;
    }

    try {
      const module = await import('node-pty');
      this.ptyModule = module;
      return module;
    } catch (error) {
      const details =
        process.platform === 'win32'
          ? 'On Windows, install the "C++ Spectre-mitigated libs (v142)" component in Visual Studio Build Tools, then re-run electron-rebuild.'
          : 'Rebuild native modules for Electron and try again.';
      throw new NodePtyUnavailableError(
        `node-pty failed to load. ${details}`
      );
    }
  }

  private setupStreamParsing(): void {
    this.streamParser.on('message', (message: OpenCodeMessage) => {
      this.hasParsedMessages = true;
      this.handleMessage(message);
    });

    // Handle parse errors gracefully to prevent crashes from non-JSON output
    // PTY combines stdout/stderr, so shell banners, warnings, etc. may appear
    this.streamParser.on('error', (error: Error) => {
      if (this.currentConfig?.buildMode && /Invalid CLI event fields for tool_|incomplete event|buffer size exceeded/i.test(error.message)) this.lostToolEvent = true;
      // Log but don't crash - non-JSON lines are expected from PTY (shell banners, warnings, etc.)
      console.warn('[OpenCode Adapter] Stream parse warning:', error.message);
      this.emit('debug', { type: 'parse-warning', message: error.message });
    });
  }

  private rememberSessionId(message: OpenCodeMessage): boolean {
    const sessionId =
      (message as { sessionID?: unknown }).sessionID ??
      (message as { part?: { sessionID?: unknown } }).part?.sessionID;
    if (typeof sessionId !== 'string' || !sessionId.trim()) return true;
    const nativeSession = sessionId.trim();
    const previous = !this.requestedSessionId && this.currentConfig?.buildMode && this.currentConfig.buildRecoveryFromSessionId;
    if (previous) {
      if (this.currentSessionId) return this.currentSessionId === nativeSession;
      if (this.hasCompleted) return false;
      try {
        if (!this.buildSteeringDirectory) throw new Error('Missing Build task directory');
        bindBuildRecoverySession(this.buildSteeringDirectory, previous, nativeSession);
      } catch {
        this.hasCompleted = true;
        this.emit('complete', { status: 'interrupted', sessionId: previous,
          error: 'Build could not transfer the saved action receipts to the replacement runner. Reopen this task before continuing.' });
        this.killActiveProcessForGuard();
        return false;
      }
    }
    this.currentSessionId = nativeSession;
    return true;
  }

  private handleMessage(message: OpenCodeMessage): void {
    // The request guard explains a pause before OpenCode emits MessageAbortedError.
    // Deliver only the first terminal error, but keep forwarding trailing usage.
    if (this.hasCompleted && message.type === 'error') return;
    if (this.verboseStreamLogs) {
      console.log('[OpenCode Adapter] Handling message type:', message.type);
    }

    if (!this.rememberSessionId(message)) return;

    switch (message.type) {
      // Step start event
      case 'step_start':
        this.emit('progress', { stage: 'init', message: 'Task started' });
        break;

      // Some providers deliver a standalone file part, or just an attachment
      // on an empty assistant text part. Only accepted rasters count as output.
      case 'file':
      case 'text': {
        if (message.type === 'file' && message.role && message.role !== 'assistant') break;
        const content = message.type === 'text' ? message.part.text : '';
        const imageOnly = !content.trim() && nativeAnswerImages(
          message.type === 'file' ? [message.part] : message.part.attachments
        ).length > 0;
        if (message.type === 'file' && !imageOnly) break;
        this.emit('message', message);

        if (content.trim() || imageOnly) {
          this.sawAssistantText = true;
          if (this.lastStepFinishReason === 'tool_use' || this.lastStepFinishReason === 'tool-calls') {
            this.sawAssistantTextAfterLastToolFinish = true;
          }
          const taskMessage: TaskMessage = {
            id: this.generateMessageId(),
            type: 'assistant',
            content: content.trim() ? content : 'Image attached.',
            timestamp: new Date().toISOString(),
          };
          this.messages.push(taskMessage);
        }
        break;
      }

      // Tool call event
      case 'tool_call':
        if (this.currentConfig?.buildMode && this.seenToolLoopInvocationIds.has(message.part.id)) break;
        this.sawAssistantText = false;
        const toolName = message.part.tool || 'unknown';
        const toolInput = message.part.input;

        if (this.verboseStreamLogs) {
          console.log('[OpenCode Adapter] Tool call:', toolName);
        }

        // Forward tool call to message pipeline for UI display.
        this.emit('message', message);
        this.emit('tool-use', toolName, toolInput);
        this.emit('progress', {
          stage: 'tool-use',
          message: `Using ${toolName}`,
        });

        this.trackToolStart(message.part.id, toolName, toolInput);

        // Check if this is AskUserQuestion (requires user input)
        if (toolName === 'AskUserQuestion') {
          this.handleAskUserQuestion(toolInput as AskUserQuestionInput);
        }
        break;

      // Tool use event - combined tool call and result from OpenCode CLI
      case 'tool_use':
        const toolUseMessage = message as import('@accomplish/shared').OpenCodeToolUseMessage;
        const toolUseName = toolUseMessage.part.tool || 'unknown';
        const invocation = toolUseMessage.part.callID || toolUseMessage.part.id;
        const alreadyFinished = this.seenToolLoopInvocationIds.has(invocation) || this.seenToolLoopInvocationIds.has(toolUseMessage.part.id);
        if (!alreadyFinished || !this.currentConfig?.buildMode) this.sawAssistantText = false;
        const pending = this.pendingToolCalls.get(invocation) ?? this.pendingToolCalls.get(toolUseMessage.part.id);
        const toolUseInput = toolUseMessage.part.state?.input ?? pending?.input;
        const toolUseStatus = toolUseMessage.part.state.status;
        // Native error frames can carry the diagnostic under state.error instead of output.
        const nativeError = (toolUseMessage.part.state as { error?: unknown }).error;
        const buildToolError = this.currentConfig?.buildMode
          && toolUseStatus === 'error' && typeof nativeError === 'string' ? nativeError : '';
        const toolUseOutput = toolUseMessage.part.state.output || buildToolError;
        if (toolUseStatus === 'running' || toolUseStatus === 'pending') {
          if (alreadyFinished) break;
          this.trackToolStart(invocation, toolUseName, toolUseInput, toolUseMessage.part.id);
          if (pending) break;
        } else {
          if (pending) {
            this.pendingToolCalls.delete(pending.id);
            if (pending.alias) this.pendingToolCalls.delete(pending.alias);
          }
        }

        // For models that don't emit text messages (like Gemini), emit the tool description
        // as a thinking message so users can see what the AI is doing
        const toolDescription = (toolUseInput as { description?: string })?.description;
        if (toolDescription) {
          // Create a synthetic text message for the description
          const syntheticTextMessage: OpenCodeMessage = {
            type: 'text',
            timestamp: message.timestamp,
            sessionID: message.sessionID,
            part: {
              id: this.generateMessageId(),
              sessionID: toolUseMessage.part.sessionID,
              messageID: toolUseMessage.part.messageID,
              type: 'text',
              text: toolDescription,
            },
          } as import('@accomplish/shared').OpenCodeTextMessage;
          this.emit('message', syntheticTextMessage);
        }

        // Forward to handlers.ts for message processing (screenshots, etc.)
        const forwardedTool = buildToolError && !toolUseMessage.part.state.output
          ? { ...toolUseMessage, part: { ...toolUseMessage.part, state: { ...toolUseMessage.part.state, input: toolUseInput, output: buildToolError } } }
          : toolUseMessage;
        this.emit('message', forwardedTool);

        if (this.verboseStreamLogs) {
          console.log('[OpenCode Adapter] Tool use:', toolUseName, 'status:', toolUseStatus);
        }

        // Emit tool-use event for the call
        this.emit('tool-use', toolUseName, toolUseInput);
        this.emit('progress', {
          stage: 'tool-use',
          message: `Using ${toolUseName}`,
        });

        // If status is completed or error, also emit tool-result
        if (toolUseStatus === 'completed' || toolUseStatus === 'error') {
          this.emit('tool-result', toolUseOutput);
          const outcome = observedToolOutcome({...toolUseMessage.part.state, input:toolUseInput}, toolUseName);
          this.recordToolLoopGuard(
            toolUseName,
            toolUseInput,
            outcome.status === 'error',
            toolUseMessage.part.callID || toolUseMessage.part.id,
            toolUseOutput,
            outcome.exitCode,
            toolUseMessage.part.id,
            pending?.checkRevision,
            toolUseMessage.part.time ?? (toolUseMessage.part.state as {time?: {start:number;end?:number}}).time
          );
        }

        // Check if this is AskUserQuestion (requires user input)
        if (toolUseName === 'AskUserQuestion') {
          this.handleAskUserQuestion(toolUseInput as AskUserQuestionInput);
        }
        break;

      // Tool result event
      case 'tool_result':
        if (this.currentConfig?.buildMode && this.seenToolLoopInvocationIds.has(message.part.toolCallID)) break;
        this.sawAssistantText = false;
        const toolOutput = message.part.output || '';
        if (this.verboseStreamLogs) {
          console.log('[OpenCode Adapter] Tool result received, length:', toolOutput.length);
        }
        const completedCall = this.pendingToolCalls.get(message.part.toolCallID);
        const resultOutcome = completedCall && observedToolOutcome({ status: message.part.isError ? 'error' : 'completed',
          input: completedCall.input, output: toolOutput }, completedCall.name);
        if (resultOutcome?.failure) message = { ...message, part: { ...message.part, isError: true } };
        this.emit('message', message);
        this.emit('tool-result', toolOutput);
        if (completedCall) {
          this.pendingToolCalls.delete(completedCall.id);
          if (completedCall.alias) this.pendingToolCalls.delete(completedCall.alias);
          this.recordToolLoopGuard(completedCall.name, completedCall.input, message.part.isError, completedCall.id, toolOutput, undefined, completedCall.alias,
            completedCall.checkRevision);
        } else if (this.currentConfig?.buildMode && !this.seenToolLoopInvocationIds.has(message.part.toolCallID)) {
          // A result without a corresponding call cannot establish which action ran.
          this.lostToolEvent = true;
        }
        break;

      // Step finish event
      case 'step_finish':
        // Forward step_finish so the app can reconcile provider-reported usage (tokens) even
        // though it isn't shown as a chat message.
        if (!this.forwardStepFinish(message)) break;
        this.lastStepFinishReason = message.part.reason;
        // Only complete if reason is 'stop' or 'end_turn' (final completion)
        // 'tool_use'/'tool-calls' means there are more steps coming
        if (message.part.reason === 'stop' || message.part.reason === 'end_turn') {
          this.scheduleComplete({
            status: 'success',
            sessionId: this.currentSessionId || undefined,
          });
        } else if (message.part.reason === 'error') {
          this.scheduleComplete({
            status: 'error',
            sessionId: this.currentSessionId || undefined,
            error: 'Task failed',
          });
        } else if (message.part.reason === 'tool_use' || message.part.reason === 'tool-calls') {
          this.sawAssistantTextAfterLastToolFinish = false;
        }
        // 'tool_use'/'tool-calls' reason means agent is continuing, don't emit complete
        break;

      // Error event
      case 'error': {
        if (this.hasCompleted) break;
        const problem = message.error as string | { data?: { message?: string }; message?: string; name?: string };
        const detail = typeof problem === 'string' ? problem : problem?.data?.message || problem?.message || problem?.name || 'Model request failed.';
        if (this.currentConfig?.buildMode && /Agent not found:.*odm-guarded/i.test(detail)) {
          this.hasCompleted = true;
          this.emit('complete', { status: 'interrupted', error: 'The Build shell recovery guard did not load. Restart OpenDeskMate.', buildNoRequestsDispatched: true });
          return;
        }
        const pauseAt = detail.indexOf('Build paused before sending a model request.');
        const budgetPause = this.currentConfig?.buildMode && pauseAt >= 0;
        this.hasCompleted = true;
        if (this.completeTimer) clearTimeout(this.completeTimer);
        this.completeTimer = null;
        this.pendingComplete = null;
        this.emit('complete', {
          status: budgetPause ? 'interrupted' : 'error',
          ...(budgetPause && message.buildNoRequestsDispatched === true && !this.recoveringUnreportedTurn
            ? { buildNoRequestsDispatched: true as const } : {}),
          sessionId: this.currentSessionId || undefined,
          error: budgetPause ? detail.slice(pauseAt).split('\n')[0] : detail,
        });
        break;
      }

      default:
        // Cast to unknown to safely access type property for logging
        const unknownMessage = message as unknown as { type: string };
        if (this.verboseStreamLogs) {
          console.log('[OpenCode Adapter] Unknown message type:', unknownMessage.type);
        }
    }
  }

  private handleAskUserQuestion(input: AskUserQuestionInput): void {
    const question = input.questions?.[0];
    if (!question) return;

    const permissionRequest: PermissionRequest = {
      id: this.generateRequestId(),
      taskId: this.currentTaskId || '',
      type: 'question',
      question: question.question,
      options: question.options?.map((o) => ({
        label: o.label,
        description: o.description,
      })),
      multiSelect: question.multiSelect,
      createdAt: new Date().toISOString(),
    };

    this.emit('permission-request', permissionRequest);
  }

  private forwardStepFinish(message: OpenCodeStepFinishMessage): boolean {
    const id = message.part.id;
    if (id && this.reportedSteps.has(id)) return false;
    if (id) this.reportedSteps.add(id);
    this.emit('message', message);
    return true;
  }

  private recoverFinalAssistantMessageFromExport(): boolean {
    const sessionId = this.currentSessionId || this.requestedSessionId;
    if (!sessionId || !this.currentTaskStartedAtMs) {
      return false;
    }

    try {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        XDG_CONFIG_HOME: path.join(app.getPath('userData'), 'opencode-xdg'),
      };
      if (this.currentConfig?.privacyMode === 'incognito' && this.currentTaskId) {
        Object.assign(env, privateSessionEnvironment(this.currentTaskId));
      }
      if (this.currentConfigPath) {
        env.OPENCODE_CONFIG = this.currentConfigPath;
      }

      const cwd = this.currentConfig?.workingDirectory || app.getPath('temp');
      if (this.runnerDatabase) env.OPENCODE_DB = this.runnerDatabase;
      const databasePath = env.OPENCODE_DB
        ? path.resolve(cwd, env.OPENCODE_DB)
        : path.join(env.XDG_DATA_HOME || path.join(app.getPath('home'), '.local', 'share'), 'opencode', 'opencode.db');
      // Build transcripts can include screenshots larger than the export pipe.
      // Fetch the final reply for this invocation before exporting the session.
      let messages = readLastChatReply(databasePath, sessionId, this.currentTaskStartedAtMs);
      const source = messages ? 'session-database' : 'session-export';
      if (!messages) {
        const { command, args: baseArgs } = getOpenCodeCliPath();
        const exportArgs = [...baseArgs, 'session', 'export', sessionId, '--standalone'];
        const result = spawnSync(command, exportArgs, {
          encoding: 'utf-8',
          env,
          cwd,
          timeout: 10_000,
          windowsHide: true,
          shell: process.platform === 'win32' && command.toLowerCase().endsWith('.cmd'),
        });

        if (result.error || !result.stdout) {
          return false;
        }

        const raw = String(result.stdout).replace(/^\uFEFF/, '');
        const jsonStart = raw.indexOf('{');
        if (jsonStart < 0) {
          return false;
        }

        const exported = JSON.parse(raw.slice(jsonStart)) as { info?: { id?: string }; messages?: ExportedMessage[] };
        if (exported.info?.id && exported.info.id !== sessionId) return false;
        messages = Array.isArray(exported.messages) ? exported.messages : [];
      }
      const userTurn = [...messages].reverse().find((entry) => entry.info?.role === 'user')?.info;
      if (!userTurn?.id || !this.currentTaskStartedAtMs ||
          (userTurn.sessionID && userTurn.sessionID !== sessionId) ||
          (userTurn.time?.created ?? 0) < this.currentTaskStartedAtMs) return false;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const exportedMessage = messages[i];
        if (exportedMessage?.info?.role !== 'assistant' || exportedMessage.info.parentID !== userTurn.id) {
          continue;
        }
        if (exportedMessage.info.sessionID && exportedMessage.info.sessionID !== sessionId) continue;
        const createdAt = exportedMessage.info.time?.created;
        if (createdAt !== undefined && createdAt < this.currentTaskStartedAtMs) continue;
        const parts = Array.isArray(exportedMessage.parts) ? exportedMessage.parts : [];
        const scopedProject = !!getWebRun(this.currentConfig)?.tools?.root;
        if (parts.some(part => part.type === 'tool' && !isObservationTool(part.tool ?? '', part.state?.input, scopedProject))) this.exportedAction = true;
        const finish = [...parts].reverse().find((part) => part.type === 'step-finish');
        if (finish?.reason !== 'stop' && finish?.reason !== 'end_turn') {
          continue;
        }
        const textPart = [...parts].reverse().find(
          (part) => part.type === 'text' && typeof part.text === 'string' && part.text.trim()
        );
        if (!textPart?.text) {
          continue;
        }

        const partId = textPart.id || this.generateMessageId();
        const messageId = exportedMessage.info?.id || this.generateMessageId();
        const synthetic: OpenCodeMessage = {
          type: 'text',
          timestamp: Date.now(),
          sessionID: sessionId,
          part: {
            id: partId,
            sessionID: sessionId,
            messageID: messageId,
            type: 'text',
            text: textPart.text,
          },
        };
        console.warn('[OpenCode Adapter] Recovered final assistant message from the saved session:', {
          sessionId,
          messageId,
          textLength: textPart.text.length,
        });
        this.handleMessage(synthetic);
        this.replySource = source;
        // The CLI can exit before forwarding its final step. Reuse this export
        // without scheduling another completion or counting an earlier turn.
        if (finish.id && finish.tokens && createdAt && this.currentTaskStartedAtMs && createdAt >= this.currentTaskStartedAtMs) {
          this.forwardStepFinish({
            type: 'step_finish',
            sessionID: sessionId,
            part: {
              type: 'step-finish',
              id: finish.id,
              messageID: messageId,
              sessionID: sessionId,
              reason: finish.reason,
              tokens: finish.tokens,
              cost: finish.cost,
            },
          });
        }
        this.lastStepFinishReason = finish.reason;
        return true;
      }
    } catch (error) {
      console.warn('[OpenCode Adapter] Failed to recover final assistant message from the saved session:', error);
    }

    return false;
  }

  private handleProcessExit(code: number | null): void {
    this.clearInterruptForceKillTimer();
    let recoveryConfig: TaskConfig | null = null;
    const sessionId = this.currentSessionId || this.requestedSessionId;
    const cleanExit = code === 0 && !this.lostToolEvent && !this.pendingToolCalls.size;
    const recoveryHold = !this.hasCompleted && !this.wasInterrupted
      ? this.pendingShellRecovery(cleanExit) : undefined;
    const finishedTurn = cleanExit
      && (this.pendingComplete?.status === 'success' || this.lastStepFinishReason === 'stop' || this.lastStepFinishReason === 'end_turn');
    const continueCorrection = finishedTurn && !this.wasInterrupted && !this.hasCompleted && sessionId
      && !recoveryHold
      && this.currentConfig?.buildMode && this.buildSteeringDirectory
      && pendingBuildCorrections(this.buildSteeringDirectory).length > 0;
    if (continueCorrection && this.currentConfig && sessionId) {
      if (this.completeTimer) clearTimeout(this.completeTimer);
      this.completeTimer = null;
      this.pendingComplete = null;
      recoveryConfig = { ...this.currentConfig, sessionId, attachedFiles: undefined, prompt: 'Continue with the queued correction above.' };
    } else if (!recoveryHold && this.pendingComplete?.status === 'success' && this.buildSteeringDirectory
      && pendingBuildCorrections(this.buildSteeringDirectory).length) {
      if (this.completeTimer) clearTimeout(this.completeTimer);
      this.completeTimer = null;
      this.pendingComplete = null;
      this.hasCompleted = true;
      this.emit('complete', { status: 'interrupted', sessionId: sessionId || undefined,
        error: 'Your correction is saved. Resume the Build task to apply it.' });
    }

    if (!this.hasParsedMessages && this.rawOutputBuffer.trim()) {
      this.emit('progress', { stage: 'diagnostic', message: 'The runner produced diagnostic output without a structured assistant reply.' });
    }

    if (!recoveryConfig && this.pendingComplete && !this.hasCompleted) {
      if (this.completeTimer) clearTimeout(this.completeTimer);
      this.completeTimer = null;
      const verified = cleanExit && recoveryHold && this.pendingComplete.status === 'success'
        ? recoveryHold : this.confirmSuccessfulTurn(this.pendingComplete);
      this.pendingComplete = null;
      this.hasCompleted = true;
      this.emit('complete', verified);
    }

    // Only emit complete/error if we haven't already received a result message
    if (!recoveryConfig && !this.hasCompleted && !this.pendingComplete) {
      if (this.wasInterrupted) {
        // User interrupted the task - emit interrupted status so they can continue
        console.log('[OpenCode CLI] Task was interrupted by user');
        this.emit('complete', {
          status: 'interrupted',
          sessionId: this.currentSessionId || undefined,
        });
      } else if (recoveryHold) {
        this.hasCompleted = true;
        this.emit('complete', recoveryHold);
      } else if (this.lastStepFinishReason === 'tool_use' || this.lastStepFinishReason === 'tool-calls') {
        if (this.sawAssistantTextAfterLastToolFinish || this.recoverFinalAssistantMessageFromExport()) {
          this.emit('complete', this.confirmSuccessfulTurn({
            status: 'success',
            sessionId: this.currentSessionId || this.requestedSessionId || undefined,
          }));
        } else if (code === 0 && this.canContinueAfterTool(sessionId)) {
          this.emit('complete', this.missingBuildReply(sessionId));
        } else this.emit('error', new Error('OpenCode CLI exited after a tool call without a final assistant response'));
      } else if (code === 0) {
        if (!this.sawAssistantText) {
          this.recoverFinalAssistantMessageFromExport();
        }
        if (this.sawAssistantText) {
          this.emit('complete', this.confirmSuccessfulTurn({
            status: 'success',
            sessionId: this.currentSessionId || this.requestedSessionId || undefined,
          }));
        } else if (this.canContinueAfterTool(sessionId)) {
          this.emit('complete', this.missingBuildReply(sessionId));
        } else if (this.exportedAction || (this.currentConfig?.buildMode && this.currentConfig.buildBaselineId && this.currentConfig.sessionId)) {
          this.emit('complete', { status: 'interrupted', sessionId: this.currentSessionId || undefined,
            error: 'The runner exited without confirming the outcome of prior actions. Inspect the project before resuming the saved task.' });
        } else if (!this.hasParsedMessages && !this.rawOutputBuffer.trim() && this.currentConfig?.sessionId && this.currentConfig.systemPromptAppend?.trim()) {
          // Some older sessions accept the new user message but exit before an
          // assistant turn starts. The prepared system context includes the app's
          // saved conversation. Keep it, the prompt, attachments and workspace;
          // remove only the broken runner session. A fresh run cannot retry again.
          recoveryConfig = { ...this.currentConfig, sessionId: undefined,
            ...(this.currentConfig.buildMode && { buildRecoveryFromSessionId: this.currentConfig.sessionId }) };
        } else {
          this.emit('error', new Error('The agent exited without a reply. Please retry your prompt.'));
        }
      } else if (code !== null) {
        // Error exit
        this.emit('error', new Error(`OpenCode CLI exited with code ${code}`));
      }
    }

    this.ptyProcess = null;
    this.currentTaskId = null;
    this.currentTaskStartedAtMs = null;
    this.requestedSessionId = null;
    this.currentConfig = null;

    if (recoveryConfig) {
      this.emit('progress', {
        stage: 'setup',
        message: continueCorrection ? 'Continuing with your queued correction…'
          : 'The saved agent session returned no reply. Reconnecting with saved conversation context...',
      });
      // The first process exited without reporting whether it contacted a provider.
      void this.startTask(recoveryConfig, true).catch((error: unknown) => {
        this.emit('error', error instanceof Error ? error : new Error(String(error)));
      });
    }
  }

  private pendingShellRecovery(modelFinished = false): TaskResult | undefined {
    const sessionId = this.currentSessionId || this.requestedSessionId || this.currentConfig?.buildRecoveryFromSessionId;
    if (!this.currentConfig?.buildMode || !this.buildSteeringDirectory || !sessionId) return;
    try {
      const state = loadBuildRecoveryState(this.buildSteeringDirectory, sessionId);
      const repair = (kind: string, ids: string[]) => modelFinished && !this.wasInterrupted ? {
        buildCheckRepair: true as const,
        buildRepairKey: createHash('sha256').update(JSON.stringify([kind, [...ids].sort(), this.lastBuildEdit])).digest('hex'),
        ...(this.unresolvedChecks.size > 0 && { buildPendingChecks: [...this.unresolvedChecks.keys()] }),
      } : {};
      if (state.ambiguous.length) {
        const runtimeOnly = runtimeEffects(this.buildSteeringDirectory, sessionId, state.ambiguous).length === state.ambiguous.length;
        return { status: 'interrupted', sessionId, ...repair('effects', state.ambiguous),
          error: runtimeOnly ? runtimeRecoveryGuidance : recoveryGuidance(state) };
      }
      if (state.failedChecks.length) {
        const reviewId = pendingBuildCheckRecheck(this.buildSteeringDirectory, sessionId);
        return { status: 'interrupted', sessionId, ...repair('project', state.failedChecks), ...(reviewId && { buildRecoveryReview: { id: reviewId, kind: 'failed-check' as const } }),
          error: 'A project check failed. It still needs a successful run after the repair before Build can finish.' };
      }
      const persisted = this.currentConfig.privacyMode !== 'incognito'
        ? pendingQualityChecks(this.buildSteeringDirectory, sessionId) : [];
      const outstanding = [...new Set([...persisted, ...this.unresolvedChecks.keys()])];
      // Keep the evidence, but don't buy a new turn after a final reply just
      // to replay a preview probe.
      // Action effects and project checks above, plus task-manager output verification,
      // remain mandatory.
      // OpenCode can persist the final answer without streaming it to us.
      // Check this turn's reply before scheduling another paid repair attempt.
      if (modelFinished && !this.wasInterrupted && outstanding.length &&
          outstanding.every(kind => /^ui-[a-f0-9]{64}$/.test(kind)) &&
          (this.sawAssistantText || this.recoverFinalAssistantMessageFromExport())) {
        if (isVerificationGoal(this.currentConfig.prompt)) {
          const steps = persisted.length ? outstandingPreviewSteps(this.buildSteeringDirectory, sessionId) : [];
          const warning = 'The requested preview check remains unverified' +
            (steps.length ? ' at ' + steps.join(', ') : '') + '. Review the interaction test results in this task.';
          return { status: 'interrupted', sessionId, error: warning, buildPreviewWarning: warning };
        }
        this.previewWarning = 'Some preview interactions remain unverified. Review the interaction test results in this task.';
        return;
      }
      if (outstanding.length) {
        const missing = outstanding;
        return { status: 'interrupted', sessionId, ...repair('checks', missing),
          error: 'A requested Build check has no passing result. ' + outstandingCheckGuidance(this.buildSteeringDirectory, sessionId, missing) };
      }
    } catch {
      return { status: 'interrupted', sessionId, error: 'Build could not verify the saved action receipts. Inspect the project before continuing.' };
    }
  }

  private canContinueAfterTool(sessionId: string | null | undefined): sessionId is string {
    return !!(sessionId && this.currentConfig?.buildMode && !this.wasInterrupted && !this.lostToolEvent
      && !this.pendingToolCalls.size && this.seenToolLoopInvocationIds.size);
  }

  private missingBuildReply(sessionId: string): TaskResult {
    return { status: 'interrupted', sessionId, buildCheckRepair: true, buildRepairKey: 'missing-final-reply',
      error: 'The runner ended after a tool result. Use the existing results to finish the original request and give the user your final answer.' };
  }

  private confirmSuccessfulTurn(result: TaskResult): TaskResult {
    if (result.status !== 'success') return result;
    if (this.lostToolEvent || this.pendingToolCalls.size) return { ...result, status: 'interrupted',
      error: 'The runner did not confirm every tool outcome. Inspect the previous actions before resuming.' };
    this.previewWarning = undefined;
    const recoveryHold = this.pendingShellRecovery(true);
    if (recoveryHold) return recoveryHold;
    if (this.previewWarning) result = { ...result, buildPreviewWarning: this.previewWarning };
    if (!this.previewWarning && this.unresolvedChecks.size) return { ...result, status:'interrupted', error:'A requested Build check has no passing result. Repair it and rerun the same check to verify completion.' };
    if (this.sawAssistantText || this.recoverFinalAssistantMessageFromExport()) {
      if (!this.currentConfig || this.currentConfig.privacyMode === 'incognito') return result;
      return { ...result, replyReceipt: { source: this.replySource, cliVersion: getBundledOpenCodeVersion() || undefined } };
    }
    if (this.canContinueAfterTool(result.sessionId)) return this.missingBuildReply(result.sessionId);
    return { ...result, status: 'interrupted', error: 'The agent stopped without a final assistant reply.' };
  }

  private scheduleComplete(result: TaskResult): void {
    if (this.hasCompleted) {
      return;
    }

    this.pendingComplete = result;
    if (this.completeTimer) {
      clearTimeout(this.completeTimer);
    }

    // Defer completion so any trailing messages in the same chunk are processed first.
    this.completeTimer = setTimeout(() => {
      this.completeTimer = null;
      if (this.hasCompleted) {
        return;
      }
      // Flush any trailing JSON without a newline before marking complete.
      this.streamParser.flush();
      if (this.hasCompleted) return;
      // The final response may already have been in flight when the user sent
      // a correction. Continue the same session once its CLI process exits.
      if (result.status === 'success' && !this.wasInterrupted && this.buildSteeringDirectory
        && pendingBuildCorrections(this.buildSteeringDirectory).length && !this.pendingShellRecovery(true)) return;
      const verified = this.confirmSuccessfulTurn(result);
      this.hasCompleted = true;
      this.emit('complete', verified);
      this.pendingComplete = null;
    }, 0);
  }

  private scheduleInterruptForceKill(): void {
    this.clearInterruptForceKillTimer();

    this.interruptForceKillTimer = setTimeout(() => {
      this.interruptForceKillTimer = null;

      if (!this.childProcess && !this.ptyProcess) {
        return;
      }

      console.warn(
        `[OpenCode CLI] Interrupt did not stop task within ${OpenCodeAdapter.INTERRUPT_FORCE_KILL_MS}ms; forcing termination`
      );

      if (this.childProcess) {
        try {
          killProcessTree(this.childProcess.pid ?? 0);
          this.childProcess.kill();
        } catch {
          // ignore
        }
        return;
      }

      if (this.ptyProcess) {
        const pid = this.ptyProcess.pid ?? 0;
        try {
          this.ptyProcess.kill();
        } catch {
          // ignore, we always try taskkill/process tree next
        }
        try {
          killProcessTree(pid);
        } catch {
          // ignore
        }
      }

      // Last-resort: if the process did not emit an exit event quickly, force
      // local completion so the task queue/UI cannot stay blocked indefinitely.
      setTimeout(() => {
        if (!this.childProcess && !this.ptyProcess) return;
        if (this.hasCompleted || this.pendingComplete) return;
        console.warn('[OpenCode CLI] Forcing local interrupted completion after failed interrupt shutdown');
        this.handleProcessExit(130);
      }, 150).unref?.();
    }, OpenCodeAdapter.INTERRUPT_FORCE_KILL_MS);

    // Avoid keeping app alive on shutdown just because the timer exists.
    this.interruptForceKillTimer.unref?.();
  }

  private trackToolStart(id: string, name: string, input: unknown, alias?: string): void {
    if (!id) { this.lostToolEvent = true; return; }
    const previous = this.pendingToolCalls.get(id) ?? (alias ? this.pendingToolCalls.get(alias) : undefined);
    if (previous && !alias) return;
    const call = { id, name, input: input ?? previous?.input, alias: alias === id ? undefined : alias,
      checkRevision: previous?.checkRevision ?? this.checkRevision };
    if (call.alias) this.pendingToolCalls.set(call.alias, call);
    this.pendingToolCalls.set(id, call);
    if (this.pendingToolCalls.size > 256) {
      this.lostToolEvent = true;
      this.pendingToolCalls.delete(this.pendingToolCalls.keys().next().value!);
    }
  }

  private recordCheckOutcome(failed: string[], passed: string[], atStart?: number, time?: {start:number;end?:number}) {
    // Some CLI versions send just a terminal result. Use native timing when
    // available. Without a start event, only credit serial, ordered results.
    const admitted = atStart ?? (this.pendingToolCalls.size ? -1 : this.checkRevision);
    if (failed.length) {
      const revision = ++this.checkRevision;
      for (const kind of failed) this.unresolvedChecks.set(kind, {revision, ended:time?.end});
    }
    for (const kind of passed) {
      const prior = this.unresolvedChecks.get(kind);
      if (prior && prior.revision <= admitted &&
        (atStart !== undefined || !time?.start || !prior.ended || time.start > prior.ended)) this.unresolvedChecks.delete(kind);
    }
  }

  private recordToolLoopGuard(toolName: string, input: unknown, isError = false, invocationId?: string, output?: string, exitCode?: number, partId?: string,
    checkRevision?: number, time?: {start:number;end?:number}): void {
    if (this.toolLoopGuardTriggered || this.hasCompleted || (this.pendingComplete && this.pendingComplete.status !== 'success')) return;
    const first = !(invocationId && this.seenToolLoopInvocationIds.has(invocationId)) && !(partId && this.seenToolLoopInvocationIds.has(partId));
    if (invocationId) this.seenToolLoopInvocationIds.add(invocationId);
    if (partId) this.seenToolLoopInvocationIds.add(partId);
    if (first && this.currentTaskId && this.currentConfig?.buildMode && /browser|navigate|webfetch/i.test(toolName)) {
      void observeAppVisit(this.currentTaskId, this.currentConfig, input);
    }
    if (isPollingWaitTool(toolName)) return;
    // A check can have the same name after real repair work. Different completed
    // edits give the model another recovery opportunity. Repeating an edit
    // produces the same key regardless of invocation ID or terminal timing.
    if (first && this.currentConfig?.buildMode && !isError && input && typeof input === 'object'
        && ['edit','write','apply_patch'].includes(toolName)) {
      const {filePath, oldString, newString, replaceAll, content, patchText} = input as Record<string, unknown>;
      this.lastBuildEdit = createHash('sha256').update(JSON.stringify([toolName, filePath, oldString, newString, replaceAll, content, patchText])).digest('hex');
    }
    const shell = this.currentConfig?.buildMode && isRecoveryShellTool(toolName);
    const quality = this.currentConfig?.buildMode && isBuildQualityCheckTool(toolName);
    let heldBeforeWrite = false;
    if ((isError || quality) && this.currentConfig?.buildMode && this.currentSessionId && invocationId) {
      try { heldBeforeWrite = wasBuildActionHeld(this.buildSteeringDirectory, this.currentSessionId, invocationId); }
      catch { /* Without a verified refusal, handle the tool as an executed action. */ }
    }
    if (first && quality && !heldBeforeWrite) {
      const { failed, passed } = qualityObligations(input, output, isError);
      this.recordCheckOutcome(failed, passed, checkRevision, time);
      if (this.buildSteeringDirectory && this.currentSessionId && invocationId && this.currentConfig?.privacyMode !== 'incognito') {
        try {
          const labels = qualityCommandLabels(output);
          recordQualityChecks(this.buildSteeringDirectory, this.currentSessionId, invocationId, failed, passed, ...(labels.size ? [labels] : []));
        }
        catch { this.lostToolEvent = true; }
      }
    }
    if (first && this.currentConfig?.buildMode && isBuildUiTest(toolName) && !heldBeforeWrite) {
      const goals = uiTestGoals(input,output,isError);
      this.recordCheckOutcome(isError ? goals : [], isError ? [] : goals, checkRevision, time);
      if (this.buildSteeringDirectory && this.currentSessionId && invocationId) {
        try { recordUiTest(this.buildSteeringDirectory,this.currentSessionId,invocationId,input,output,isError,this.currentConfig.privacyMode !== 'incognito'); }
        catch { this.lostToolEvent = true; }
      }
      if (isError) this.emit('progress', {stage:'tool-recovery', message:'The preview check failed. The agent can inspect the failed step and try a correction.'});
    }
    if (shell) {
      // The desktop and pre-dispatch hook share the same task- and call-bound receipts.
      // A repeated event can carry more evidence (for instance the native process exit code).
      const sessionId = this.currentSessionId;
      try {
        if (!heldBeforeWrite && sessionId && invocationId) {
          const verified = recordBuildShellOutcome(this.buildSteeringDirectory, sessionId, invocationId, toolName, input,
            { status: isError ? 'error' : 'completed', exitCode });
          if (verified) this.recordCheckOutcome([], [verified], checkRevision, time);
        }
        if (!heldBeforeWrite && isError) {
          if (!isRecoveryDiagnosticCommand(input) && (!sessionId || !invocationId ||
              !buildRecoveryGuardReady(this.buildSteeringDirectory, sessionId, invocationId) || (first && !this.pendingShellRecovery()
                && !(this.buildSteeringDirectory && wasBuildActionInspected(this.buildSteeringDirectory, sessionId, invocationId))))) {
            throw new Error('Shell protection was unavailable.');
          }
          if (first) this.emit('progress', { stage: 'tool-recovery', message: isRecoveryDiagnosticCommand(input)
            ? 'The diagnostic returned an error. Build can inspect its output and continue.'
            : 'A shell command failed. Build is inspecting the result before attempting further work.' });
        }
      } catch {
        this.hasCompleted = true;
        this.emit('complete', this.pendingShellRecovery() ?? { status: 'interrupted', sessionId: sessionId || undefined,
          error: 'Build paused because it could not verify the failed shell action or its replay protection. Part of the action may already have taken effect.' });
        this.killActiveProcessForGuard();
        return;
      }
    }
    if (!first) return;
    if (heldBeforeWrite) this.emit('progress', { stage: 'tool-recovery', message: output?.slice(0,1000) || 'Build held this operation before execution. The agent can inspect the original result.' });
    if (!heldBeforeWrite && isError && invocationId && ['edit', 'write', 'apply_patch'].includes(toolName) && this.currentConfig?.buildBaselineId) {
      try {
        const file = path.join(getWorkspaceCheckpointDirectory(this.currentConfig.buildBaselineId), 'held-edits',
          createHash('sha256').update(invocationId).digest('hex') + '.json');
        const held = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (held.tool === toolName) {
          heldBeforeWrite = true;
          this.emit('progress', { stage: 'scope-review', message: 'A proposed edit to ' + held.relative + ' was outside the approved files and was held before writing.' });
        }
      } catch { /* Missing proof cannot establish that an edit was held before execution. */ }
    }
    if (isError && this.currentConfig?.buildMode && !heldBeforeWrite &&
        isGeneralBuildAction(toolName, input, !!getWebRun(this.currentConfig)?.tools?.root)) {
      try {
        const decision = recordFailedBuildAction(this.buildSteeringDirectory, this.currentConfig.workingDirectory,
          this.currentSessionId ?? '', invocationId ?? '', toolName, input);
        if (decision === 'unprotected') throw new Error('The action has no admission receipt.');
        this.emit('progress', { stage: 'tool-recovery', message: decision === 'review'
          ? 'Build can inspect the failed action. Further operations are guarded while its effects are uncertain.'
          : 'Build can inspect the tool error and correct the action.' });
      } catch {
        this.hasCompleted = true;
        this.emit('complete', { status: 'interrupted', sessionId: this.currentSessionId || undefined,
          error: 'Build paused because it could not verify recovery for the failed ' + toolName + ' action. Inspect its effects before continuing.' });
        this.killActiveProcessForGuard();
        return;
      }
    }
    // Build's native before-hook refuses only the repeated call. Its tool error
    // reaches the model, which can choose another approach in this same turn.
    if (this.pendingComplete || this.currentConfig?.buildMode) return;
    const decision = this.toolLoopGuard.record(toolName, input, { isError, output });
    if (!decision.shouldStop) return;
    this.stopRepeatedToolLoop(decision.reason || 'The model appears to be repeating tool calls.');
  }

  private stopRepeatedToolLoop(reason: string): void {
    if (this.toolLoopGuardTriggered || this.hasCompleted || this.pendingComplete) return;
    this.toolLoopGuardTriggered = true;
    const text = [
      'I stopped this run because the model appeared to be stuck repeating the same tool call.',
      '',
      reason,
      '',
      'The repeated tool results were already available, so the model should use the existing result and answer instead of calling the same tool again.',
    ].join('\n');
    const msgId = this.generateMessageId();
    const synthetic: OpenCodeMessage = {
      type: 'text',
      timestamp: Date.now(),
      sessionID: this.currentSessionId || undefined,
      part: {
        id: msgId,
        sessionID: this.currentSessionId || 'unknown',
        messageID: msgId,
        type: 'text',
        text,
      },
    };
    this.handleMessage(synthetic);
    this.emit('debug', { type: 'warn', message: reason });
    this.emit('progress', { stage: 'tool-loop-guard', message: reason });
    this.scheduleComplete({
      status: this.currentConfig?.buildMode ? 'interrupted' : 'success',
      ...(this.currentConfig?.buildMode && { error: reason }),
      sessionId: this.currentSessionId || this.requestedSessionId || undefined,
    });
    this.killActiveProcessForGuard();
  }

  private killActiveProcessForGuard(): void {
    if (this.childProcess) {
      try {
        killProcessTree(this.childProcess.pid ?? 0);
        this.childProcess.kill();
      } catch {
        // ignore
      }
    }
    if (this.ptyProcess) {
      const pid = this.ptyProcess.pid ?? 0;
      try {
        this.ptyProcess.kill();
      } catch {
        // ignore
      }
      try {
        killProcessTree(pid);
      } catch {
        // ignore
      }
    }
  }

  private clearInterruptForceKillTimer(): void {
    if (!this.interruptForceKillTimer) return;
    clearTimeout(this.interruptForceKillTimer);
    this.interruptForceKillTimer = null;
  }

  private generateTaskId(): string {
    return `task_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  private generateMessageId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  private generateRequestId(): string {
    return `req_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  private appendRawOutput(chunk: string): void {
    if (!chunk) return;
    const needsNewline =
      this.rawOutputBuffer.length > 0
      && !this.rawOutputBuffer.endsWith('\n')
      && !chunk.startsWith('\n');
    this.rawOutputBuffer += needsNewline ? `\n${chunk}` : chunk;
  }


  /**
   * Get platform-appropriate shell command
   *
   * In packaged apps on macOS, we use /bin/sh instead of the user's shell
   * to avoid loading ANY user config files. Even non-login zsh loads ~/.zshenv
   * which may reference protected folders and trigger TCC permission dialogs.
   *
   * /bin/sh with -c flag doesn't load any user configuration.
   */
  private getPlatformShell(): string {
    if (process.platform === 'win32') {
      // Use PowerShell on Windows for better compatibility; fallback to cmd.exe
      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      const powershellPath = path.join(
        systemRoot,
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      );
      if (fs.existsSync(powershellPath)) {
        return powershellPath;
      }
      return 'cmd.exe';
    } else if (app.isPackaged && process.platform === 'darwin') {
      // In packaged macOS apps, use /bin/sh to avoid loading user shell configs
      // (zsh always loads ~/.zshenv, which may trigger TCC permissions)
      return '/bin/sh';
    } else {
      // In dev mode, use the user's shell for better compatibility
      const userShell = process.env.SHELL;
      if (userShell) {
        return userShell;
      }
      // Fallback chain: bash -> zsh -> sh
      if (fs.existsSync('/bin/bash')) return '/bin/bash';
      if (fs.existsSync('/bin/zsh')) return '/bin/zsh';
      return '/bin/sh';
    }
  }

  /**
   * Get shell arguments for running a command
   *
   * Note: We intentionally do NOT use login shell (-l) on macOS to avoid
   * triggering folder access permissions (TCC). Login shells load ~/.zprofile
   * and ~/.zshrc which may reference protected folders like Desktop/Documents.
   *
   * Instead, we extend PATH in buildEnvironment() using path_helper and common
   * Node.js installation paths. This is the proper macOS approach for GUI apps.
   */
  private getShellArgs(command: string, shellCmd: string): string[] {
    if (process.platform === 'win32') {
      if (/powershell\.exe$/i.test(shellCmd)) {
        const utf8Preamble = '$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new();';
        return ['-NoProfile', '-Command', `${utf8Preamble} ${command}`];
      }
      // cmd.exe: force UTF-8 codepage for consistent output
      return ['/d', '/s', '/c', `chcp 65001 >NUL & ${command}`];
    } else {
      // Unix shells: -c to run command (no -l to avoid profile loading)
      return ['-c', command];
    }
  }
}

interface AskUserQuestionInput {
  questions?: Array<{
    question: string;
    header?: string;
    options?: Array<{ label: string; description?: string }>;
    multiSelect?: boolean;
  }>;
}

/**
 * Factory function to create a new adapter instance
 * Use this for the new per-task architecture via TaskManager
 */
export function createAdapter(taskId?: string): OpenCodeAdapter {
  return new OpenCodeAdapter(taskId);
}

/**
 * @deprecated Use TaskManager and createAdapter() instead.
 * Singleton instance kept for backward compatibility during migration.
 */
let adapterInstance: OpenCodeAdapter | null = null;

/**
 * @deprecated Use TaskManager and createAdapter() instead.
 * Get the legacy singleton adapter instance.
 */
export function getOpenCodeAdapter(): OpenCodeAdapter {
  if (!adapterInstance) {
    adapterInstance = new OpenCodeAdapter();
  }
  return adapterInstance;
}
