// Copied as a standalone plugin into the bundled OpenCode runtime.
import { inspectEditBoundary, type Snapshot } from './edit-boundary';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

type ToolArgs = { filePath?: string; content?: string; oldString?: string; newString?: string; replaceAll?: boolean; patchText?: string };
type WritePlan = { file: string; before: string | null; expected?: string | null };
const maxBytes = 512 * 1024;

function readText(file: string): string | null | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) return;
    const bytes = fs.readFileSync(file);
    const text = bytes.toString('utf8');
    return !bytes.includes(0) && Buffer.from(text).equals(bytes) ? text : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
  }
}

function singleReplacement(source: string, before: string, after: string, all = false): string | undefined {
  const first = source.indexOf(before);
  if (!before || first < 0 || (!all && source.indexOf(before, first + before.length) !== -1)) return;
  return all ? source.split(before).join(after) : source.slice(0, first) + after + source.slice(first + before.length);
}

function patchResult(source: string, lines: string[]): string | undefined {
  const ending = source.includes('\r\n') ? '\r\n' : '\n';
  const original = source.replaceAll('\r\n', '\n');
  const content = original.split('\n');
  if (content.at(-1) === '') content.pop();
  let minimum = 0;
  const chunks: string[][] = [[]];
  for (const line of lines) {
    if (line.startsWith('@@')) chunks.push([]);
    else if (line !== '*** End of File') chunks[chunks.length - 1].push(line);
  }
  for (const chunk of chunks.filter(part => part.length)) {
    if (chunk.some(line => ![' ', '+', '-'].includes(line[0]))) return;
    const before = chunk.filter(line => line[0] !== '+').map(line => line.slice(1));
    const after = chunk.filter(line => line[0] !== '-').map(line => line.slice(1));
    if (!before.length) return;
    let start = -1;
    for (let i = minimum; i + before.length <= content.length; i++) {
      if (!before.every((line, j) => line === content[i + j])) continue;
      if (start >= 0) return;
      start = i;
    }
    if (start < 0) return;
    content.splice(start, before.length, ...after);
    minimum = start + after.length;
  }
  return content.join(ending) + ending;
}

