/**
 * Task-related types for execution management
 */

export type TaskStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'waiting_permission'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface TaskConfig {
  /** The task prompt/description */
  prompt: string;
  /** Optional task ID to correlate events */
  taskId?: string;
  /** Optional agent identifier */
  agentId?: string;
  /** Working directory for Claude Code operations */
  workingDirectory?: string;
  /** List of allowed tools */
  allowedTools?: string[];
  /** System prompt to append */
  systemPromptAppend?: string;
  /** Main-process instructions when OpenCode already has the conversation in --session. */
  resumeSystemPromptAppend?: string;
  /** Internal runtime override for formal toolsets, used by helper/subagent dispatch. */
  toolsetOverrideIds?: import('./toolsets').ToolsetId[];
  /** Internal runtime override for deferred tool discovery, used by helper/subagent dispatch. */
  deferredToolDiscoveryOverride?: boolean;
  /** JSON schema for structured output */
  outputSchema?: object;
  chatDelivery?: import('./chat-delivery').ChatDelivery;
  /** Main-process confirmation that this turn resumes an existing Chat output request. */
  resumeChatDelivery?: boolean;
  /** Session ID for resuming */
  sessionId?: string;
  /** Previous native session for the same Build task when main must replace the runner. */
  buildRecoveryFromSessionId?: string;
  /** Follow-ups share chat history and allowance, with recovery records for their own request. */
  buildRequestId?: string;
  /** Main-process recovery checkpoint for a damaged saved runner session. */
  recoveryHold?: NonNullable<TaskResult['recoveryHold']>;
  /** File paths attached by the user (text files are inlined, binary files referenced by path) */
  attachedFiles?: string[];
  /** Hint: task likely needs browser automation tooling */
  requiresBrowser?: boolean;
  /** Internal hint: this task is running from Build mode and may use Build runtime tools. */
  buildMode?: boolean;
  /** Build mode workspace path relative to the agent workspace root. */
  buildWorkspaceRelativePath?: string;
  /** Shared allowance of the Build history session, including delegated tasks. */
  buildBudgetScopeId?: string;
  /** Durable file checkpoint recording writes by this Build run. */
  buildBaselineId?: string;
  /** Deliverables for this request, not for the entire conversation. */
  buildDeliverables?: import('./build-deliverables').BuildDeliverable[];
  /** Runtime speed preference for OpenCode model routing */
  speedMode?: 'fast' | 'balanced' | 'deep';
  /** Per-session/task privacy mode */
  privacyMode?: 'normal' | 'incognito';
  /** Optional manual usage project for per-project cost/token tracking. */
  usageProjectId?: string | null;
  /** Internal helper tasks such as subagents should not appear in normal task history. */
  hiddenFromHistory?: boolean;
  /** Internal desktop dispatch flag for questions answered in the active task pane. */
  allowUserQuestions?: boolean;
  /** Parent task id when this task is a spawned helper/subagent. */
  parentTaskId?: string;
}

export interface Task {
  buildRequestId?: string;
  chatDelivery?: import('./chat-delivery').ChatDelivery;
  id: string;
  prompt: string;
  /** Agent identifier for this task */
  agentId?: string;
  /** AI-generated short summary of the task (displayed in history) */
  summary?: string;
  status: TaskStatus;
  sessionId?: string;
  messages: TaskMessage[];
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  result?: TaskResult;
  /** Optional folder ID for organizing tasks */
  folderId?: string;
  /** Working directory used for the task run */
  workingDirectory?: string;
  /** File paths attached by the user or inherited into the task */
  attachedFiles?: string[];
  /** Per-session/task privacy mode */
  privacyMode?: 'normal' | 'incognito';
  /** Optional manual usage project for per-project cost/token tracking. */
  usageProjectId?: string | null;
  /** Internal helper tasks such as subagents should not appear in normal task history. */
  hiddenFromHistory?: boolean;
  /** Parent task id when this task is a spawned helper/subagent. */
  parentTaskId?: string;
  /** Internal MiniMax image-history reset boundary; not shown to users. */
  miniMaxHistoricalImageSessionResetAt?: string;
  /** Runtime activity timeline for visibility into model/tool/permission progress. */
  activity?: TaskActivityEvent[];
  /** Internal hint: this task was started from Build mode and may use Build runtime tools. */
  buildMode?: boolean;
  /** Build mode workspace path relative to the agent workspace root. */
  buildWorkspaceRelativePath?: string;
  buildBudgetScopeId?: string;
  buildBaselineId?: string;
  buildDeliverables?: import('./build-deliverables').BuildDeliverable[];
}

