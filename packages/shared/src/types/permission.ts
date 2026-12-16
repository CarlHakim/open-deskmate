/**
 * Permission and interactive prompt types
 */

/** File operation types for RequestFilePermission tool */
export type FileOperation = 'create' | 'delete' | 'rename' | 'move' | 'modify' | 'overwrite';

export const AGENT_QUESTION_REQUEST_PREFIX = 'agent-question:';

export interface PermissionRequest {
  id: string;
  taskId: string;
  type: 'tool' | 'question' | 'file';
  /** Tool name if type is 'tool' */
  toolName?: string;
  /** Tool input if type is 'tool' */
  toolInput?: unknown;
  /** Question text if type is 'question', or description for 'file' */
  question?: string;
  /** Available options for selection */
  options?: PermissionOption[];
  /** Allow multiple selections */
  multiSelect?: boolean;
  /** File operation type if type is 'file' */
  fileOperation?: FileOperation;
  /** File path being operated on if type is 'file' */
  filePath?: string;
  /** Target path for rename/move operations */
  targetPath?: string;
  /** Preview of content (truncated) for create/modify/overwrite */
  contentPreview?: string;
  /** Timeout in milliseconds */
  timeoutMs?: number;
  createdAt: string;
}

export interface PermissionOption {
  label: string;
  description?: string;
}

export interface PermissionResponse {
  requestId: string;
  /** Task ID to route response to the correct task */
  taskId: string;
  /**
   * - allow: approve this single request
   * - allow_all: approve this request and auto-approve future file operations for this task (scoped by app rules)
   * - deny: deny this request
   */
  decision: 'allow' | 'allow_all' | 'deny';
  /** User message/reason */
  message?: string;
  /** Selected options for questions */
  selectedOptions?: string[];
}
