import type { TaskMessage, TaskResult } from '@accomplish/shared';

// The edit counter needs paths and outcomes, never the command, form data,
// provider options, file contents or full patch sent to a tool.
export function messageView(message: TaskMessage, lowData: boolean): TaskMessage {
  const { id, type, content, timestamp, toolName, toolExecution, attachments } = message;
  const input = message.toolInput as Record<string, unknown> | undefined;
  let toolInput: { path?: string; patchText?: string } | undefined;
  if (
    type === 'tool' &&
    input &&
    /^(write|edit|multiedit|apply_patch|write_file|edit_file)$/i.test(toolName || '')
  ) {
    const file = input.filePath ?? input.path ?? input.file_path;
    if (typeof file === 'string') toolInput = { path: file };
    else if (typeof input.patchText === 'string') {
      const paths = input.patchText.match(/^\*\*\* (?:Update|Add|Delete) File: .+$/gm);
      if (paths) toolInput = { patchText: paths.join('\n') };
    }
  }
  return {
    id,
    type,
    content,
    timestamp,
    toolName,
    toolExecution,
    toolInput,
    attachments: lowData ? attachments?.map(({ type, label }) => ({ type, label, data: '' })) : attachments,
  };
}

export function resultView(result?: TaskResult) {
  if (!result) return;
  const { status, error, buildDeliverableChecks, buildReview, buildPreviewWarning, answerSchemaCheck } = result;
  return {
    status,
    error,
    buildDeliverableChecks,
    buildPreviewWarning,
    answerSchemaCheck,
    buildReview: buildReview && {
      id: buildReview.id,
      status: buildReview.status,
      criterion: buildReview.criterion,
    },
  };
}