export type TaskActivityKind =
  | 'task_started'
  | 'assistant_message'
  | 'tool_started'
  | 'tool_finished'
  | 'permission_requested'
  | 'permission_resolved'
  | 'model_result'
  | 'stall_detected'
  | 'recovery_started'
  | 'subagent_progress'
  | 'subagent_stale'
  | 'subagent_stuck'
  | 'subagent_recovery_started'
  | 'subagent_recovery_finished'
  | 'subagent_recovered'
  | 'subagent_replaced'
  | 'subagent_closed'
  | 'subagent_partial_used'
  | 'subagent_completed'
  | 'subagent_failed'
  | 'subagent_shared_context_updated'
  | 'memory_updated'
  | 'skill_created'
  | 'skill_updated'
  | 'skill_curated'
  | 'task_finished';

export type TaskActivityStatus = 'pending' | 'running' | 'success' | 'warning' | 'error' | 'info';

export interface TaskActivityEvent {
  id: string;
  taskId: string;
  agentId?: string;
  kind: TaskActivityKind;
  title: string;
  detail?: string;
  timestamp: string;
  status?: TaskActivityStatus;
  toolName?: string;
  messageId?: string;
  recoverable?: boolean;
  subagentRunId?: string;
  subagentTaskId?: string;
  parentTaskId?: string;
  recoveryId?: string;
  metadata?: Record<string, unknown>;
}

export interface TaskAttachment {
  type: 'screenshot' | 'image' | 'json';
  data: string; // base64 for images, JSON string for data
  label?: string; // e.g., "Screenshot after clicking Submit"
}

export interface TaskMessage {
  id: string;
  type: 'assistant' | 'user' | 'tool' | 'system';
  content: string;
  toolName?: string;
  toolInput?: unknown;
  /** Tool outcome observed in a CLI event, used as evidence in child assignments. */
  toolExecution?: { callId?: string; status: 'started' | 'completed' | 'error'; exitCode?: number; failure?: 'tool-error' | 'exit-code' | 'result-error' };
  timestamp: string;
  /** Attachments like screenshots captured during browser automation */
  attachments?: TaskAttachment[];
}

export interface TaskResult {
  /** Content-free compatibility receipt for a verified ordinary task reply. */
  replyReceipt?: { source: 'stream' | 'session-database' | 'session-export'; cliVersion?: string };
  recoveryHold?: { sessionId: string; lastMessageId: string; action: string; outcome: string; cause: string };
  /** Binds a workspace owner's recovery decision to the exact outstanding command receipts. */
  buildRecoveryReview?: { id: string; kind: 'action-effects' | 'failed-check' };
  /** The model ended its turn with a verified, recoverable Build check still outstanding. */
  buildCheckRepair?: true;
  /** A finished reply can still have unverified exploratory preview steps. */
  buildPreviewWarning?: string;
  /** Runner-only fingerprint of outstanding work for automatic recovery. */
  buildRepairKey?: string;
  /** Check identifiers carried in memory between automatic turns of one Build request. */
  buildPendingChecks?: string[];
  /** A free-form acceptance criterion must be decided by the workspace user. */
  buildReview?: {
    id: string;
    checkpoint: string;
    criterion: string;
    status: 'pending' | 'accepted' | 'changes_requested';
    answerDigest?: string;
    scopeChangeFingerprint?: string;
    feedback?: string;
    decidedAt?: string;
  };
  status: 'success' | 'error' | 'interrupted';
  buildDeliverableChecks?: import('./build-deliverables').BuildDeliverableCheck[];
  answerSchemaCheck?: { passed: boolean; detail: string };
  /** Exact approved inputs that must be restored before this checkpoint can resume. */
  buildMissingInputs?: string[];
  /** The Build guard confirmed that this turn sent no provider requests. */
  buildNoRequestsDispatched?: true;
  sessionId?: string;
  durationMs?: number;
  error?: string;
}

export interface TaskProgress {
  taskId: string;
  stage: 'init' | 'thinking' | 'tool-use' | 'waiting' | 'complete';
  toolName?: string;
  toolInput?: unknown;
  percentage?: number;
  message?: string;
}

export interface TaskUpdateEvent {
  taskId: string;
  type: 'message' | 'progress' | 'complete' | 'error' | 'activity';
  message?: TaskMessage;
  activity?: TaskActivityEvent;
  progress?: TaskProgress;
  result?: TaskResult;
  error?: string;
}
