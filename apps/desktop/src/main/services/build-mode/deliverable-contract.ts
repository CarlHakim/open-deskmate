import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BuildDeliverable, BuildDeliverableCheck, TaskConfig, TaskResult } from '@accomplish/shared';
import { validateBuildDeliverables } from '@accomplish/shared';
export { validateBuildDeliverables };
import { checkpointWrites, getWorkspaceCheckpointDirectory, sharedWorkspaceCheckpoint } from './workspace-checkpoint';
import { locateOutputs, locationBaseline, changedOutputs, nearbyFilename, type LocationBaseline, type LocationScan } from './delivery-location';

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
  if (!before.isFile() || before.nlink !== 1 || before.size > MAX_FILE_BYTES) throw new Error('Expected a regular, unlinked file of up to 16 MiB.');
  const handle = await fs.open(current, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const first = await handle.stat();
    if (!first.isFile() || first.nlink !== 1 || first.ino !== before.ino || first.dev !== before.dev || first.size !== before.size) throw new Error('The file changed during verification.');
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
      || named.ino !== last.ino || named.dev !== last.dev || last.nlink !== 1 || named.nlink !== 1 || await fs.realpath(current) !== current) throw new Error('The file changed during verification.');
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

export async function readDeclaredProjectFile(workspace: string, relative: string): Promise<Buffer | null> {
  const [output] = validateBuildDeliverables([{ path: relative, operation: 'verify' }])!;
  if (!path.isAbsolute(workspace)) throw new Error('A selected workspace is required.');
  return readOutput(await fs.realpath(workspace), output.path);
}

const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
type Sources = Record<string,{ sha256:string; valueDigest:string }>;
type Contract = { root: string; outputs: BuildDeliverable[]; before: (string | null)[]; locations?: LocationBaseline; sources?: Sources; checkpointId?: string; mode: 'Build' | 'Chat'; agentId?: string; project?: string };
type Snapshot = { before: (string | null)[]; locations?: LocationBaseline; sources?: Sources; binding?: string };
const privateBaselines = new Map<string, Snapshot>();
const basenames = (rules: BuildDeliverable[]) => new Set(rules.map(rule => path.posix.basename(rule.path).toLowerCase()));
const factKey = (file:string,pointer:string) => digest(JSON.stringify([file,pointer]));

async function snapshotSourceFacts(root:string, rules:BuildDeliverable[]) {
  const sources: Sources = {};
  const files = new Map<string,{doc:unknown;sha256:string}>();
  const outputs = new Set(rules.map(rule => rule.path.toLowerCase()));
  for (const rule of rules) for (const fact of rule.facts ?? []) {
    if (!fact.source) continue;
    const {path:file,pointer} = fact.source;
    if (outputs.has(file.toLowerCase())) throw new Error('A reference fact must come from an independent input, not a declared output.');
    let input = files.get(file);
    if (!input) {
      if (files.size >= 16) throw new Error('Use at most 16 fact source files.');
      const data = await readOutput(root,file);
      if (!data || data.length > 512*1024) throw new Error('Expected a JSON fact source of up to 512 KiB at '+file);
      input = {doc:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)),sha256:digest(data)};
      files.set(file,input);
    }
    let value: unknown = input.doc;
    for (const token of pointer.slice(1).split('/')) {
      const key = token.replace(/~1/g,'/').replace(/~0/g,'~');
      if (!value || typeof value !== 'object' || !Object.hasOwn(value,key)) throw new Error('Missing fact source field '+file+'#'+pointer);
      value = (value as Record<string,unknown>)[key];
    }
    if ((value !== null && !['number','string','boolean'].includes(typeof value)) || (typeof value === 'number' && !Number.isFinite(value))
      || /[\r\n]/.test(String(value)) || String(value).length > 512) throw new Error('Expected a single-line scalar fact at '+file+'#'+pointer);
    sources[factKey(file,pointer)] = {sha256:input.sha256,valueDigest:digest(String(value))};
  }
  return sources;
}