export default async function checkpointPlugin({ directory }: { directory: string }) {
  const checkpoint = process.env.OPENDESKMATE_BUILD_CHECKPOINT_DIR || '';
  if (!checkpoint || process.env.OPENDESKMATE_BUILD_REQUEST !== '1') return {};
  const { workspaceRoot } = JSON.parse(fs.readFileSync(path.join(checkpoint, 'metadata.json'), 'utf8')) as { workspaceRoot: string };
  const root = fs.realpathSync(workspaceRoot);
  const pending = new Map<string, WritePlan[]>();
  const scopeFile = path.join(checkpoint, 'task-scope.json');
  const editPaths: unknown = fs.existsSync(scopeFile) ? JSON.parse(fs.readFileSync(scopeFile, 'utf8')).editPaths : undefined;
  let lastBoundaryWarning: string | undefined;
  let beforeShell: Snapshot | undefined;
  const baselineFile = path.join(checkpoint, 'edit-boundary-baseline.json');
  function checkTargetPaths(tool: string, args: ToolArgs, id: string) {
    if (editPaths === undefined || !['write', 'edit', 'apply_patch'].includes(tool)) return;
    if (!Array.isArray(editPaths)) throw new Error('The approved Build edit scope could not be read.');
    const addedFile = path.join(checkpoint, 'approved-edit-additions.json');
    const additions: unknown = fs.existsSync(addedFile) ? JSON.parse(fs.readFileSync(addedFile, 'utf8')) : [];
    if (!Array.isArray(additions) || !additions.every(item => typeof item === 'string')) throw new Error('Invalid approved file additions.');
    const allowed = new Set([...editPaths, ...additions]);
    const targets = tool === 'apply_patch' ? [...(args.patchText ?? '').matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map(match => match[1].trim())
      : args.filePath ? [args.filePath] : [];
    if (!targets.length) throw new Error('Build edit scope could not identify the tool target.');
    for (const target of targets) {
      const file = path.resolve(directory, target), relative = path.relative(root, file).split(path.sep).join('/');
      let existing = file;
      let stat = fs.lstatSync(existing, { throwIfNoEntry: false });
      while (!stat && existing !== path.dirname(existing)) {
        existing = path.dirname(existing);
        stat = fs.lstatSync(existing, { throwIfNoEntry: false });
      }
      if (!allowed.has(relative) || path.relative(existing, fs.realpathSync(existing)) ||
        (existing === file && (!stat?.isFile() || stat.nlink !== 1))) {
        const held = path.join(checkpoint, 'held-edits');
        fs.mkdirSync(held, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(held, createHash('sha256').update(id).digest('hex') + '.json'),
          JSON.stringify({ tool, relative }), { mode: 0o600, flag: 'wx' });
        throw new Error('Build edit scope held this action before writing: ' + relative + '. Use an approved file or ask the user to extend the edit list.');
      }
    }
  }
  function plan(filename: string | undefined): WritePlan | undefined {
    if (!filename) return;
    const file = path.resolve(directory, filename);
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) return;
    let parent = path.dirname(file);
    while (!fs.existsSync(parent) && parent !== path.dirname(parent)) parent = path.dirname(parent);
    if (path.relative(parent, fs.realpathSync(parent))) return;
    const before = readText(file);
    if (before !== undefined) return { file, before };
  }
  return {
    async 'tool.execute.before'(input: { tool: string; callID: string }, { args }: { args: ToolArgs }) {
      checkTargetPaths(input.tool, args, input.callID);
      const plans: WritePlan[] = [];
      try {
        if (input.tool === 'edit' || input.tool === 'write') {
          const item = plan(args.filePath);
          if (!item) return;
          const source = item.before ?? '';
          if (input.tool === 'write' || args.oldString === '') {
            const desired = input.tool === 'write' ? args.content : args.newString;
            if (typeof desired === 'string') item.expected = source.startsWith('\ufeff') && !desired.startsWith('\ufeff') ? '\ufeff' + desired : desired;
          } else if (typeof args.oldString === 'string' && typeof args.newString === 'string') {
            const ending = source.includes('\r\n') ? '\r\n' : '\n';
            const normalize = (s: string) => s.replace(/\r?\n/g, ending);
            item.expected = singleReplacement(source, normalize(args.oldString), normalize(args.newString), args.replaceAll);
          }
          plans.push(item);
        } else if (input.tool === 'apply_patch' && typeof args.patchText === 'string') {
          const lines = args.patchText.replace(/\r\n/g, '\n').split('\n');
          for (let i = 0; i < lines.length; i++) {
            const heading = /^\*\*\* (Add|Delete|Update) File: (.+)$/.exec(lines[i]);
            if (!heading) continue;
            const item = plan(heading[2]);
            if (!item) continue;
            let end = i + 1;
            while (end < lines.length && !/^\*\*\* (?:Add File:|Delete File:|Update File:|End Patch)/.test(lines[end])) end++;
            const body = lines.slice(i + 1, end);
            if (heading[1] === 'Delete') item.expected = null;
            else if (heading[1] === 'Add' && item.before === null && body.every(line => line.startsWith('+'))) {
              const added = body.map(line => line.slice(1)).join('\n');
              item.expected = added && !added.endsWith('\n') ? added + '\n' : added;
            } else if (heading[1] === 'Update' && item.before !== null) {
              item.expected = patchResult(item.before, body);
            }
            plans.push(item);
            i = end - 1;
          }
        }
        if (plans.length) pending.set(input.callID, plans);
      } catch {
        // A missing receipt leaves the file for manual review.
      }
    },
    async 'tool.execute.after'(input: { callID: string; tool?: string }, result?: { output: string }) {
      if (result && input.tool === 'bash' && Array.isArray(editPaths)) {
        try {
          beforeShell ??= JSON.parse(await fs.promises.readFile(baselineFile, 'utf8')) as Snapshot;
          const warning = await inspectEditBoundary({ root, dir: checkpoint, before: beforeShell, edits: editPaths });
          if (warning && warning.fingerprint !== lastBoundaryWarning) {
            result.output += '\n[Build edit scope] ' + warning.explanation
              + ' Inspect the changes before continuing. Preserve concurrent edits. The user can authorize an intended change with “Allow edit: path”.';
          }
          lastBoundaryWarning = warning?.fingerprint;
        } catch {
          result.output += '\n[Build edit scope] The workspace comparison was unavailable. Inspect changed paths before continuing.';
        }
      }
      const plans = pending.get(input.callID);
      pending.delete(input.callID);
      if (!plans) return;
      for (const item of plans) {
        try {
          const actual = readText(item.file);
          const verified = item.expected !== undefined && actual === item.expected;
          const relativePath = path.relative(root, item.file).split(path.sep).join('/');
          const name = process.hrtime.bigint().toString().padStart(24, '0') + '-' + randomUUID();
          const filename = path.join(checkpoint, 'writes', name);
          const receipt = { relativePath, before: item.before, after: actual ?? null, verified, observed: actual !== undefined };
          fs.writeFileSync(filename + '.tmp', JSON.stringify(receipt), { flag: 'wx', mode: 0o600, flush: true });
          fs.renameSync(filename + '.tmp', filename + '.json');
        } catch {
          // Undo acts only on complete records.
        }
      }
    },
  };
}
