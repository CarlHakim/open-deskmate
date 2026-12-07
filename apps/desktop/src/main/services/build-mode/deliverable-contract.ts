import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BuildDeliverable, BuildDeliverableCheck, TaskConfig, TaskResult } from '@accomplish/shared';
import { validateBuildDeliverables } from '@accomplish/shared';
export { validateBuildDeliverables };
import { getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint } from './workspace-checkpoint';

const MAX_FILE_BYTES = 16 * 1024 * 1024;
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Recheck directory entries to enforce exact spelling on case-insensitive volumes. */
async function readOutput(root: string, name: string): Promise<Buffer | null> {
  if (await fs.realpath(root) !== root) throw new Error('The Build workspace changed during verification.');
  let current = root;
  for (const part of name.split('/')) {
    let found = false;
    for await (const entry of await fs.opendir(current)) {
      if (entry.name === part) { found = true; break; }
      if (entry.name.toLowerCase() === part.toLowerCase() && process.platform === 'win32') {
        throw new Error('File or directory spelling does not match the approved path.');
      }
    }
    if (!found) return null;
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink() || await fs.realpath(current) !== current) {
      throw new Error('The approved path must stay inside the project without symbolic links.');
    }
  }
  const before = await fs.lstat(current);
  if (!before.isFile() || before.size > MAX_FILE_BYTES) throw new Error('Expected a regular file of up to 16 MiB.');
  const handle = await fs.open(current, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const first = await handle.stat();
    if (!first.isFile() || first.ino !== before.ino || first.dev !== before.dev || first.size !== before.size) throw new Error('The file changed during verification.');
    const data = Buffer.alloc(first.size);
    let length = 0;
    while (length < data.length) {
      const { bytesRead } = await handle.read(data, length, data.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const last = await handle.stat();
    const named = await fs.lstat(current);
    if (length !== first.size || last.size !== first.size || last.mtimeMs !== first.mtimeMs || last.ctimeMs !== first.ctimeMs
      || named.ino !== last.ino || named.dev !== last.dev || await fs.realpath(current) !== current) throw new Error('The file changed during verification.');
    return data;
  } finally { await handle.close(); }
}

/** Validate record widths and escaped fields without retaining the whole CSV as rows. */
function csvHeader(text: string): string[] {
  let header: string[] | undefined;
  let row: string[] = [], cell = '', quoted = false, closed = false;
  function finishRow() {
    row.push(cell);
    if (!header) header = row;
    else if (row.length !== header.length) throw new Error('CSV rows have different numbers of fields.');
    row = []; cell = ''; closed = false;
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === ',') { row.push(cell); cell = ''; closed = false; }
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      finishRow();
    } else if (closed) throw new Error('Unexpected text after a quoted CSV field.');
    else if (char === '"' && !cell) quoted = true;
    else if (char === '"') throw new Error('Unexpected quote in CSV.');
    else cell += char;
  }
  if (quoted) throw new Error('Unclosed quoted CSV field.');
  if (row.length || cell || closed) finishRow();
  return header ?? [];
}

function inspectContent(rule: BuildDeliverable, bytes: Buffer) {
  if (!bytes.length) throw new Error('The output file is empty.');
  if (!rule.format && !rule.contains) return;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!text.trim() || text.includes('\0')) throw new Error('Expected nonempty UTF-8 text.');
  if (rule.contains && !text.includes(rule.contains)) throw new Error('Required text is missing.');
  if (rule.format === 'json') {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error('Invalid JSON document.'); }
    const fields = Object.entries(rule.jsonFields ?? {});
    if (rule.role) fields.push([rule.role.field, rule.role.value]);
    for (const [field, expected] of fields) {
      if (!object(parsed) || !Object.hasOwn(parsed, field) || parsed[field] !== expected) throw new Error('JSON field does not match: ' + field);
    }
  }
  if (rule.format === 'csv') {
    const header = csvHeader(text);
    if (rule.csvHeaders && JSON.stringify(rule.csvHeaders) !== JSON.stringify(header)) throw new Error('CSV headers do not match the requested columns.');
  }
}