export async function prepareBuildDeliverables(config: TaskConfig): Promise<Contract | undefined> {
  const outputs = validateBuildDeliverables(config.buildMode ? config.buildDeliverables : config.chatDelivery?.files);
  if (!outputs) return;
  if (!config.workingDirectory || !path.isAbsolute(config.workingDirectory)) throw new Error('Select the working folder for the approved files.');
  const root = await fs.realpath(config.workingDirectory);
  const project = { agentId: config.agentId, project: config.buildWorkspaceRelativePath,
    checkpointId: config.buildMode ? config.buildBaselineId : undefined, mode: config.buildMode ? 'Build' as const : 'Chat' as const };
  let checkpoint: string | undefined;
  let privateKey: string | undefined;
  const binding = digest(JSON.stringify([root, outputs]));
  if (!config.buildMode && config.chatDelivery) {
    if (!config.taskId || outputs.some(rule => rule.requiredChecks?.length)) throw new Error('Chat verification requires an identified chat and file-only rules.');
    const key = digest(JSON.stringify([config.agentId,config.taskId,config.chatDelivery.id]));
    if (config.privacyMode === 'incognito') {
      privateKey = key;
      const saved = privateBaselines.get(key);
      if (saved) {
        if (!config.resumeChatDelivery) throw new Error('This Chat output request was used previously. Create a new request or retry the interrupted one.');
        if (saved.binding !== binding) throw new Error('The output request or folder changed.');
        return {root,outputs,...saved,...project};
      }
    } else {
      const dir = path.join(app.getPath('userData'), 'chat-output-receipts');
      await fs.mkdir(dir, {recursive:true, mode:0o700});
      checkpoint = path.join(dir,key+'.json');
    }
  } else if (config.buildBaselineId) {
    if (!sharedWorkspaceCheckpoint(config.buildBaselineId, config.buildBudgetScopeId, config.workingDirectory)) {
      throw new Error('The original Build checkpoint is unavailable for this workspace and allowance.');
    }
    const key = digest(JSON.stringify([root, config.buildBudgetScopeId, outputs]));
    checkpoint = path.join(getWorkspaceCheckpointDirectory(config.buildBaselineId), 'deliverables-' + key + '.json');
  }
  if (checkpoint) {
    try {
      const saved = JSON.parse(await fs.readFile(checkpoint, 'utf8'));
      if (!config.buildMode && !config.resumeChatDelivery) throw new Error('This Chat output request was used previously. Create a new request or retry the interrupted one.');
      const before: unknown = Array.isArray(saved) && config.buildMode ? saved : saved.before;
      if (!Array.isArray(saved) && saved.binding !== binding) throw new Error('The output request or folder changed.');
      if (!Array.isArray(before) || before.length !== outputs.length || !before.every(item => item === null || (typeof item === 'string' && /^[a-f0-9]{64}$/.test(item)))) throw new Error('Unreadable Build delivery checkpoint.');
      return { root, outputs, before, locations: saved.locations, sources:saved.sources, ...project };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  if (config.resumeChatDelivery) throw new Error('The original Chat output checkpoint is unavailable. Review the current files before creating a new output request.');
  const before: (string | null)[] = [];
  for (const output of outputs) {
    const bytes = await readOutput(root, output.path);
    before.push(bytes ? digest(bytes) : null);
  }
  const snapshot = {before, binding, sources:await snapshotSourceFacts(root,outputs), locations: locationBaseline(await locateOutputs(root, basenames(outputs)))};
  if (checkpoint) await fs.writeFile(checkpoint, JSON.stringify(snapshot), { mode: 0o600, flag: 'wx', flush: true });
  if (privateKey) {
    if (privateBaselines.size >= 100) privateBaselines.delete(privateBaselines.keys().next().value!);
    privateBaselines.set(privateKey,snapshot);
    setTimeout(() => { if (privateBaselines.get(privateKey!) === snapshot) privateBaselines.delete(privateKey!); }, 30 * 60_000).unref();
  }
  return { root, outputs, ...snapshot, ...project };
}

async function checkFiles(contract: Contract): Promise<BuildDeliverableCheck[]> {
  const checks: BuildDeliverableCheck[] = [];
  let alternatives: LocationScan | undefined;
  const referenceHashes = new Map<string,string | null>();
  const requested = new Set(contract.outputs.map(rule => rule.path));
  for (const [index, rule] of contract.outputs.entries()) {
    const requirements: NonNullable<BuildDeliverableCheck['requirements']> = [];
    function assess(name: string, match: boolean | undefined, failure: string, success = 'Verified') {
      requirements.push({ name, verdict: match === undefined ? 'unverified' : match ? 'passed' : 'failed',
        detail: match === undefined ? 'No independent evidence available.' : match ? success : failure });
    }
    try {
      const before = contract.before[index];
      let actual = rule.path;
      let bytes: Buffer | null;
      try { bytes = await readOutput(contract.root, actual); }
      catch (error) {
        if (!(error instanceof Error) || !error.message.includes('spelling does not match')) throw error;
        bytes = null;
      }
      let candidates: string[] | undefined;
      if ((!bytes || rule.unique) && contract.locations?.complete) {
        alternatives ??= await locateOutputs(contract.root, basenames(contract.outputs));
        candidates = changedOutputs(alternatives,contract.locations,rule.path,rule.operation === 'create');
        // A declared target may live inside a directory excluded from alternative discovery.
        if (bytes && before === null && candidates && !candidates.includes(rule.path)) candidates.push(rule.path);
        if (!bytes && candidates?.length === 1) {
          actual = candidates[0];
          bytes = await readOutput(contract.root, actual);
        }
        if (!bytes && candidates?.length === 0 && rule.operation === 'create' && contract.checkpointId) {
          const writes = checkpointWrites(contract.checkpointId);
          const nearby = [...writes.values()].filter(write => write.verified && write.before === null && typeof write.after === 'string'
            && !requested.has(write.relativePath) && nearbyFilename(rule.path, write.relativePath));
          if (nearby.length === 1) {
            const [write] = nearby;
            const verifiedPath = validateBuildDeliverables([{path:write.relativePath,operation:'verify'}])![0].path;
            const candidate = await readOutput(contract.root,verifiedPath);
            if (candidate && digest(candidate) === digest(write.after!)) {
              actual = verifiedPath;
              bytes = candidate;
              candidates = [verifiedPath];
            }
          }
        }
      }
      const fileHash = bytes && digest(bytes);
      assess('Artifact exists', !!bytes, 'The requested file is missing.');
      assess('Filename', bytes ? path.posix.basename(actual) === path.posix.basename(rule.path) : undefined, 'Wrong filename: ' + actual);
      assess('Directory', bytes ? path.posix.dirname(actual) === path.posix.dirname(rule.path) : undefined, 'Wrong directory. Found ' + actual + ', expected ' + rule.path + '.');
      if (rule.operation === 'create') assess('Created during task', before === null ? (bytes ? true : undefined) : false, 'A file already existed before this request.');
      if (rule.operation === 'update') assess('Updated during task', before === null ? false : bytes ? before !== fileHash : undefined,
        before === null ? 'There was no existing file to update.' : 'The requested file was not changed.');
      assess('Nonempty', bytes ? bytes.length > 0 : undefined, 'The output file is empty.');
      if (rule.unique) {
        const detail = candidates
          ? 'Expected exactly one newly delivered ' + path.posix.basename(rule.path) + ', found ' + candidates.length + (candidates.length ? ' (' + candidates.slice(0,8).join(', ') + ')' : '') + '.'
          : 'The bounded workspace search did not finish, so the file count is unverified.';
        requirements.push({name:'Single delivered artifact',verdict:!candidates ? 'unverified' : candidates.length === 1 ? 'passed' : 'failed',
          detail:candidates?.length === 1 ? 'One newly delivered file within the workspace search.' : detail});
      }
      let text: string | undefined, parsed: unknown, header: string[] | undefined;
      if (rule.format || rule.contains || rule.facts || rule.documentTitle || rule.sections) {
        let error = 'Expected nonempty UTF-8 text.';
        let formatOK = false;
        if (bytes) try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          if (!text.trim() || text.includes('\0')) throw new Error(error);
          if (rule.format === 'json') {
            try { parsed = JSON.parse(text); } catch { throw new Error('Invalid JSON document.'); }
          }
          if (rule.format === 'csv') header = csvHeader(text);
          formatOK = true;
        } catch (issue) { error = issue instanceof Error ? issue.message : error; }
        assess('File format', bytes ? formatOK : undefined, error);
      }
      if (rule.contains) assess('Required text', text === undefined ? undefined : text.includes(rule.contains), 'Required text is missing.');
      const factValues = new Map((rule.facts ?? []).map(fact => [fact.label.toLowerCase(), {count:0, value:''}]));
      if (rule.documentTitle || rule.sections || factValues.size) {
        const sections = new Map((rule.sections ?? []).map(name => [name,{count:0,content:false}]));
        const open = new Map<string,number>();
        let fence = '', title = '', titleCount = 0;
        // Inspect one line at a time. Keep only the declared labels and sections.
        for (const match of (text ?? '').matchAll(/[^\n]+/g)) {
          const line = match[0].trimEnd();
          const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
          if (marker && (!fence || marker[0] === fence[0] && marker.length >= fence.length)) { fence = fence ? '' : marker; continue; }
          if (fence || /^(?: {4}|\t)/.test(line) || !line.length) continue;
          if (factValues.size) {
            const colon = line.indexOf(':');
            if (colon >= 0 && colon <= 160) {
              const label = line.slice(0,colon).trim().replace(/^[-*]\s+/, '').toLowerCase();
              const fact = factValues.get(label);
              if (fact) { fact.count++; if (fact.count === 1) fact.value = line.slice(colon + 1).trim(); }
            }
          }
          const heading = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line);
          if (heading) {
            const level = heading[1].length, name = heading[2].replace(/[ \t]+#+$/,'').trim();
            for (const [section,depth] of open) if (depth >= level) open.delete(section);
            if (level === 1) { titleCount++; title = name; }
            else if (sections.has(name)) { sections.get(name)!.count++; open.set(name,level); }
          } else for (const name of open.keys()) sections.get(name)!.content = true;
        }
        if (rule.documentTitle) {
          assess('Document title', text === undefined ? undefined : titleCount === 1 && title === rule.documentTitle, 'Expected one title: ' + rule.documentTitle);
        }
        for (const [name,section] of sections) {
          assess('Section · ' + name, text === undefined ? undefined : section.count === 1 && section.content,'Expected one populated section: ' + name);
        }
      }
      for (const [field, expected] of Object.entries(rule.jsonFields ?? {})) {
        assess('JSON field ' + field, parsed === undefined ? undefined : object(parsed) && Object.hasOwn(parsed,field) && parsed[field] === expected, 'JSON field does not match: ' + field);
      }
      if (rule.role) assess('Deliverable role', parsed === undefined ? undefined : object(parsed) && Object.hasOwn(parsed,rule.role.field) && parsed[rule.role.field] === rule.role.value,
        'JSON role field does not match: ' + rule.role.field);
      if (rule.csvHeaders) assess('CSV columns', header && JSON.stringify(rule.csvHeaders) === JSON.stringify(header), 'CSV headers do not match the requested columns.');
      for (const fact of rule.facts ?? []) {
        const values = factValues.get(fact.label.toLowerCase())!;
        let expectedDigest = fact.expected === undefined ? undefined : digest(fact.expected);
        if (fact.source) {
          const {path:file,pointer} = fact.source, source = contract.sources?.[factKey(file,pointer)];
          if (!referenceHashes.has(file)) {
            const bytes = await readOutput(contract.root,file);
            referenceHashes.set(file,bytes ? digest(bytes) : null);
          }
          const same = !!source && referenceHashes.get(file) === source.sha256;
          assess('Source · '+fact.label,same,'The approved fact source changed or disappeared: '+file+'#'+pointer);
          expectedDigest = same ? source.valueDigest : undefined;
        }
        assess('Fact · '+fact.label, text === undefined || !expectedDigest ? undefined : values.count === 1 && digest(values.value) === expectedDigest,
          'Expected one ' + fact.label + ' line matching ' + (fact.source ? fact.source.path + '#' + fact.source.pointer : JSON.stringify(fact.expected)) + '.');
      }
      if (rule.siblings) {
        let count = 0;
        if (bytes) {
          const directory = path.dirname(path.join(contract.root, actual));
          if (await fs.realpath(directory) !== directory) throw new Error('File group directory has changed.');
          for await (const entry of await fs.opendir(directory)) if (entry.isFile() && entry.name.endsWith(rule.siblings.extension)) count++;
        }
        assess('File count', bytes ? count === rule.siblings.count : undefined, 'Expected ' + rule.siblings.count + ' files matching ' + rule.siblings.extension + ', found ' + count + '.');
      }
      const failed = requirements.filter(item => item.verdict === 'failed');
      const passed = requirements.every(item => item.verdict === 'passed');
      checks.push({ path: rule.path, passed, detail: passed ? 'Verified' : (failed.length ? failed : requirements.filter(item => item.verdict === 'unverified')).map(item => item.detail).join(' '),
        ...(bytes && { observedPath:actual, sha256:fileHash! }), requirements });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Output could not be verified.';
      assess('Safe file access', false, detail);
      checks.push({ path: rule.path, passed: false, detail, requirements });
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
          check.qualityChecks = previous.qualityChecks?.map(receipt => ({...receipt}));
        } else {
          if (!run?.completedAt) throw new Error(error || 'No completed project check run.');
          check.qualityChecks = rule.requiredChecks!.map(kind => {
            const receipt = run.checks.find(item => item.kind === kind);
            return { kind, runId: run.id, passed: receipt?.status === 'success', detail: receipt?.summary ?? 'No evidence.',
              verdict: receipt?.status === 'success' ? 'passed' : receipt?.status === 'failed' ? 'failed' : 'unavailable',
              artifactPath: receipt?.artifactPath, artifactSha256: receipt?.artifactSha256 };
          });
        }
        for (const receipt of check.qualityChecks ?? []) {
          if (receipt.kind !== 'preview' || !receipt.passed) continue;
          try {
          const dir = path.join(app.getPath('userData'), 'build-review-screenshots');
          const filename = receipt.runId + '.png';
          if (!/^[\w-]{1,120}$/.test(receipt.runId) || !receipt.artifactSha256 || receipt.artifactPath !== path.join(dir, filename)) {
            throw new Error('The required preview screenshot has no matching capture receipt.');
          }
          const png = await readOutput(await fs.realpath(dir), filename);
          if (!png || digest(png) !== receipt.artifactSha256) throw new Error('The verified preview screenshot is missing or changed.');
          } catch (issue) {
            receipt.passed = false;
            receipt.verdict = 'unavailable';
            receipt.detail = issue instanceof Error ? issue.message : 'Preview evidence unavailable.';
          }
        }
        const failures = check.qualityChecks?.filter(receipt => !receipt.passed);
        if (failures?.length) throw new Error(failures.map(item => item.kind + ': ' + item.detail).join('; '));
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
          check.requirements!.push({name:'Stable output',verdict:'failed',detail:check.detail});
        }
      }
    }
  }
  for (const [index, check] of checks.entries()) {
    for (const kind of contract.outputs[index].requiredChecks ?? []) {
      const receipt = check.qualityChecks?.find(entry => entry.kind === kind);
      check.requirements!.push({name:'Project check · ' + kind,
        verdict:receipt?.passed ? 'passed' : receipt?.verdict === 'failed' ? 'failed' : 'unverified',
        detail:receipt?.detail ?? 'No matching check receipt for these output bytes.'});
    }
  }
  const failures = checks.filter(check => !check.passed);
  if (!failures.length) return { ...result, buildDeliverableChecks: checks };
  return { ...result, status: 'interrupted', buildDeliverableChecks: checks,
    error: contract.mode + ' incomplete. ' + failures.map(check => check.path + ': ' + check.detail).join('\n') };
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
  function attributedToTask(check: BuildDeliverableCheck) {
    if (!contract.checkpointId || !check.observedPath || !check.sha256) return false;
    try {
      const write = checkpointWrites(contract.checkpointId).get(check.observedPath);
      return write?.before === null && write.verified && typeof write.after === 'string' && digest(write.after) === check.sha256;
    } catch { return false; }
  }
  return 'Continue the approved Build task. Repair only these unfinished deliverables and preserve all other work. Do not delete other files or change the approved scope.\n'
    + JSON.stringify(mutable.map(check => ({ rule: contract.outputs.find(rule => rule.path === check.path), observed: check.detail,
      ...(check.observedPath && check.observedPath !== check.path && { misplaced: check.observedPath, sha256: check.sha256,
        correction: attributedToTask(check)
          ? 'The task created these bytes. Recheck the digest and destination before moving the artifact to its approved path. Preserve concurrent changes.'
          : 'The writer is unknown. Use the observed bytes only as evidence. Create the approved target without overwriting it. Preserve the observed file for owner review.' }) })));
}
