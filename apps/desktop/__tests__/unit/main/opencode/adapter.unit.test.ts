/**
 * Unit tests for OpenCode Adapter
 *
 * Tests the adapter module which manages PTY spawning, stream parsing,
 * and event handling for OpenCode CLI interactions.
 *
 * NOTE: This is a UNIT test, not an integration test.
 * External dependencies (node-pty, fs, child_process) are mocked to test
 * adapter logic in isolation. Internal modules (secureStorage, appSettings,
 * config-generator) are also mocked since this tests the adapter's behavior
 * independent of those implementations.
 *
 * Mocked external services:
 * - node-pty: External process spawning (PTY terminal)
 * - electron: Native desktop APIs
 * - child_process: Process execution
 *
 * @module __tests__/unit/main/opencode/adapter.unit.test
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import type { BufferEncoding } from 'buffer';
import type {
  OpenCodeStepStartMessage,
  OpenCodeTextMessage,
  OpenCodeToolCallMessage,
  OpenCodeToolUseMessage,
  OpenCodeStepFinishMessage,
  OpenCodeErrorMessage,
} from '@accomplish/shared';

// Mock electron module
vi.mock('@main/services/harness-lab/task-version', () => ({ resolveBuildHarnessForTask: vi.fn() }));
const mockApp = {
  isPackaged: false,
  getAppPath: vi.fn(() => '/mock/app/path'),
  getPath: vi.fn((name: string) => `/mock/path/${name}`),
};

vi.mock('electron', () => ({
  app: mockApp,
}));

// Mock fs module
const mockFs = {
  existsSync: vi.fn(() => true),
  readdirSync: vi.fn(() => []),
  readFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
};

vi.mock('fs', () => ({
  default: mockFs,
  existsSync: mockFs.existsSync,
  readdirSync: mockFs.readdirSync,
  readFileSync: mockFs.readFileSync,
  mkdirSync: mockFs.mkdirSync,
  writeFileSync: mockFs.writeFileSync,
}));

// Create a mock PTY process
class MockPty extends EventEmitter {
  pid = 12345;
  killed = false;

  write = vi.fn();
  kill = vi.fn(() => {
    this.killed = true;
  });

  // Helper to simulate data events
  simulateData(data: string) {
    const callbacks = this.listeners('data');
    callbacks.forEach((cb) => (cb as (data: string) => void)(data));
  }

  // Helper to simulate exit
  simulateExit(exitCode: number, signal?: number) {
    const callbacks = this.listeners('exit');
    callbacks.forEach((cb) => (cb as (params: { exitCode: number; signal?: number }) => void)({ exitCode, signal }));
  }

  // Override on to use onData/onExit interface
  onData(callback: (data: string) => void) {
    this.on('data', callback);
    return { dispose: () => this.off('data', callback) };
  }

  onExit(callback: (params: { exitCode: number; signal?: number }) => void) {
    this.on('exit', callback);
    return { dispose: () => this.off('exit', callback) };
  }
}

// Mock node-pty
let mockPtyInstance = new MockPty();
const mockPtySpawn = vi.fn(() => mockPtyInstance);

vi.mock('node-pty', () => ({
  spawn: mockPtySpawn,
}));

class MockChildProcStream extends EventEmitter {
  emitData(text: string, encoding: BufferEncoding = 'utf-8') {
    // adapter listens for Buffer chunks
    this.emit('data', Buffer.from(text, encoding));
  }
}

class MockChildProc extends EventEmitter {
  pid = 23456;
  stdout = new MockChildProcStream();
  stderr = new MockChildProcStream();
  stdin = { write: vi.fn() };
  kill = vi.fn();
}

const mockChildProc = new MockChildProc();
const mockSpawn = vi.fn(() => mockChildProc);

// Mock child_process for execSync + spawn
vi.mock('child_process', () => ({
  execSync: vi.fn(() => '/usr/local/bin/opencode'),
  spawn: mockSpawn,
  spawnSync: vi.fn(),
}));

const isWin = process.platform === 'win32';
function emitCliData(text: string, stream: 'stdout' | 'stderr' = 'stdout') {
  // The adapter now prefers PTY on Windows as well (ConPTY) to avoid the OpenCode
  // exe hanging when spawned without a console.
  void stream;
  void isWin;
  mockPtyInstance.simulateData(text);
}

function emitCliExit(exitCode: number) {
  void isWin;
  mockPtyInstance.simulateExit(exitCode);
}

// Mock secure storage
vi.mock('@main/services/build-mode/token-budget', () => ({ getBuildTokenBudgetEnv: vi.fn(async () => ({})) }));

vi.mock('@main/store/secureStorage', () => ({
  getAllApiKeys: vi.fn(() => Promise.resolve({
    anthropic: 'test-anthropic-key',
    openai: 'test-openai-key',
  })),
  getApiKey: vi.fn(() => Promise.resolve(null)),
}));

// Mock app settings
vi.mock('@main/store/appSettings', () => ({
  getSelectedModel: vi.fn(() => ({ model: 'claude-3-opus-20240229' })),
  getDebugMode: vi.fn(() => false),
  getAgentSpeedMode: vi.fn(() => 'balanced'),
}));

// Mock config generator
vi.mock('@main/opencode/config-generator', () => ({
  generateOpenCodeConfig: vi.fn(() => Promise.resolve('/mock/config/path')),
  ACCOMPLISH_AGENT_NAME: 'accomplish',
}));

// Mock agent context
vi.mock('@main/services/agent-context', () => ({
  resolveSelectedModelForTask: vi.fn(() => ({ model: 'claude-3-opus-20240229' })),
}));

// Mock system-path
vi.mock('@main/utils/system-path', () => ({
  getExtendedNodePath: vi.fn((basePath: string) => basePath || '/usr/bin'),
}));

// Mock bundled-node
vi.mock('@main/utils/bundled-node', () => ({
  getBundledNodePaths: vi.fn(() => null),
  logBundledNodeInfo: vi.fn(),
}));

// Mock permission-api
vi.mock('@main/permission-api', () => ({
  PERMISSION_API_PORT: 9999,
}));

describe('OpenCode Adapter Module', () => {
  let OpenCodeAdapter: typeof import('@main/opencode/adapter').OpenCodeAdapter;
  let createAdapter: typeof import('@main/opencode/adapter').createAdapter;
  let isOpenCodeCliInstalled: typeof import('@main/opencode/adapter').isOpenCodeCliInstalled;
  let getOpenCodeCliVersion: typeof import('@main/opencode/adapter').getOpenCodeCliVersion;
  let OpenCodeCliNotFoundError: typeof import('@main/opencode/adapter').OpenCodeCliNotFoundError;
  let ToolLoopGuard: typeof import('@main/opencode/adapter').ToolLoopGuard;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockFs.readFileSync.mockImplementation((file: string) => {
      const write = mockFs.writeFileSync.mock.calls.findLast(([path]) => path === file);
      return write?.[1] ?? '';
    });

    // Create a fresh mock PTY for each test
    Object.assign(mockPtyInstance, new MockPty());
    mockPtyInstance.killed = false;
    mockPtyInstance.removeAllListeners();

    // Reset mock child process streams/listeners for Windows no-PTY execution
    mockChildProc.removeAllListeners();
    mockChildProc.stdout.removeAllListeners();
    mockChildProc.stderr.removeAllListeners();
    mockChildProc.stdin.write.mockClear();
    mockChildProc.kill.mockClear();

    // Re-import module to get fresh state
    const module = await import('@main/opencode/adapter');
    OpenCodeAdapter = module.OpenCodeAdapter;
    createAdapter = module.createAdapter;
    isOpenCodeCliInstalled = module.isOpenCodeCliInstalled;
    getOpenCodeCliVersion = module.getOpenCodeCliVersion;
    OpenCodeCliNotFoundError = module.OpenCodeCliNotFoundError;
    ToolLoopGuard = module.ToolLoopGuard;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  describe('OpenCodeAdapter Class', () => {
    describe('ToolLoopGuard', () => {
      it('allows productive Build iterations even past the conversation tool limit', () => {
        const guard = new ToolLoopGuard();
        for (let step = 0; step < 100; step++) {
          expect(guard.record('read', { path: 'report' }, { output: String(step), buildMode: true }).shouldStop).toBe(false);
        }
      });

      it('recognizes repeated failures without treating a different result as a repeat', () => {
        const guard = new ToolLoopGuard();
        const fail = () => guard.record('read', { path: 'report' }, { output: 'missing', isError: true });
        expect(fail().shouldStop).toBe(false);
        expect(fail().shouldStop).toBe(false);
        expect(fail().shouldStop).toBe(true);
        expect(guard.record('read', { path: 'report' }, { output: 'ready' }).shouldStop).toBe(false);
      });
      it('stops after the same successful tool call repeats consecutively', () => {
        const guard = new ToolLoopGuard();

        expect(guard.record('Read', { path: 'src/app.ts' }).shouldStop).toBe(false);
        expect(guard.record('Read', { path: 'src/app.ts' }).shouldStop).toBe(false);

        const decision = guard.record('Read', { path: 'src/app.ts' });
        expect(decision.shouldStop).toBe(true);
        expect(decision.reason).toContain('3 times in a row');
      });

      it('does not treat different arguments as the same tool loop', () => {
        const guard = new ToolLoopGuard();

        expect(guard.record('Read', { path: 'src/a.ts' }).shouldStop).toBe(false);
        expect(guard.record('Read', { path: 'src/b.ts' }).shouldStop).toBe(false);
        expect(guard.record('Read', { path: 'src/c.ts' }).shouldStop).toBe(false);
      });

      it('does not count errored tool calls as successful repeats', () => {
        const guard = new ToolLoopGuard();

        expect(guard.record('Read', { path: 'src/app.ts' }).shouldStop).toBe(false);
        expect(guard.record('Read', { path: 'src/app.ts' }, { isError: true }).shouldStop).toBe(false);
        expect(guard.record('Read', { path: 'src/app.ts' }).shouldStop).toBe(false);
      });
    });

    describe('Constructor', () => {
      it('should create adapter instance with optional task ID', () => {
        // Act
        const adapter = new OpenCodeAdapter('test-task-123');

        // Assert
        expect(adapter.getTaskId()).toBe('test-task-123');
        expect(adapter.isAdapterDisposed()).toBe(false);
      });

      it('should create adapter instance without task ID', () => {
        // Act
        const adapter = new OpenCodeAdapter();

        // Assert
        expect(adapter.getTaskId()).toBeNull();
      });
    });

    describe('startTask()', () => {
      it('should spawn PTY process with correct arguments', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter('test-task');
        const config = {
          prompt: 'Test prompt',
          taskId: 'test-task-123',
        };

        // Act
        const task = await adapter.startTask(config);

        // Assert
        expect(mockPtySpawn).toHaveBeenCalled();
        expect(task.id).toBe('test-task-123');
        expect(task.prompt).toBe('Test prompt');
        expect(task.status).toBe('running');
      });

      it('should generate task ID if not provided', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const config = { prompt: 'Test prompt' };

        // Act
        const task = await adapter.startTask(config);

        // Assert
        expect(task.id).toMatch(/^task_\d+_[a-z0-9]+$/);
      });

      it('should emit debug events during startup', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const debugEvents: Array<{ type: string; message: string }> = [];
        adapter.on('debug', (log) => debugEvents.push(log));

        // Act
        await adapter.startTask({ prompt: 'Test' });

        // Assert
        expect(debugEvents.length).toBeGreaterThan(0);
        expect(debugEvents.some((e) => e.type === 'info')).toBe(true);
      });

      it('should throw error if adapter is disposed', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        adapter.dispose();

        // Act & Assert
        await expect(adapter.startTask({ prompt: 'Test' })).rejects.toThrow(
          'Adapter has been disposed'
        );
      });
    });

    describe('Event Emission', () => {
      it('should emit message event when receiving text message', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const messages: unknown[] = [];
        adapter.on('message', (msg) => messages.push(msg));

        await adapter.startTask({ prompt: 'Test' });

        const textMessage: OpenCodeTextMessage = {
          type: 'text',
          part: {
            id: 'msg-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'text',
            text: 'Hello, I am assisting you.',
          },
        };

        // Act
        emitCliData(JSON.stringify(textMessage) + '\n');

        // Assert
        expect(messages.length).toBe(1);
        expect(messages[0]).toMatchObject({ type: 'text' });
      });

      it('should emit progress event on step_start message', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const progressEvents: Array<{ stage: string; message?: string }> = [];
        adapter.on('progress', (p) => progressEvents.push(p));

        await adapter.startTask({ prompt: 'Test' });

        const stepStartMessage: OpenCodeStepStartMessage = {
          type: 'step_start',
          part: {
            id: 'step-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'step-start',
          },
        };

        // Act
        emitCliData(JSON.stringify(stepStartMessage) + '\n');

        // Assert
        expect(progressEvents.length).toBe(1);
        expect(progressEvents[0].stage).toBe('init');
      });

      it('should emit tool-use event on tool_call message', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const toolEvents: Array<[string, unknown]> = [];
        adapter.on('tool-use', (name, input) => toolEvents.push([name, input]));

        await adapter.startTask({ prompt: 'Test' });

        const toolCallMessage: OpenCodeToolCallMessage = {
          type: 'tool_call',
          part: {
            id: 'tool-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'tool-call',
            tool: 'Bash',
            input: { command: 'ls -la' },
          },
        };

        // Act
        emitCliData(JSON.stringify(toolCallMessage) + '\n');

        // Assert
        expect(toolEvents.length).toBe(1);
        expect(toolEvents[0][0]).toBe('Bash');
        expect(toolEvents[0][1]).toEqual({ command: 'ls -la' });
      });

      it('should emit tool-use and tool-result events on tool_use message', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const toolUseEvents: Array<[string, unknown]> = [];
        const toolResultEvents: string[] = [];
        adapter.on('tool-use', (name, input) => toolUseEvents.push([name, input]));
        adapter.on('tool-result', (output) => toolResultEvents.push(output));

        await adapter.startTask({ prompt: 'Test' });

        const toolUseMessage: OpenCodeToolUseMessage = {
          type: 'tool_use',
          part: {
            id: 'tool-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'tool',
            tool: 'Read',
            state: {
              status: 'completed',
              input: { path: '/test/file.txt' },
              output: 'File contents here',
            },
          },
        };

        // Act
        emitCliData(JSON.stringify(toolUseMessage) + '\n');

        // Assert
        expect(toolUseEvents.length).toBe(1);
        expect(toolUseEvents[0][0]).toBe('Read');
        expect(toolResultEvents.length).toBe(1);
        expect(toolResultEvents[0]).toBe('File contents here');
      });

      it('pauses when step_finish reports stop without a final assistant reply', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const completeEvents: Array<{ status: string; sessionId?: string }> = [];
        adapter.on('complete', (result) => completeEvents.push(result));

        await adapter.startTask({ prompt: 'Test' });

        const stepFinishMessage: OpenCodeStepFinishMessage = {
          type: 'step_finish',
          part: {
            id: 'step-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'step-finish',
            reason: 'stop',
          },
        };

        // Act
        emitCliData(JSON.stringify(stepFinishMessage) + '\n');
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Assert
        expect(completeEvents.length).toBe(1);
        expect(completeEvents[0].status).toBe('interrupted');
      });

      it('should not emit complete event on step_finish with tool_use reason', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const completeEvents: Array<{ status: string }> = [];
        adapter.on('complete', (result) => completeEvents.push(result));

        await adapter.startTask({ prompt: 'Test' });

        const stepFinishMessage: OpenCodeStepFinishMessage = {
          type: 'step_finish',
          part: {
            id: 'step-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'step-finish',
            reason: 'tool_use',
          },
        };

        // Act
        emitCliData(JSON.stringify(stepFinishMessage) + '\n');

        // Assert
        expect(completeEvents.length).toBe(0);
      });

      it('resumes a correction submitted during a final reply with the same task, session, checkpoint and allowance', async () => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        adapter.on('complete', complete);
        const { getBuildTokenBudgetEnv } = await import('@main/services/build-mode/token-budget');
        const steering = await import('@main/services/build-mode/steering');
        const pending = vi.spyOn(steering, 'pendingBuildCorrections').mockReturnValue([]);
        const config = { prompt: 'Original goal', taskId: 'running-task', sessionId: 'native-session',
          agentId: 'builder', buildMode: true, workingDirectory: '/project', buildBudgetScopeId: 'one-allowance' };
        try {
          await adapter.startTask(config);
          pending.mockReturnValue([{ id: 'msg_1234', text: 'Keep my original colors.' }]);
          const resume = vi.spyOn(adapter, 'startTask');
          emitCliData(JSON.stringify({ type: 'step_finish', sessionID: config.sessionId, part: {
            id: 'step-1', sessionID: config.sessionId, messageID: 'msg-1', type: 'step-finish', reason: 'stop',
          } }) + '\n');
          await new Promise(resolve => setTimeout(resolve, 5));
          expect(complete).not.toHaveBeenCalled();
          emitCliExit(0);
          await vi.waitFor(() => expect(getBuildTokenBudgetEnv).toHaveBeenCalledTimes(2));
          expect(resume).toHaveBeenCalledWith(expect.objectContaining({ ...config, prompt: expect.stringContaining('queued correction') }), true);
          expect(getBuildTokenBudgetEnv).toHaveBeenLastCalledWith('one-allowance');
          expect(complete).not.toHaveBeenCalled();
        } finally { pending.mockRestore(); adapter.dispose(); }
      });

      it('reports each step once, including usage recovered with the final response', async () => {
        const { spawnSync } = await import('child_process');
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        adapter.on('complete', complete);
        const inputs: number[] = [];
        adapter.on('message', (message) => {
          if (message.type === 'step_finish') inputs.push(message.part.tokens?.input ?? 0);
        });
        await adapter.startTask({ prompt: 'Test' });
        const step = {
          type: 'step_finish',
          sessionID: 'session-123',
          part: { type: 'step-finish', id: 'step-1', reason: 'tool_use', tokens: { input: 30 } },
        };
        emitCliData(JSON.stringify(step) + '\n');
        emitCliData(JSON.stringify(step) + '\n');
        const stdout = JSON.stringify({ messages: [
          { info: { id: 'user-current', role: 'user', time: { created: Date.now() } } },
          {
            info: { id: 'msg-2', role: 'assistant', parentID: 'user-current', time: { created: Date.now() } },
            parts: [
              { type: 'text', id: 'text-2', text: 'Done.' },
              { type: 'step-finish', id: 'step-2', reason: 'stop', tokens: { input: 40 } },
            ],
          },
          {
            info: { id: 'late-earlier-run', role: 'assistant', parentID: 'user-previous', time: { created: Date.now() } },
            parts: [
              { type: 'text', text: 'Previous reply' },
              { type: 'step-finish', id: 'wrong', reason: 'stop', tokens: { input: 99 } },
            ],
          },
        ] });
        vi.mocked(spawnSync).mockReturnValueOnce({ stdout } as ReturnType<typeof spawnSync>);
        emitCliExit(0);
        expect(inputs).toEqual([30, 40]);
        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ replyReceipt: expect.objectContaining({ source: 'session-export' }) }));
      });

      it('should emit complete with error status on error message', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const completeEvents: Array<{ status: string; error?: string }> = [];
        adapter.on('complete', (result) => completeEvents.push(result));

        await adapter.startTask({ prompt: 'Test' });

        const errorMessage: OpenCodeErrorMessage = {
          type: 'error',
          error: 'Something went wrong',
        };

        // Act
        emitCliData(JSON.stringify(errorMessage) + '\n');

        // Assert
        expect(completeEvents.length).toBe(1);
        expect(completeEvents[0].status).toBe('error');
        expect(completeEvents[0].error).toBe('Something went wrong');
      });

      it('keeps the Build pause explanation when the CLI reports a second abort', async () => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        adapter.on('complete', complete);
        await adapter.startTask({ prompt: 'Test', buildMode: true });

        const error = 'Build paused before sending a model request. Raise the task limit to resume.';
        emitCliData(JSON.stringify({ type: 'error', sessionID: 'session-123', error: { name: 'UnknownError', data: { message: error } } }) + '\n');
        emitCliData(JSON.stringify({ type: 'error', error: { name: 'MessageAbortedError' } }) + '\n');

        expect(complete).toHaveBeenCalledOnce();
        expect(complete).toHaveBeenCalledWith({ status: 'interrupted', sessionId: 'session-123', error });
      });

      it.each([
        [true, true, true], [true, false, false], [false, true, false],
      ])('only forwards confirmed zero dispatch for a guarded Build pause (%s, %s)', async (buildMode, reportedZero, expectedZero) => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        adapter.on('complete', complete);
        await adapter.startTask({ prompt: 'Test', buildMode });
        const error = 'Build paused before sending a model request. Raise the task limit to resume.';
        emitCliData(JSON.stringify({ type: 'error', sessionID: 'session-123', error, buildNoRequestsDispatched: reportedZero }) + '\n');
        expect(complete).toHaveBeenCalledOnce();
        expect(complete.mock.calls[0][0].buildNoRequestsDispatched).toBe(expectedZero || undefined);
      });

      it('should emit permission-request event for AskUserQuestion tool', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter('test-task');
        const permissionRequests: unknown[] = [];
        adapter.on('permission-request', (req) => permissionRequests.push(req));

        await adapter.startTask({ prompt: 'Test' });

        const toolCallMessage: OpenCodeToolCallMessage = {
          type: 'tool_call',
          part: {
            id: 'tool-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'tool-call',
            tool: 'AskUserQuestion',
            input: {
              questions: [
                {
                  question: 'Do you want to proceed?',
                  options: [
                    { label: 'Yes', description: 'Proceed with action' },
                    { label: 'No', description: 'Cancel' },
                  ],
                },
              ],
            },
          },
        };

        // Act
        emitCliData(JSON.stringify(toolCallMessage) + '\n');

        // Assert
        expect(permissionRequests.length).toBe(1);
        const req = permissionRequests[0] as { question: string; options: Array<{ label: string }> };
        expect(req.question).toBe('Do you want to proceed?');
        expect(req.options).toHaveLength(2);
      });
    });

    describe('Stream Parser Integration', () => {
      it('should handle multiple JSON messages in single data chunk', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const messages: unknown[] = [];
        adapter.on('message', (msg) => messages.push(msg));

        await adapter.startTask({ prompt: 'Test' });

        const message1: OpenCodeTextMessage = {
          type: 'text',
          part: { id: '1', sessionID: 's', messageID: 'm', type: 'text', text: 'First' },
        };
        const message2: OpenCodeTextMessage = {
          type: 'text',
          part: { id: '2', sessionID: 's', messageID: 'm', type: 'text', text: 'Second' },
        };

        // Act
        emitCliData(
          JSON.stringify(message1) + '\n' + JSON.stringify(message2) + '\n'
        );

        // Assert
        expect(messages.length).toBe(2);
      });

      it('should handle split JSON messages across data chunks', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const messages: unknown[] = [];
        adapter.on('message', (msg) => messages.push(msg));

        await adapter.startTask({ prompt: 'Test' });

        const fullMessage: OpenCodeTextMessage = {
          type: 'text',
          part: { id: '1', sessionID: 's', messageID: 'm', type: 'text', text: 'Complete message' },
        };
        const jsonStr = JSON.stringify(fullMessage);
        const splitPoint = Math.floor(jsonStr.length / 2);

        // Act - send message in two parts
        emitCliData(jsonStr.substring(0, splitPoint));
        emitCliData(jsonStr.substring(splitPoint) + '\n');

        // Assert
        expect(messages.length).toBe(1);
      });

      it('should skip non-JSON lines without crashing', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const messages: unknown[] = [];
        const debugEvents: unknown[] = [];
        adapter.on('message', (msg) => messages.push(msg));
        adapter.on('debug', (d) => debugEvents.push(d));

        await adapter.startTask({ prompt: 'Test' });

        const validMessage: OpenCodeTextMessage = {
          type: 'text',
          part: { id: '1', sessionID: 's', messageID: 'm', type: 'text', text: 'Valid' },
        };

        // Act - send non-JSON followed by valid JSON
        emitCliData('Shell banner: Welcome to zsh\n');
        emitCliData(JSON.stringify(validMessage) + '\n');

        // Assert
        expect(messages.length).toBe(1);
      });

      it('should strip ANSI escape codes from data', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const messages: unknown[] = [];
        adapter.on('message', (msg) => messages.push(msg));

        await adapter.startTask({ prompt: 'Test' });

        const validMessage: OpenCodeTextMessage = {
          type: 'text',
          part: { id: '1', sessionID: 's', messageID: 'm', type: 'text', text: 'Valid' },
        };

        // Act - send JSON with ANSI codes
        const ansiWrapped = '\x1B[32m' + JSON.stringify(validMessage) + '\x1B[0m\n';
        emitCliData(ansiWrapped);

        // Assert
        expect(messages.length).toBe(1);
      });
    });

    describe('Process Exit Handling', () => {
      it('should emit complete on normal exit (code 0)', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const completeEvents: Array<{ status: string }> = [];
        adapter.on('complete', (result) => completeEvents.push(result));

        await adapter.startTask({ prompt: 'Test' });

        // Act
        emitCliData(JSON.stringify({ type: 'text', part: {
          id: 'reply', type: 'text', text: 'Done', sessionID: 'session-1', messageID: 'reply',
        } }) + '\n');
        emitCliExit(0);

        // Assert
        expect(completeEvents.length).toBe(1);
        expect(completeEvents[0].status).toBe('success');
      });

      it('reports an empty fresh run as an error, not success', async () => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        const error = vi.fn();
        adapter.on('complete', complete);
        adapter.on('error', error);
        await adapter.startTask({ prompt: 'Hello' });
        emitCliExit(0);
        expect(complete).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('without a reply') }));
      });

      it('keeps diagnostic CLI output separate from a real assistant answer', async () => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn(), error = vi.fn(), progress = vi.fn(), message = vi.fn();
        adapter.on('complete', complete).on('error', error).on('progress', progress).on('message', message);
        await adapter.startTask({ prompt: 'Check the project' });
        emitCliData('WARNING: package manager detected a stale cache.\n');
        emitCliExit(0);
        expect(message).not.toHaveBeenCalled();
        expect(complete).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledOnce();
        expect(progress).toHaveBeenCalledWith(expect.objectContaining({ stage: 'diagnostic' }));
      });

      it('holds a Build after an ambiguous nonzero command exit without replaying it', async () => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        adapter.on('complete', complete);
        await adapter.startTask({ prompt: 'Apply the changes', buildMode: true });
        const retry = vi.spyOn(adapter, 'startTask');
        emitCliData(JSON.stringify({ type: 'tool_use', part: { tool: 'bash', id: 'apply', callID: 'c1',
          state: { status: 'completed', input: { command: 'apply-changes' }, metadata: { exit: 2 }, output: 'partially applied' } } }) + '\n');
        expect(complete).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'interrupted', error: expect.stringContaining('already have taken effect') }));
        emitCliExit(0);
        expect(retry).not.toHaveBeenCalled();
        expect(complete).toHaveBeenCalledTimes(1);
      });

      it.each([false, true])('recovers an empty resumed run once with its context (empty recovery: %s)', async (emptyRecovery) => {
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        const error = vi.fn();
        const progress = vi.fn();
        adapter.on('complete', complete);
        adapter.on('error', error);
        adapter.on('progress', progress);
        const config = {
          taskId: 'existing-build-task', prompt: 'Explain this project', sessionId: 'legacy-session',
          resumeSystemPromptAppend: 'Agent instructions',
          systemPromptAppend: 'Agent instructions\n\nRecent conversation:\nuser: Preserve the calculator features.',
          workingDirectory: '/calculator', agentId: 'builder', buildMode: true,
          buildWorkspaceRelativePath: 'calculator', attachedFiles: ['/reference.txt'],
        };
        const { generateOpenCodeConfig } = await import('@main/opencode/config-generator');
        await adapter.startTask(config);
        expect(generateOpenCodeConfig).toHaveBeenLastCalledWith(expect.objectContaining({
          systemPromptAppend: config.resumeSystemPromptAppend,
        }));
        const start = vi.spyOn(adapter, 'startTask');
        mockPtySpawn.mockImplementationOnce(() => {
          mockPtyInstance = new MockPty();
          return mockPtyInstance;
        });
        emitCliExit(0);
        await vi.waitFor(() => expect(mockPtySpawn).toHaveBeenCalledTimes(2));
        expect(start).toHaveBeenCalledExactlyOnceWith({ ...config, sessionId: undefined }, true);
        expect(generateOpenCodeConfig).toHaveBeenLastCalledWith(expect.objectContaining({
          systemPromptAppend: config.systemPromptAppend,
        }));
        expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('saved conversation context') }));
        expect(complete).not.toHaveBeenCalled();
        if (!emptyRecovery) {
          emitCliData(JSON.stringify({ type: 'text', part: {
            id: 'reply', type: 'text', text: 'Your project is a calculator.', sessionID: 'fresh-session', messageID: 'reply',
          } }) + '\n');
        }
        emitCliExit(0);
        expect(start).toHaveBeenCalledTimes(1);
        if (emptyRecovery) {
          expect(error).toHaveBeenCalledOnce();
          expect(complete).not.toHaveBeenCalled();
        } else {
          expect(error).not.toHaveBeenCalled();
          expect(complete).toHaveBeenCalledExactlyOnceWith({ status: 'success', sessionId: 'fresh-session',
            replyReceipt: expect.objectContaining({ source: 'stream' }) });
        }
      });

      it('does not restart a resumed run after agent activity', async () => {
        const adapter = new OpenCodeAdapter();
        const error = vi.fn();
        adapter.on('error', error);
        await adapter.startTask({ prompt: 'Test', sessionId: 'old', systemPromptAppend: 'Recent conversation: Test' });
        const start = vi.spyOn(adapter, 'startTask');
        emitCliData(JSON.stringify({ type: 'step_start', part: {
          id: 'step', type: 'step-start', sessionID: 'old', messageID: 'msg',
        } }) + '\n');
        emitCliExit(0);
        expect(start).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledOnce();
      });

      (isWin ? it : it.skip)('recovers through Windows stdout pipes and delivers the fresh reply', async () => {
        vi.stubEnv('OPENDESKMATE_WINDOWS_FORCE_NO_PTY', '1');
        vi.stubEnv('OPENDESKMATE_WINDOWS_FORCE_PTY', '0');
        try {
          const adapter = new OpenCodeAdapter();
          const complete = vi.fn();
          const error = vi.fn();
          const message = vi.fn();
          adapter.on('complete', complete);
          adapter.on('error', error);
          adapter.on('message', message);
          await adapter.startTask({ prompt: 'Hello', sessionId: 'legacy', systemPromptAppend: 'Recent conversation: Hello' });
          const replacementProcess = new MockChildProc();
          mockSpawn.mockReturnValueOnce(replacementProcess);
          mockChildProc.emit('close', 0, null);
          await vi.waitFor(() => expect(mockSpawn).toHaveBeenCalledTimes(2));
          const args = mockSpawn.mock.calls[1] as unknown as [string, string[]];
          expect(args[1]).not.toContain('--session');
          replacementProcess.stdout.emitData(JSON.stringify({ type: 'text', part: {
            id: 'reply', type: 'text', text: 'Hello from the recovered agent.', sessionID: 'fresh', messageID: 'reply',
          } }) + '\n');
          replacementProcess.emit('close', 0, null);
          expect(message).toHaveBeenCalledWith(expect.objectContaining({ type: 'text' }));
          expect(complete).toHaveBeenCalledExactlyOnceWith({ status: 'success', sessionId: 'fresh',
            replyReceipt: expect.objectContaining({ source: 'stream' }) });
          expect(error).not.toHaveBeenCalled();
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it('should emit error on non-zero exit code', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const errorEvents: Error[] = [];
        adapter.on('error', (err) => errorEvents.push(err));

        await adapter.startTask({ prompt: 'Test' });

        // Act
        emitCliExit(1);

        // Assert
        expect(errorEvents.length).toBe(1);
        expect(errorEvents[0].message).toContain('exited with code 1');
      });

      it('should emit interrupted status when interrupted', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const completeEvents: Array<{ status: string }> = [];
        adapter.on('complete', (result) => completeEvents.push(result));

        await adapter.startTask({ prompt: 'Test' });

        // Act
        await adapter.interruptTask();
        emitCliExit(1);

        // Assert
        expect(completeEvents.length).toBe(1);
        expect(completeEvents[0].status).toBe('interrupted');
      });

      it('keeps a pending correction for explicit resume when the user stops Build', async () => {
        const steering = await import('@main/services/build-mode/steering');
        const pending = vi.spyOn(steering, 'pendingBuildCorrections').mockReturnValue([]);
        const adapter = new OpenCodeAdapter();
        const complete = vi.fn();
        adapter.on('complete', complete);
        const config = { taskId: 'stopped-build', prompt: 'Initial prompt', buildMode: true, sessionId: 'native-session',
          agentId: 'builder', buildBudgetScopeId: 'original-allowance' };
        try {
          await adapter.startTask(config);
          pending.mockReturnValue([{ id: 'msg_444', text: 'Keep my colors' }]);
          const resume = vi.spyOn(adapter, 'startTask');
          await adapter.interruptTask();
          emitCliExit(1);
          expect(complete).toHaveBeenCalledWith(expect.objectContaining({ status: 'interrupted' }));
          expect(resume).not.toHaveBeenCalled();
          await adapter.startTask({ ...config, prompt: 'Continue.' });
          expect(mockFs.writeFileSync.mock.calls.some(([, value]) => typeof value === 'string'
            && value.includes('Keep my colors') && value.includes('Continue.'))).toBe(true);
        } finally { pending.mockRestore(); adapter.dispose(); }
      });

      it('should not emit duplicate complete events', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        const completeEvents: Array<{ status: string }> = [];
        adapter.on('complete', (result) => completeEvents.push(result));

        await adapter.startTask({ prompt: 'Test' });

        // Emit step_finish first (marks hasCompleted = true)
        const stepFinish: OpenCodeStepFinishMessage = {
          type: 'step_finish',
          part: {
            id: 'step-1',
            sessionID: 'session-123',
            messageID: 'message-123',
            type: 'step-finish',
            reason: 'stop',
          },
        };
        emitCliData(JSON.stringify(stepFinish) + '\n');

        // Act - then exit
        emitCliExit(0);
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Assert - should only have one complete event
        expect(completeEvents.length).toBe(1);
      });
    });

    describe('sendResponse()', () => {
      it('should write response to PTY', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        await adapter.startTask({ prompt: 'Test' });

        // Act
        await adapter.sendResponse('user input');

        // Assert
        expect(mockPtyInstance.write).toHaveBeenCalledWith('user input\n');
      });

      it('should throw error if no active process', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        // Don't start a task

        // Act & Assert
        await expect(adapter.sendResponse('input')).rejects.toThrow('No active process');
      });
    });

    describe('cancelTask()', () => {
      it.each(['cancelTask', 'interruptTask'] as const)('revokes the live task tool lease immediately on %s', async method => {
        const scopes = await import('@main/runtime/task-tool-scope');
        const issue = vi.spyOn(scopes, 'issueToolScope');
        const adapter = new OpenCodeAdapter();
        await adapter.startTask({ taskId: 'active', prompt: 'Test' });
        const headers = { authorization: 'Bearer ' + issue.mock.results[0].value.token };
        expect(scopes.resolveToolScope(headers)?.taskId).toBe('active');
        const signal = scopes.toolScopeSignal(headers);
        await adapter[method]();
        expect(signal?.aborted).toBe(true);
        expect(scopes.resolveToolScope(headers)).toBeUndefined();
        adapter.dispose();
      });

      it('does not issue a late lease if stopped during startup', async () => {
        const scopes = await import('@main/runtime/task-tool-scope');
        const issue = vi.spyOn(scopes, 'issueToolScope');
        const adapter = new OpenCodeAdapter();
        const starting = adapter.startTask({ prompt: 'Test' });
        await adapter.cancelTask();
        await expect(starting).rejects.toThrow('stopped');
        expect(issue).not.toHaveBeenCalled();
      });

      it('should kill PTY process', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        await adapter.startTask({ prompt: 'Test' });

        // Act
        await adapter.cancelTask();

        // Assert
        expect(mockPtyInstance.kill).toHaveBeenCalled();
      });
    });

    describe('interruptTask()', () => {
      it('should send Ctrl+C to PTY', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        await adapter.startTask({ prompt: 'Test' });

        // Act
        await adapter.interruptTask();

        // Assert
        expect(mockPtyInstance.write).toHaveBeenCalledWith('\x03');
      });

      it('should handle interrupt when no active process', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        // Don't start a task

        // Act - should not throw
        await adapter.interruptTask();

        // Assert
        expect(mockPtyInstance.write).not.toHaveBeenCalled();
      });
    });

    describe('dispose()', () => {
      it('should cleanup PTY process and state', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter('test-task');
        await adapter.startTask({ prompt: 'Test' });

        // Act
        adapter.dispose();

        // Assert
        expect(adapter.isAdapterDisposed()).toBe(true);
        expect(adapter.getTaskId()).toBeNull();
        expect(adapter.getSessionId()).toBeNull();
        expect(mockPtyInstance.kill).toHaveBeenCalled();
      });

      it('should be idempotent (safe to call multiple times)', () => {
        // Arrange
        const adapter = new OpenCodeAdapter();

        // Act - call dispose multiple times
        adapter.dispose();
        adapter.dispose();
        adapter.dispose();

        // Assert - should not throw
        expect(adapter.isAdapterDisposed()).toBe(true);
      });

      it('should remove all event listeners', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        let messageCount = 0;
        adapter.on('message', () => messageCount++);
        await adapter.startTask({ prompt: 'Test' });

        // Act
        adapter.dispose();
        adapter.emit('message', {} as OpenCodeTextMessage);

        // Assert - listener should have been removed
        expect(messageCount).toBe(0);
      });
    });

    describe('Session Management', () => {
      it('should track session ID from step_start message', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();
        await adapter.startTask({ prompt: 'Test' });

        const stepStart: OpenCodeStepStartMessage = {
          type: 'step_start',
          part: {
            id: 'step-1',
            sessionID: 'session-abc-123',
            messageID: 'message-123',
            type: 'step-start',
          },
        };

        // Act
        emitCliData(JSON.stringify(stepStart) + '\n');

        // Assert
        expect(adapter.getSessionId()).toBe('session-abc-123');
      });

      it('should support resuming sessions', async () => {
        // Arrange
        const adapter = new OpenCodeAdapter();

        // Act
        const task = await adapter.resumeSession('existing-session', 'Continue task');

        // Assert
        expect(task.prompt).toBe('Continue task');
        expect(mockPtySpawn).toHaveBeenCalled();
      });
    });
  });

  describe('Factory Functions', () => {
    describe('createAdapter()', () => {
      it('should create a new adapter instance', () => {
        // Act
        const adapter = createAdapter('task-123');

        // Assert
        expect(adapter).toBeInstanceOf(OpenCodeAdapter);
        expect(adapter.getTaskId()).toBe('task-123');
      });
    });

    describe('isOpenCodeCliInstalled()', () => {
      it('should return boolean indicating CLI availability', async () => {
        // Act
        const result = await isOpenCodeCliInstalled();

        // Assert
        expect(typeof result).toBe('boolean');
      });
    });

    describe('getOpenCodeCliVersion()', () => {
      it('should return version string or null', async () => {
        // Act
        const result = await getOpenCodeCliVersion();

        // Assert
        expect(result === null || typeof result === 'string').toBe(true);
      });
    });
  });

  describe('OpenCodeCliNotFoundError', () => {
    it('should have correct error name', () => {
      // Act
      const error = new OpenCodeCliNotFoundError();

      // Assert
      expect(error.name).toBe('OpenCodeCliNotFoundError');
    });

    it('should have descriptive message', () => {
      // Act
      const error = new OpenCodeCliNotFoundError();

      // Assert
      expect(error.message).toContain('OpenCode CLI is not available');
      expect(error.message).toContain('reinstall');
    });
  });
});
