import { expect, it } from 'vitest';
import type { TaskMessage } from '@accomplish/shared';
import { getChatBlocker, getChatOutputArtifacts } from '@/lib/chat-task-results';

function message(id: string, fields: Partial<TaskMessage> = {}): TaskMessage {
  return { id, type: 'tool', content: '', timestamp: '2026-12-08T12:00:00Z', ...fields };
}

it('keeps requested screenshots from earlier turns, and ignores routine captures and non-image data', () => {
  const png = 'data:image/png;base64,ABCD';
  const webp = 'data:image/webp;base64,EFGH';
  const messages = [
    message('ask', { type: 'user', content: 'Take a screenshot of the site' }),
    message('capture', { attachments: [
      { type: 'screenshot', data: png },
      { type: 'screenshot', data: 'data:image/svg+xml;base64,ABCD' },
    ] }),
    message('follow-up', { type: 'user', content: 'Summarize its contents' }),
    message('routine', { attachments: [{ type: 'screenshot', data: webp }] }),
    message('camera', { toolName: 'node-tools_nodes_camera_snapshot', content: 'Snapshot captured from node Windows and shown on the canvas. Saved to: C:/temp/camera.png' }),
  ];
  expect(getChatOutputArtifacts(messages, '')).toEqual([
    { kind: 'file', path: 'C:\\temp\\camera.png', label: 'camera.png' },
    { kind: 'screenshot', data: png, label: 'Screenshot' },
  ]);
});

it('uses successful file receipts, resolves only current relative paths, and deduplicates verified files', () => {
  const write = (id: string, filePath: string, timestamp?: string) => message(id, {
    toolName: 'write', toolInput: { filePath }, toolExecution: { status: 'completed' }, ...(timestamp && { timestamp }),
  });
  const recent = '2026-12-08T12:01:00Z';
  const messages = [
    write('old-relative', 'old.txt'),
    message('next', { type: 'user', timestamp: recent }),
    write('file', 'report.txt', recent),
    write('traversal', '../secret.txt', recent),
    write('launchable', 'C:/chat-output/capture.png.lnk', recent),
    write('remote', '//server/share/report.pdf', recent),
    message('generated-document', {
      timestamp: recent, toolName: 'bash', toolInput: { workdir: 'C:/chat-output' },
      content: 'Done\nOutput file: "export.docx"', toolExecution: { status: 'completed', exitCode: 0 },
    }),
    message('unconfirmed-export', {
      timestamp: recent, toolName: 'bash', content: 'Saved to: not-verified.docx', toolExecution: { status: 'completed' },
    }),
    { ...write('failed', 'bad.txt', recent), toolExecution: { status: 'error' as const } },
  ];
  expect(getChatOutputArtifacts(messages, '', 'C:/chat-output', [{ path: 'report.txt', detail: 'Verified', passed: true }]))
    .toEqual([
      { kind: 'file', path: 'C:\\chat-output\\report.txt', label: 'report.txt' },
      { kind: 'file', path: 'C:\\chat-output\\export.docx', label: 'export.docx' },
    ]);
});

it('shows terminal blockers with the appropriate action and suppresses recovered errors', () => {
  expect(getChatBlocker({ status: 'completed', result: { status: 'success' } }, true)).toBeNull();
  expect(getChatBlocker({ status: 'failed', result: { status: 'error', error: 'Service unavailable' } }, false))
    .toEqual({ reason: 'Service unavailable', action: 'review' });
  expect(getChatBlocker({ status: 'interrupted', result: {
    status: 'interrupted', error: 'Input missing', buildMissingInputs: ['source.txt'],
  } }, true)).toEqual({ reason: 'Input missing', action: 'files', missingFiles: ['source.txt'] });
});
