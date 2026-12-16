/**
 * Integration tests for Execution page
 * Tests rendering with active task, message display, and permission dialog
 * @module __tests__/integration/renderer/pages/Execution.integration.test
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { render } from '../render-with-theme';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { Task, TaskStatus, TaskMessage, PermissionRequest } from '@accomplish/shared';
import { createMockAccomplish } from '../../../test-utils/mock-accomplish';
import { setActivityBubbleVisibility } from '@/stores/activityBubbleStore';
import { useAgentQuestionStore } from '@/stores/agentQuestionStore';

// Create mock functions
const mockLoadTaskById = vi.fn();
const mockAddTaskUpdate = vi.fn();
const mockAddTaskUpdateBatch = vi.fn();
const mockUpdateTaskStatus = vi.fn();
const mockSetPermissionRequest = vi.fn();
const mockRespondToPermission = vi.fn();
const mockSendFollowUp = vi.fn();
const mockCancelTask = vi.fn();
const mockInterruptTask = vi.fn();
const mockOnTaskUpdate = vi.fn();
const mockOnTaskUpdateBatch = vi.fn();
const mockOnPermissionRequest = vi.fn();
const mockOnTaskStatusChange = vi.fn();

// Helper to create mock task
function createMockTask(
  id: string,
  prompt: string = 'Test task',
  status: TaskStatus = 'running',
  messages: TaskMessage[] = []
): Task {
  return {
    id,
    prompt,
    status,
    messages,
    createdAt: new Date().toISOString(),
  };
}

// Helper to create mock message
function createMockMessage(
  id: string,
  type: 'assistant' | 'user' | 'tool' | 'system' = 'assistant',
  content: string = 'Test message'
): TaskMessage {
  return {
    id,
    type,
    content,
    timestamp: new Date().toISOString(),
  };
}

// Mock accomplish API
const mockAccomplish = createMockAccomplish({
  getOnboardingComplete: vi.fn().mockResolvedValue(true),
  getPendingPermissionRequests: vi.fn().mockResolvedValue([]),
  onTaskUpdate: mockOnTaskUpdate.mockReturnValue(() => {}),
  onTaskUpdateBatch: mockOnTaskUpdateBatch.mockReturnValue(() => {}),
  onPermissionRequest: mockOnPermissionRequest.mockReturnValue(() => {}),
  onTaskStatusChange: mockOnTaskStatusChange.mockReturnValue(() => {}),
  onDebugLog: vi.fn().mockReturnValue(() => {}),
  onDebugModeChange: vi.fn().mockReturnValue(() => {}),
  getSelectedModel: vi.fn().mockResolvedValue({ provider: 'anthropic', id: 'claude-3-opus' }),
  getOllamaConfig: vi.fn().mockResolvedValue(null),
  getDebugMode: vi.fn().mockResolvedValue(false),
  openPath: vi.fn(async (path: string) => ({ ok: true, path })),
  respondToPermission: vi.fn(async () => {}),
});

// Mock the accomplish module
vi.mock('@/lib/accomplish', () => ({
  getAccomplish: () => mockAccomplish,
  isRunningInElectron: () => true,
}));

// Mock store state holder
let mockStoreState: {
  currentTask: Task | null;
  loadTaskById: typeof mockLoadTaskById;
  isLoading: boolean;
  error: string | null;
  addTaskUpdate: typeof mockAddTaskUpdate;
  addTaskUpdateBatch: typeof mockAddTaskUpdateBatch;
  updateTaskStatus: typeof mockUpdateTaskStatus;
  setPermissionRequest: typeof mockSetPermissionRequest;
  permissionRequest: PermissionRequest | null;
  respondToPermission: typeof mockRespondToPermission;
  sendFollowUp: typeof mockSendFollowUp;
  cancelTask: typeof mockCancelTask;
  interruptTask: typeof mockInterruptTask;
  setupProgress: string | null;
  setupProgressTaskId: string | null;
  setupDownloadStep: number;
} = {
  currentTask: null,
  loadTaskById: mockLoadTaskById,
  isLoading: false,
  error: null,
  addTaskUpdate: mockAddTaskUpdate,
  addTaskUpdateBatch: mockAddTaskUpdateBatch,
  updateTaskStatus: mockUpdateTaskStatus,
  setPermissionRequest: mockSetPermissionRequest,
  permissionRequest: null,
  respondToPermission: mockRespondToPermission,
  sendFollowUp: mockSendFollowUp,
  cancelTask: mockCancelTask,
  interruptTask: mockInterruptTask,
  setupProgress: null,
  setupProgressTaskId: null,
  setupDownloadStep: 1,
};

// Mock the task store
vi.mock('@/stores/taskStore', () => ({
  useTaskStore: () => mockStoreState,
}));

// Mock framer-motion for simpler testing
vi.mock('framer-motion', async (importOriginal) => ({
  ...await importOriginal<typeof import('framer-motion')>(),
  MotionConfig: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => (
      <div {...props}>{children}</div>
    ),
    button: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => (
      <button {...props}>{children}</button>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Mock StreamingText component
vi.mock('@/components/ui/streaming-text', () => ({
  StreamingText: ({ text, children }: { text: string; children: (text: string) => React.ReactNode }) => (
    <>{children(text)}</>
  ),
}));

// Mock openwork icon
vi.mock('/assets/openwork-icon.png', () => ({ default: 'openwork-icon.png' }));

// Import after mocks
import ExecutionPage from '@/pages/Execution';
vi.mock('@/components/layout/Sidebar', () => ({ default: () => null }));
vi.mock('@/components/TaskLauncher', () => ({ TaskLauncher: () => null }));
vi.mock('@/pages/Home', () => ({ default: () => null }));

import App from '@/App';
import { GlobalUsageBanner } from '@/components/usage/GlobalUsageBanner';
import { VirtuosoMockContext } from 'react-virtuoso';

// Wrapper component for routing tests
function renderWithRouter(taskId: string = 'task-123') {
  return render(
    <MemoryRouter initialEntries={[`/execution/${taskId}`]}>
      <GlobalUsageBanner />
      <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 40 }}>
      <Routes>
        <Route path="/execution/:id" element={<ExecutionPage />} />
        <Route path="/" element={<div>Home Page</div>} />
      </Routes>
      </VirtuosoMockContext.Provider>
    </MemoryRouter>
  );
}

async function renderAppWithPermission() {
  render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
  await screen.findByTestId('global-permission-modal');
}

describe('Execution Page Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset store state
    mockStoreState = {
      currentTask: null,
      loadTaskById: mockLoadTaskById,
      isLoading: false,
      error: null,
      addTaskUpdate: mockAddTaskUpdate,
      addTaskUpdateBatch: mockAddTaskUpdateBatch,
      updateTaskStatus: mockUpdateTaskStatus,
      setPermissionRequest: mockSetPermissionRequest,
      permissionRequest: null,
      respondToPermission: mockRespondToPermission,
      sendFollowUp: mockSendFollowUp,
      cancelTask: mockCancelTask,
      interruptTask: mockInterruptTask,
      setupProgress: null,
      setupProgressTaskId: null,
      setupDownloadStep: 1,
    };
  });

  describe('rendering with active task', () => {
    it('shows a scoped question in Chat with activity hidden and sends the selected answer to the waiting task', async () => {
      const task = createMockTask('task-123', 'Prepare a report', 'waiting_permission', [
        createMockMessage('prompt', 'user', 'Prepare a report'),
      ]);
      const agentId = 'choice-test-agent';
      setActivityBubbleVisibility('chat', agentId, 'never');
      mockStoreState.currentTask = { ...task, agentId };
      const request: PermissionRequest = { id: 'agent-question:chat-test', taskId: task.id, type: 'question',
        question: 'Choose a report format', options: [{ label: 'Summary' }, { label: 'Detailed' }], createdAt: new Date().toISOString() };
      useAgentQuestionStore.getState().show({ ...request, id: 'agent-question:other-test', taskId: 'other-chat', question: 'Unrelated question' });
      useAgentQuestionStore.getState().show(request);
      try {
        renderWithRouter();
        expect(screen.getByText('Waiting for your answer')).toBeVisible();
        expect(screen.queryByText('Unrelated question')).toBeNull();
        expect(screen.queryByTestId('global-permission-modal')).toBeNull();
        expect(screen.getByTestId('execution-follow-up-input')).toBeDisabled();
        fireEvent.click(screen.getByRole('radio', { name: 'Detailed' }));
        fireEvent.click(screen.getByRole('button', { name: 'Submit answer' }));
        await waitFor(() => expect(mockAccomplish.respondToPermission).toHaveBeenLastCalledWith({
          requestId: request.id, taskId: task.id, decision: 'allow', selectedOptions: ['Detailed'],
        }));
        await waitFor(() => expect(screen.queryByRole('region', { name: 'Agent question' })).toBeNull());
        expect(mockSendFollowUp).not.toHaveBeenCalled();
      } finally {
        useAgentQuestionStore.getState().close(request.id);
        useAgentQuestionStore.getState().close('agent-question:other-test');
      }
    });

    it('can collapse and reopen activity without hiding the prompt or answer', async () => {
      mockStoreState.currentTask = {
        ...createMockTask('task-123', 'Review the dashboard', 'completed', [
          createMockMessage('prompt', 'user', 'Review the dashboard'),
          createMockMessage('system', 'system', 'Preview started'),
          createMockMessage('reply', 'assistant', '<think>Checking the dashboard</think>Dashboard is ready.'),
        ]),
        agentId: 'activity-test-agent',
      };
      renderWithRouter();
      expect(await screen.findByText('Preview started')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: "Choose this agent's chat appearance" }));
      const setting = await screen.findByRole('combobox', { name: 'Activity bubbles' });
      fireEvent.change(setting, { target: { value: 'while-working' } });
      expect(screen.queryByText('Preview started')).toBeNull();
      expect(screen.queryByText('Checking the dashboard')).toBeNull();
      expect(screen.getByText('Review the dashboard', { selector: 'p' })).toBeInTheDocument();
      expect(screen.getByText('Dashboard is ready.')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Show activity (2)' }));
      expect(screen.getByText('Preview started')).toBeInTheDocument();
      expect(screen.getByText('Checking the dashboard')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Hide activity (2)' }));
      expect(screen.queryByText('Checking the dashboard')).toBeNull();

      const appearance = screen.getByRole('button', { name: "Choose this agent's chat appearance" });
      if (appearance.getAttribute('aria-expanded') === 'false') fireEvent.click(appearance);
      fireEvent.change(await screen.findByRole('combobox', { name: 'Activity bubbles' }), { target: { value: 'never' } });
      expect(screen.queryByRole('button', { name: 'Show activity (2)' })).toBeNull();
      expect(screen.queryByText('Preview started')).toBeNull();
      expect(screen.getByText('Review the dashboard', { selector: 'p' })).toBeInTheDocument();
      expect(screen.getByText('Dashboard is ready.')).toBeInTheDocument();
    });

    it('can hide the detailed thinking bubble while preserving compact live status and task steps', async () => {
      mockStoreState.currentTask = {
        ...createMockTask('task-123', 'Check the preview', 'running', [
          createMockMessage('prompt', 'user', 'Check the preview'),
          createMockMessage('system', 'system', 'Checking the runtime'),
          {
            ...createMockMessage('steps', 'tool'),
            toolName: 'todowrite', toolExecution: { status: 'completed' },
            toolInput: { todos: [{ content: 'Inspect the preview', status: 'in_progress' }] },
          },
        ]),
        agentId: 'live-activity-test-agent',
      };
      renderWithRouter();
      expect(await screen.findByTestId('execution-thinking-indicator')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: "Choose this agent's chat appearance" }));
      fireEvent.change(await screen.findByRole('combobox', { name: 'Activity bubbles' }), { target: { value: 'never' } });
      await waitFor(() => expect(screen.queryByTestId('execution-thinking-indicator')).toBeNull());
      expect(screen.queryByText('Checking the runtime')).toBeNull();
      expect(screen.getByText('Check the preview', { selector: 'p' })).toBeInTheDocument();
      const progress = within(screen.getByRole('group', { name: 'Chat progress' }));
      const update = mockOnTaskUpdate.mock.calls.at(-1)?.[0];
      act(() => update({ taskId: 'other-chat', type: 'message', message: { ...createMockMessage('other', 'tool'), toolName: 'Write' } }));
      expect(progress.getByRole('status')).toHaveTextContent('Thinking');
      act(() => update({ taskId: 'task-123', type: 'message', message: { ...createMockMessage('search', 'tool'), toolName: 'WebSearch' } }));
      expect(progress.getByRole('status')).toHaveTextContent('Searching web');
      const steps = progress.getByRole('button', { name: 'Task steps, 0 of 1 done · Inspect the preview' });
      fireEvent.click(steps);
      expect(within(screen.getByRole('dialog', { name: 'Task steps' })).getByText('Inspect the preview')).toBeVisible();
    });

    it('opens tool-only files and keeps the reason and retry action visible with activity hidden', async () => {
      const task = createMockTask('task-123', 'Write a report', 'interrupted', [
        createMockMessage('prompt', 'user', 'Write a report'),
        {
          ...createMockMessage('write', 'tool', 'File saved'),
          toolName: 'write', toolInput: { filePath: 'C:/chat-output/report.txt' }, toolExecution: { status: 'completed' },
        },
      ]);
      const agentId = 'outputs-test-agent';
      setActivityBubbleVisibility('chat', agentId, 'never');
      mockStoreState.currentTask = {
        ...task, agentId, sessionId: 'ses_output', chatDelivery: { id: 'output' },
        result: {
          status: 'interrupted', error: 'The required summary is missing.',
          buildDeliverableChecks: [{ path: 'report.txt', passed: false, detail: 'Expected one summary heading.' }],
        },
      };
      renderWithRouter();
      expect(screen.queryByText('File saved')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Chat outputs, 1' }));
      fireEvent.click(screen.getByRole('button', { name: 'Open report.txt' }));
      expect(mockAccomplish.openPath).toHaveBeenCalledWith('C:\\chat-output\\report.txt');
      expect(screen.getByRole('alert')).toHaveTextContent('The required summary is missing.');
      fireEvent.click(screen.getByRole('button', { name: 'Retry verified outputs' }));
      expect(mockSendFollowUp).toHaveBeenCalledWith('Continue with the verified outputs for this request.', undefined, undefined, { resumeChatDelivery: true });
    });

    it('should call loadTaskById on mount', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(mockLoadTaskById).toHaveBeenCalledWith('task-123');
    });

    it('should display loading spinner when no task loaded yet', () => {
      // Arrange - no current task

      // Act
      renderWithRouter('task-123');

      // Assert
      const dots = document.querySelector('.typing-dots');
      expect(dots).toBeInTheDocument();
    });

    it('should display task prompt in header', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Review my email inbox');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Review my email inbox')).toBeInTheDocument();
    });

    it('should display running status badge for running task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Running task', 'running');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Running')).toBeInTheDocument();
    });

    it('should display completed status badge for completed task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Done task', 'completed');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Completed')).toBeInTheDocument();
    });

    it('should display failed status badge for failed task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Failed task', 'failed');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Failed')).toBeInTheDocument();
    });

    it('should display cancelled status badge for cancelled task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Cancelled task', 'cancelled');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Cancelled')).toBeInTheDocument();
    });

    it('should display queued status badge for queued task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Queued task', 'queued');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByTestId('execution-status-badge')).toHaveTextContent('Queued');
    });

    it('should display stopped status badge for interrupted task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Stopped task', 'interrupted');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByTestId('execution-status-badge')).toHaveTextContent('Stopped');
    });

    it('should render back button', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123');

      // Act
      renderWithRouter('task-123');

      // Assert - Look for the back arrow button
      const buttons = screen.getAllByRole('button');
      const backButton = buttons.find(btn => btn.querySelector('svg'));
      expect(backButton).toBeInTheDocument();
    });

    it('should not render cancel button (removed from UI)', () => {
      // Arrange - Cancel button was removed, only Stop button remains
      mockStoreState.currentTask = createMockTask('task-123', 'Running', 'running');

      // Act
      renderWithRouter('task-123');

      // Assert - Cancel button should not exist
      expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument();
    });
  });

  describe('message display', () => {
    it('should display user messages', () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'user', 'Check my inbox'),
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Check my inbox')).toBeInTheDocument();
    });

    it('should display assistant messages', () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'assistant', 'I will check your inbox now.'),
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('I will check your inbox now.')).toBeInTheDocument();
    });

    it('should display tool messages with tool name', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Reading files',
          toolName: 'Read',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Reading files').length).toBeGreaterThan(0);
    });

    it('should display multiple messages in order', () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'user', 'First message'),
        createMockMessage('msg-2', 'assistant', 'Second message'),
        createMockMessage('msg-3', 'user', 'Third message'),
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('First message')).toBeInTheDocument();
      expect(screen.getByText('Second message')).toBeInTheDocument();
      expect(screen.getByText('Third message')).toBeInTheDocument();
    });

    it('should show "Thinking..." indicator when running without tool', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', []);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByTestId('execution-thinking-indicator')).toHaveTextContent('Thinking');
    });

    it('should display message timestamps', () => {
      // Arrange
      const timestamp = new Date().toISOString();
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'assistant',
          content: 'Test message',
          timestamp,
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'completed', messages);

      // Act
      renderWithRouter('task-123');

      // Assert - Check that a time is displayed
      const timeRegex = /\d{1,2}:\d{2}/;
      const timeElements = screen.getAllByText(timeRegex);
      expect(timeElements.length).toBeGreaterThan(0);
    });
  });

  describe('permission dialog', () => {
    it('should display permission dialog when permission request exists', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'tool',
        toolName: 'Bash',
        toolInput: { command: 'rm -rf /' },
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('Permission Required')).toBeInTheDocument();
    });

    it('should display tool name in permission dialog', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'tool',
        toolName: 'Bash',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText(/tool:\s*bash/i)).toBeInTheDocument();
    });

    it('should render Allow and Deny buttons in permission dialog', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'tool',
        toolName: 'Write',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByRole('button', { name: 'Allow', exact: true })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /deny/i })).toBeInTheDocument();
    });

    it('should call respondToPermission with allow when Allow is clicked', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'tool',
        toolName: 'Write',
        createdAt: new Date().toISOString(),
      };

      await renderAppWithPermission();

      // Act
      const allowButton = screen.getByRole('button', { name: 'Allow', exact: true });
      fireEvent.click(allowButton);

      // Assert
      await waitFor(() => {
        expect(mockRespondToPermission).toHaveBeenCalledWith({
          requestId: 'perm-1',
          taskId: 'task-123',
          decision: 'allow',
        });
      });
    });

    it('should call respondToPermission with deny when Deny is clicked', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'tool',
        toolName: 'Write',
        createdAt: new Date().toISOString(),
      };

      await renderAppWithPermission();

      // Act
      const denyButton = screen.getByRole('button', { name: /deny/i });
      fireEvent.click(denyButton);

      // Assert
      await waitFor(() => {
        expect(mockRespondToPermission).toHaveBeenCalledWith({
          requestId: 'perm-1',
          taskId: 'task-123',
          decision: 'deny',
        });
      });
    });

    it('should display file permission specific UI for file type', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'create',
        filePath: '/path/to/file.txt',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('File Permission Required')).toBeInTheDocument();
      expect(screen.getByText('CREATE')).toBeInTheDocument();
      expect(screen.getByText('/path/to/file.txt')).toBeInTheDocument();
    });
  });

  describe('error state', () => {
    it('offers the failed prompt for review without replacing an existing draft', () => {
      mockStoreState.currentTask = {
        ...createMockTask('task-123', 'Prepare a report', 'failed'),
        result: { status: 'error', error: 'The provider could not start the request.' },
      };
      renderWithRouter();
      const input = screen.getByRole('textbox');
      const review = screen.getByRole('button', { name: 'Review prompt' });
      fireEvent.click(review);
      expect(input).toHaveValue('Prepare a report');
      expect(input).toHaveFocus();
      fireEvent.change(input, { target: { value: 'A new draft' } });
      fireEvent.click(review);
      expect(input).toHaveValue('A new draft');
    });

    it('should display error message when error exists', () => {
      // Arrange
      mockStoreState.error = 'Task not found';

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Task not found')).toBeInTheDocument();
    });

    it('should display Go Home button on error', () => {
      // Arrange
      mockStoreState.error = 'Something went wrong';

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByRole('button', { name: /go home/i })).toBeInTheDocument();
    });
  });

  describe('task controls', () => {
    it('should call interruptTask when Stop button is clicked', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Running', 'running');

      renderWithRouter('task-123');

      // Act - Find the stop button (square icon)
      const stopButton = screen.getByTitle(/stop agent/i);
      fireEvent.click(stopButton);

      // Assert
      await waitFor(() => {
        expect(mockInterruptTask).toHaveBeenCalled();
      });
    });
  });

  describe('follow-up input', () => {
    it('should show follow-up input for completed task with session', () => {
      // Arrange
      const task = createMockTask('task-123', 'Done', 'completed');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByPlaceholderText(/give new instructions/i)).toBeInTheDocument();
    });

    it('should show follow-up input for interrupted task with session', () => {
      // Arrange
      const task = createMockTask('task-123', 'Stopped', 'interrupted');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByPlaceholderText(/give new instructions/i)).toBeInTheDocument();
    });

    it('should show "Start New Task" button for completed task without session', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Done', 'completed');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByPlaceholderText(/start a new task/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument();
    });

    it('should call sendFollowUp when follow-up is submitted', async () => {
      // Arrange
      const task = createMockTask('task-123', 'Done', 'completed');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      renderWithRouter('task-123');

      // Act
      const input = screen.getByPlaceholderText(/give new instructions/i);
      fireEvent.change(input, { target: { value: 'Continue with the next step' } });

      const sendButton = screen.getByRole('button', { name: /send/i });
      fireEvent.click(sendButton);

      // Assert
      await waitFor(() => {
        expect(mockSendFollowUp).toHaveBeenCalledWith('Continue with the next step', undefined, null);
      });
    });

    it('should call sendFollowUp when Enter is pressed', async () => {
      // Arrange
      const task = createMockTask('task-123', 'Done', 'completed');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      renderWithRouter('task-123');

      // Act
      const input = screen.getByPlaceholderText(/give new instructions/i);
      fireEvent.change(input, { target: { value: 'Do more work' } });
      fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });

      // Assert
      await waitFor(() => {
        expect(mockSendFollowUp).toHaveBeenCalledWith('Do more work', undefined, null);
      });
    });

    it('should disable follow-up input when loading', () => {
      // Arrange
      const task = createMockTask('task-123', 'Done', 'completed');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;
      mockStoreState.isLoading = true;

      // Act
      renderWithRouter('task-123');

      // Assert
      const input = screen.getByPlaceholderText(/give new instructions/i);
      expect(input).toBeDisabled();
    });

    it('should disable send button when follow-up is empty', () => {
      // Arrange
      const task = createMockTask('task-123', 'Done', 'completed');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert
      const sendButton = screen.getByRole('button', { name: /send/i });
      expect(sendButton).toBeDisabled();
    });
  });

  describe('queued state', () => {
    it('should show waiting message for queued task without messages', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Queued task', 'queued');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText(/waiting for another task/i)).toBeInTheDocument();
    });

    it('should show inline waiting indicator for queued task with messages', () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'user', 'Previous message'),
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Queued', 'queued', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Previous message')).toBeInTheDocument();
      expect(screen.getByText(/waiting for another task/i)).toBeInTheDocument();
    });
  });

  describe('event subscriptions', () => {
    it('should subscribe to task updates on mount', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(mockOnTaskUpdate).toHaveBeenCalled();
    });

    it('should subscribe to task update batches on mount', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(mockOnTaskUpdateBatch).toHaveBeenCalled();
    });

    it('should subscribe to permission requests in the application shell', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123');

      // Act
      render(<MemoryRouter><App /></MemoryRouter>);
      await waitFor(() => expect(mockOnPermissionRequest).toHaveBeenCalled());

      // Assert
      expect(mockOnPermissionRequest).toHaveBeenCalled();
    });

    it('should subscribe to task status changes on mount', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(mockOnTaskStatusChange).toHaveBeenCalled();
    });
  });

  describe('browser installation modal', () => {
    it('should show download modal when setupProgress contains "download"', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = 'Downloading Chromium 50%';
      mockStoreState.setupProgressTaskId = 'task-123';
      mockStoreState.setupDownloadStep = 1;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Chrome not installed')).toBeInTheDocument();
      expect(screen.getByText('Installing browser for automation...')).toBeInTheDocument();
      expect(screen.getByText('Downloading...')).toBeInTheDocument();
    });

    it('should show download modal when setupProgress contains "% of"', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = '50% of 160 MB';
      mockStoreState.setupProgressTaskId = 'task-123';
      mockStoreState.setupDownloadStep = 1;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Chrome not installed')).toBeInTheDocument();
    });

    it('should calculate overall progress for step 1 (Chromium)', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = 'Downloading 50%';
      mockStoreState.setupProgressTaskId = 'task-123';
      mockStoreState.setupDownloadStep = 1;

      // Act
      renderWithRouter('task-123');

      // Assert - 50% * 0.64 = 32%
      expect(screen.getByText('32%')).toBeInTheDocument();
    });

    it('should calculate overall progress for step 2 (FFMPEG)', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = 'Downloading 50%';
      mockStoreState.setupProgressTaskId = 'task-123';
      mockStoreState.setupDownloadStep = 2;

      // Act
      renderWithRouter('task-123');

      // Assert - 64 + Math.round(50 * 0.01) = 64 + 1 = 65%
      expect(screen.getByText('65%')).toBeInTheDocument();
    });

    it('should calculate overall progress for step 3 (Headless)', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = 'Downloading 50%';
      mockStoreState.setupProgressTaskId = 'task-123';
      mockStoreState.setupDownloadStep = 3;

      // Act
      renderWithRouter('task-123');

      // Assert - 65 + Math.round(50 * 0.35) = 65 + 18 = 83%
      expect(screen.getByText('83%')).toBeInTheDocument();
    });

    it('should not show download modal for different task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = 'Downloading 50%';
      mockStoreState.setupProgressTaskId = 'different-task';
      mockStoreState.setupDownloadStep = 1;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.queryByText('Chrome not installed')).not.toBeInTheDocument();
    });

    it('should not show download modal when setupProgress is null', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = null;
      mockStoreState.setupProgressTaskId = 'task-123';

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.queryByText('Chrome not installed')).not.toBeInTheDocument();
    });

    it('should show one-time setup message', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.setupProgress = 'Downloading 50%';
      mockStoreState.setupProgressTaskId = 'task-123';
      mockStoreState.setupDownloadStep = 1;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText(/one-time setup/i)).toBeInTheDocument();
      expect(screen.getByText(/~250 MB total/i)).toBeInTheDocument();
    });
  });

  describe('file permission dialog details', () => {
    it('should show target path for rename/move operations', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'rename',
        filePath: '/path/to/old.txt',
        targetPath: '/path/to/new.txt',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('/path/to/old.txt')).toBeInTheDocument();
      expect(screen.getByText(/new\.txt/)).toBeInTheDocument();
    });

    it('should show content preview for file operations', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'create',
        filePath: '/path/to/file.txt',
        contentPreview: 'This is the file content preview...',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('Preview content')).toBeInTheDocument();
    });

    it('should show delete operation badge', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'delete',
        filePath: '/path/to/file.txt',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('DELETE')).toBeInTheDocument();
    });

    it('should show overwrite operation badge', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'overwrite',
        filePath: '/path/to/file.txt',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('OVERWRITE')).toBeInTheDocument();
    });

    it('should show modify operation badge', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'modify',
        filePath: '/path/to/file.txt',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('MODIFY')).toBeInTheDocument();
    });

    it('should show move operation badge', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'file',
        fileOperation: 'move',
        filePath: '/path/to/file.txt',
        targetPath: '/new/path/file.txt',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('MOVE')).toBeInTheDocument();
    });

    it('should show question in tool permission dialog when provided', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running');
      mockStoreState.permissionRequest = {
        id: 'perm-1',
        taskId: 'task-123',
        type: 'tool',
        toolName: 'Bash',
        question: 'Allow execution of rm command?',
        createdAt: new Date().toISOString(),
      };

      // Act
      await renderAppWithPermission();

      // Assert
      expect(screen.getByText('Allow execution of rm command?')).toBeInTheDocument();
    });
  });

  describe('task complete states', () => {
    it('should show Start controls for failed task without session', async () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'Failed', 'failed');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByPlaceholderText(/start a new task/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument();
    });

    it('should show follow-up input for interrupted task', () => {
      // Arrange - interrupted task without session still shows follow-up
      mockStoreState.currentTask = createMockTask('task-123', 'Stopped', 'interrupted');

      // Act
      renderWithRouter('task-123');

      // Assert - canFollowUp is true for interrupted status
      // Without a session id, we can only start a new task.
      expect(screen.getByPlaceholderText(/start a new task/i)).toBeInTheDocument();
    });

    it('should show task cancelled message for cancelled task', () => {
      // Arrange
      mockStoreState.currentTask = createMockTask('task-123', 'My task', 'cancelled');

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('Cancelled')).toBeInTheDocument();
    });

    it('should show Continue button for interrupted task with session and messages', () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'assistant', 'I was working on something'),
      ];
      const task = createMockTask('task-123', 'Stopped', 'interrupted', messages);
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByRole('button', { name: /continue/i })).toBeInTheDocument();
    });

    it('should show Done Continue button for completed task with session when waiting for user', () => {
      // Arrange - message must contain a "waiting for user" pattern to show Done, Continue button
      const messages = [
        createMockMessage('msg-1', 'assistant', 'Please log in to your account. Let me know when you are done.'),
      ];
      const task = createMockTask('task-123', 'Done', 'completed', messages);
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert - button shows because isWaitingForUser() returns true for this message
      expect(screen.getByRole('button', { name: /done, continue/i })).toBeInTheDocument();
    });

    it('should call sendFollowUp with continue when Continue button is clicked', async () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'assistant', 'I was working on something'),
      ];
      const task = createMockTask('task-123', 'Stopped', 'interrupted', messages);
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      renderWithRouter('task-123');

      // Act
      const continueButton = screen.getByRole('button', { name: /continue/i });
      fireEvent.click(continueButton);

      // Assert
      await waitFor(() => {
        expect(mockSendFollowUp).toHaveBeenCalledWith('continue');
      });
    });
  });

  describe('system messages', () => {
    it('should display system messages with System label', () => {
      // Arrange
      const messages = [
        createMockMessage('msg-1', 'system', 'System initialization complete'),
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('System')).toBeInTheDocument();
      expect(screen.getByText('System initialization complete')).toBeInTheDocument();
    });
  });

  describe('default status badge', () => {
    it('should display raw status for unknown status', () => {
      // Arrange
      const task = createMockTask('task-123', 'Task', 'unknown' as TaskStatus);
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('unknown')).toBeInTheDocument();
    });
  });

  describe('tool message icons', () => {
    it('should display Glob tool with search icon label', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Finding files',
          toolName: 'Glob',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Finding files').length).toBeGreaterThan(0);
    });

    it('should display Grep tool with search label', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Searching code',
          toolName: 'Grep',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Searching code').length).toBeGreaterThan(0);
    });

    it('should display Write tool', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Writing file',
          toolName: 'Write',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Writing file').length).toBeGreaterThan(0);
    });

    it('should display Edit tool', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Editing file',
          toolName: 'Edit',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Editing file').length).toBeGreaterThan(0);
    });

    it('should display Task agent tool', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Running agent',
          toolName: 'Task',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Running agent').length).toBeGreaterThan(0);
    });

    it('should display dev_browser_execute tool', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Executing browser action',
          toolName: 'dev_browser_execute',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getAllByText('Executing browser action').length).toBeGreaterThan(0);
    });

    it('should display unknown tool with fallback icon', () => {
      // Arrange
      const messages: TaskMessage[] = [
        {
          id: 'msg-1',
          type: 'tool',
          content: 'Unknown operation',
          toolName: 'CustomTool',
          timestamp: new Date().toISOString(),
        },
      ];
      mockStoreState.currentTask = createMockTask('task-123', 'Task', 'running', messages);

      // Act
      renderWithRouter('task-123');

      // Assert
      expect(screen.getByText('CustomTool')).toBeInTheDocument();
    });
  });


  describe('follow-up placeholder text variations', () => {
    it('should show follow-up input for interrupted task even without session', () => {
      // Arrange
      const task = createMockTask('task-123', 'Stopped', 'interrupted');
      // No sessionId - but canFollowUp is true for interrupted status
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert - for interrupted, follow-up input is shown even without session.
      // Without a session id, we can only start a new task.
      const input = screen.getByPlaceholderText(/start a new task/i);
      expect(input).toBeInTheDocument();
    });

    it('should show retry placeholder for interrupted task with session', () => {
      // Arrange
      const task = createMockTask('task-123', 'Stopped', 'interrupted');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      // Act
      renderWithRouter('task-123');

      // Assert
      const input = screen.getByPlaceholderText(/give new instructions/i);
      expect(input).toBeInTheDocument();
    });
  });

  describe('error navigation', () => {
    it('should navigate home when Go Home button is clicked', async () => {
      // Arrange
      mockStoreState.error = 'Task not found';

      // Act
      renderWithRouter('task-123');

      const goHomeButton = screen.getByRole('button', { name: /go home/i });
      fireEvent.click(goHomeButton);

      // Assert
      await waitFor(() => {
        expect(screen.getByText('Home Page')).toBeInTheDocument();
      });
    });
  });

  describe('follow-up input empty check', () => {
    it('should not call sendFollowUp when follow-up is only whitespace', async () => {
      // Arrange
      const task = createMockTask('task-123', 'Done', 'completed');
      task.sessionId = 'session-abc';
      mockStoreState.currentTask = task;

      renderWithRouter('task-123');

      // Act
      const input = screen.getByPlaceholderText(/give new instructions/i);
      fireEvent.change(input, { target: { value: '   ' } });
      fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });

      // Assert
      await waitFor(() => {
        expect(mockSendFollowUp).not.toHaveBeenCalled();
      });
    });
  });
});
