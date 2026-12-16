import { lstat, open, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { StoredTask } from '../store/taskHistory';

const formats = /\.(png|jpe?g|gif|webp|bmp|avif|pdf|docx|xlsx|pptx|zip|txt|md|csv|tsv|json|mp3|wav|ogg|m4a|mp4|webm|html?|svg)$/i;

function localPath(value: unknown, directory?: string): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || !formats.test(value)) return;
  if (!path.isAbsolute(value) && (!directory || !path.isAbsolute(directory))) return;
  if (value.split(/[\\/]/).includes('..')) return;
  const full = path.resolve(directory || '.', value);
  if (process.platform === 'win32') {
    if (!/^[a-z]:\\/i.test(full) || full.slice(3).split('\\').some(part =>
      /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) return;
  }
  return full;
}

// A link in generated text, an attempted call, and arbitrary shell output are
// never proof that the file belongs to this task.
function grant(task: StoredTask, wanted: string): { file: string; hash?: string } | undefined {
  const match = (candidate: unknown) => {
    const file = localPath(candidate, task.workingDirectory);
    return file && path.relative(file, wanted) === '' ? file : undefined;
  };
  for (const attachment of task.attachedFiles ?? []) {
    const file = match(attachment);
    if (file) return { file };
  }
  for (const check of task.result?.buildDeliverableChecks ?? []) {
    if (!check.passed) continue;
    const file = match(check.observedPath ?? check.path);
    if (file) return { file, hash: check.sha256 };
    for (const quality of check.qualityChecks ?? []) {
      const screenshot = match(quality.artifactPath);
      if (screenshot && quality.artifactSha256) return { file: screenshot, hash: quality.artifactSha256 };
    }
  }
  const writes = new Map<string, unknown>();
  for (const message of task.messages) {
    const execution = message.toolExecution;
    const name = message.toolName?.toLowerCase();
    if (!execution || (name !== 'write' && name !== 'tool_result')) continue;
    const input = message.toolInput as { filePath?: unknown } | undefined;
    if (name === 'write' && execution.callId) writes.set(execution.callId, input?.filePath);
    if (execution.status !== 'completed' || execution.failure || execution.exitCode) continue;
    const file = match(name === 'write' ? input?.filePath : execution.callId && writes.get(execution.callId));
    if (file) return { file };
  }
}

export async function readAnswerPreview(task: StoredTask | undefined, requested: string): Promise<Uint8Array> {
  const wanted = task && localPath(requested, task.workingDirectory);
  const approved = task && wanted && grant(task, wanted);
  if (!approved) throw new Error('Choose a file attached to or produced by this task.');
  const { file, hash } = approved;
  const original = await lstat(file, { bigint: true });
  if (!original.isFile() || original.nlink !== 1n || path.relative(file, await realpath(file)) !== '') {
    throw new Error('Choose a regular file, without links.');
  }
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat({ bigint: true });
    if (stat.ino !== original.ino || stat.dev !== original.dev || !stat.isFile() || stat.nlink !== 1n ||
        stat.size <= 0n || stat.size > 24n * 1024n * 1024n) throw new Error('Preview requires a file up to 24 MB.');
    const bytes = new Uint8Array(Number(stat.size));
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) throw new Error('The preview file changed.');
      offset += result.bytesRead;
    }
    if (hash && createHash('sha256').update(bytes).digest('hex') !== hash) {
      throw new Error('The file has changed since verification.');
    }
    return bytes;
  } finally { await handle.close(); }
}