export async function readDeclaredProjectFile(workspace: string, relative: string): Promise<Buffer | null> {
  const [output] = validateBuildDeliverables([{ path: relative, operation: 'verify' }])!;
  if (!path.isAbsolute(workspace)) throw new Error('A selected workspace is required.');
  return readOutput(await fs.realpath(workspace), output.path);
}

const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
type Contract = { root: string; outputs: BuildDeliverable[]; before: (string | null)[]; agentId?: string; project?: string };

export async function prepareBuildDeliverables(config: TaskConfig): Promise<Contract | undefined> {
  if (!config.buildMode) return;
  const outputs = validateBuildDeliverables(config.buildDeliverables);
  if (!outputs) return;
  if (!config.workingDirectory || !path.isAbsolute(config.workingDirectory)) throw new Error('The approved deliverables require a selected Build workspace.');
  const root = await fs.realpath(config.workingDirectory);
  const project = { agentId: config.agentId, project: config.buildWorkspaceRelativePath };
  let checkpoint: string | undefined;
  if (config.buildBaselineId) {
    if (!sharedWorkspaceCheckpoint(config.buildBaselineId, config.buildBudgetScopeId, config.workingDirectory)) {
      throw new Error('The original Build checkpoint is unavailable for this workspace and allowance.');
    }
    const key = digest(JSON.stringify([root, config.buildBudgetScopeId, outputs]));
    checkpoint = path.join(getWorkspaceCheckpointDirectory(config.buildBaselineId), 'deliverables-' + key + '.json');
    try {
      const before: unknown = JSON.parse(await fs.readFile(checkpoint, 'utf8'));
      if (!Array.isArray(before) || before.length !== outputs.length || !before.every(item => item === null || (typeof item === 'string' && /^[a-f0-9]{64}$/.test(item)))) throw new Error('Unreadable Build delivery checkpoint.');
      return { root, outputs, before, ...project };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const before: (string | null)[] = [];
  for (const output of outputs) {
    const bytes = await readOutput(root, output.path);
    before.push(bytes ? digest(bytes) : null);
  }
  if (checkpoint) await fs.writeFile(checkpoint, JSON.stringify(before), { mode: 0o600, flag: 'wx', flush: true });
  return { root, outputs, before, ...project };
}

async function checkFiles(contract: Contract): Promise<BuildDeliverableCheck[]> {
  const checks: BuildDeliverableCheck[] = [];
  for (const [index, rule] of contract.outputs.entries()) {
    try {
      const before = contract.before[index];
      if (rule.operation === 'create' && before !== null) throw new Error('A file already existed before this request. Choose a new name or approve an update.');
      if (rule.operation === 'update' && before === null) throw new Error('There was no existing file to update.');
      const bytes = await readOutput(contract.root, rule.path);
      if (!bytes) throw new Error('The requested file is missing.');
      const hash = digest(bytes);
      if (rule.operation === 'update' && before === hash) throw new Error('The requested file was not changed.');
      inspectContent(rule, bytes);
      if (rule.siblings) {
        let count = 0;
        const directory = path.dirname(path.join(contract.root, rule.path));
        if (await fs.realpath(directory) !== directory) throw new Error('File group directory has changed.');
        for await (const entry of await fs.opendir(directory)) {
          if (entry.isFile() && entry.name.endsWith(rule.siblings.extension)) count++;
        }
        if (count !== rule.siblings.count) throw new Error('Expected ' + rule.siblings.count + ' files matching ' + rule.siblings.extension + ', found ' + count + '.');
      }
      checks.push({ path: rule.path, passed: true, detail: 'Verified', sha256: hash });
    } catch (error) {
      checks.push({ path: rule.path, passed: false, detail: error instanceof Error ? error.message : 'Output could not be verified.' });
    }
  }
  return checks;
}

/** Runs before either runtime path learns, persists or announces a successful task. */
export async function verifyBuildDeliverables(contract: Contract, result: TaskResult, options?: { recheckReceipt?: boolean; signal?: AbortSignal }): Promise<TaskResult> {
  if (result.status !== 'success') return result;
  const checks = await checkFiles(contract);
  const ready = contract.outputs.filter((rule, index) => rule.requiredChecks?.length && checks[index].passed);
  if (ready.length) {
    const kinds = [...new Set(ready.flatMap(rule => rule.requiredChecks!))];
    let run: import('@accomplish/shared').BuildQualityCheckRun | undefined;
    let error = '';
    if (!options?.recheckReceipt) {
      try {
        if (!contract.agentId) throw new Error('The task has no Build agent for project checks.');
        options?.signal?.throwIfAborted();
        const { runBuildQualityChecks } = await import('./quality-checks');
        run = await runBuildQualityChecks({ agentId: contract.agentId, workspaceRelativePath: contract.project, kinds },
          { expectedRoot: contract.root, signal: options?.signal });
      } catch (issue) { error = issue instanceof Error ? issue.message : 'Project checks failed to run.'; }
    }
    for (const rule of ready) {
      const check = checks.find(item => item.path === rule.path)!;
      try {
        if (options?.recheckReceipt) {
          const previous = result.buildDeliverableChecks?.find(item => item.path === rule.path && item.passed && item.sha256 === check.sha256);
          if (!previous || !rule.requiredChecks!.every(kind => previous.qualityChecks?.some(receipt => receipt.kind === kind && receipt.passed))) {
            throw new Error('The previously verified output or its required quality evidence changed.');
          }
          check.qualityChecks = previous.qualityChecks;
        } else {
          if (!run?.completedAt) throw new Error(error || 'No completed project check run.');
          check.qualityChecks = rule.requiredChecks!.map(kind => {
            const receipt = run.checks.find(item => item.kind === kind);
            return { kind, runId: run.id, passed: receipt?.status === 'success', detail: receipt?.summary ?? 'No evidence.',
              verdict: receipt?.status === 'success' ? 'passed' : receipt?.status === 'failed' ? 'failed' : 'unavailable',
              artifactPath: receipt?.artifactPath, artifactSha256: receipt?.artifactSha256 };
          });
          const failures = check.qualityChecks.filter(receipt => !receipt.passed);
          if (failures.length) throw new Error(failures.map(item => item.kind + ': ' + item.detail).join('; '));
        }
        for (const receipt of check.qualityChecks ?? []) {
          if (receipt.kind !== 'preview') continue;
          const dir = path.join(app.getPath('userData'), 'build-review-screenshots');
          const filename = receipt.runId + '.png';
          if (!/^[\w-]{1,120}$/.test(receipt.runId) || !receipt.artifactSha256 || receipt.artifactPath !== path.join(dir, filename)) {
            throw new Error('The required preview screenshot has no matching capture receipt.');
          }
          const png = await readOutput(await fs.realpath(dir), filename);
          if (!png || digest(png) !== receipt.artifactSha256) throw new Error('The verified preview screenshot is missing or changed.');
        }
      } catch (issue) {
        check.passed = false;
        check.detail = issue instanceof Error ? issue.message : 'Required checks could not be verified.';
      }
    }
    if (run) {
      const current = await checkFiles(contract);
      for (const [index, check] of checks.entries()) {
        if (check.passed && (!current[index].passed || current[index].sha256 !== check.sha256)) {
          check.passed = false;
          check.detail = 'The approved output or file group changed during project checks.';
        }
      }
    }
  }
  const failures = checks.filter(check => !check.passed);
  if (!failures.length) return { ...result, buildDeliverableChecks: checks };
  return { ...result, status: 'interrupted', buildDeliverableChecks: checks,
    error: 'Build incomplete. ' + failures.map(check => check.path + ': ' + check.detail).join('\n') };
}

export function buildDeliverableRepair(contract: Contract, result: TaskResult): string | undefined {
  const failed = result.buildDeliverableChecks?.filter(check => !check.passed);
  if (!failed?.length) return;
  const mutable = failed.filter(check => {
    const i = contract.outputs.findIndex(rule => rule.path === check.path);
    const rule = contract.outputs[i];
    return rule.operation === 'create' ? contract.before[i] === null : rule.operation === 'update' && contract.before[i] !== null;
  });
  if (!mutable.length) return;
  return 'Continue the approved Build task. Repair only these unfinished deliverables and preserve all other work. Do not delete other files or change the approved scope.\n'
    + JSON.stringify(mutable.map(check => ({ rule: contract.outputs.find(rule => rule.path === check.path), observed: check.detail })));
}
