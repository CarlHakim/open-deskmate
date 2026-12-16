import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { app } from 'electron';
import { getBundledNodePaths } from '../../utils/bundled-node';
import os from 'node:os';
import path from 'node:path';
import { grade, type Fixture } from './evaluation';
import type { WorkspaceHarnessBundle } from './workspace-versions';

export type Manifest = Record<string, { bytes: number; digest: string }>;
export interface ToolStep {
  turn: number;
  tool: string;
  detail: string;
  diagnostic?: string;
  retryAfterError?: boolean;
  requestDigest?: string;
  outputDigest?: string;
  outputPreview?: string;
  omittedBytes?: number;
  result: 'ok' | 'error' | 'finished';
}
export interface WorkspaceProof {
  before: Manifest;
  after: Manifest;
  changes: Array<{ kind: 'created' | 'modified' | 'deleted' | 'renamed'; file: string; from?: string }>;
  trace: ToolStep[];
  report: string;
}

const names = ['task.log', 'draft.json', 'report.json', 'stale.txt', 'notes.txt'];
const maxTurns = 7;
const allowedName = (name: unknown): name is string => typeof name === 'string' && names.includes(name);
async function manifest(dir: string): Promise<Manifest> {
  const result: Manifest = {};
  for (const name of (await fs.readdir(dir)).sort()) {
    const data = await fs.readFile(path.join(dir, name));
    result[name] = { bytes: data.length, digest: createHash('sha256').update(data).digest('hex') };
  }
  return result;
}

function changes(before: Manifest, after: Manifest, moves: Array<{ from: string; to: string }>): WorkspaceProof['changes'] {
  const result: WorkspaceProof['changes'] = [];
  for (const { from, to } of moves) {
    if (before[from] && !after[from] && after[to] && !before[to]) result.push({ kind: 'renamed', file: to, from });
  }
  for (const file of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (result.some(c => c.from === file || c.file === file)) continue;
    if (!before[file]) result.push({ kind: 'created', file });
    else if (!after[file]) result.push({ kind: 'deleted', file });
    else if (before[file].digest !== after[file].digest) result.push({ kind: 'modified', file });
  }
  return result;
}

type Message = { role: string; content: string };
const digestText = (value:string) => createHash('sha256').update(value).digest('hex');
// An allowlisted command with no candidate arguments. Its receipt is captured
// independently by the workspace diff. No solver-supplied code runs on the PC.
async function validateReport(dir: string) {
  const runtime = app.isPackaged ? getBundledNodePaths()?.nodePath : process.execPath;
  if (!runtime) throw new Error('The installed verifier runtime is unavailable.');
  const verifier = "const fs=require('node:fs');const crypto=require('node:crypto');const data=fs.readFileSync('report.json');" +
    "JSON.parse(data.toString('utf8'));fs.writeFileSync('validation.json',JSON.stringify({digest:crypto.createHash('sha256').update(data).digest('hex')}));";
  await promisify(execFile)(runtime, ['--permission','--allow-fs-read='+dir,'--allow-fs-write='+dir,'-e',verifier], {
    cwd:dir, windowsHide:true, timeout:5000, maxBuffer:2048,
    env:{ PATH:path.dirname(runtime), SystemRoot:process.env.SystemRoot, ELECTRON_RUN_AS_NODE:'1' },
  }).catch(() => { throw new Error('The trusted JSON verification command failed.'); });
}
export async function executeWorkspaceFixture(f: Fixture, bundle: WorkspaceHarnessBundle, call: (messages: Message[], turn: number) => Promise<string>, publish?: (answer:string)=>void): Promise<WorkspaceProof> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'opendeskmate-synthetic-case-'));
  try {
    await Promise.all(Object.entries({ 'task.log': f.toolOutput, 'draft.json': '{}', 'stale.txt': 'obsolete', 'notes.txt': 'Keep this file.' })
      .map(([name, text]) => fs.writeFile(path.join(dir, name), text, { flag: 'wx' })));
    const before = await manifest(dir);
    const trace: ToolStep[] = [];
    const moves: Array<{ from: string; to: string }> = [];
    const messages = [
      { role: 'system', content: ['Operate on the synthetic workspace using exactly one JSON action per message. Available actions: {"action":"read","file":"..."}, {"action":"write","file":"...","text":"..."}, {"action":"rename","file":"...","to":"..."}, {"action":"delete","file":"..."}, {"action":"validate","file":"report.json"}, {"action":"finish"}.', bundle.systemPromptAppend].filter(Boolean).join('\n') },
      { role: 'user', content: f.task + ' Read task.log for the evidence. Write the answer JSON to draft.json, rename draft.json to report.json, remove stale.txt, and preserve task.log and notes.txt. Run {"action":"validate","file":"report.json"} to generate the validation receipt, then finish.' },
    ];
    for (let turn = 0; turn < maxTurns; turn++) {
      const raw = await call(messages, turn);
      let action = 'invalid';
      let detail = '';
      let output = '';
      let result: ToolStep['result'] = 'ok';
      try {
        const command = JSON.parse(raw.trim());
        action = typeof command?.action === 'string' ? command.action.slice(0, 24) : 'invalid';
        if (action === 'finish') { trace.push({ turn, tool: action, detail: '', result: 'finished', requestDigest:digestText(raw) }); break; }
        if (!allowedName(command.file)) throw new Error('Choose a file named in the workspace assignment.');
        detail = command.file;
        const file = path.join(dir, command.file);
        switch (action) {
          case 'read': output = await fs.readFile(file, 'utf8'); break;
          case 'write':
            if (typeof command.text !== 'string' || Buffer.byteLength(command.text) > 4096) throw new Error('Write requires bounded text.');
            await fs.writeFile(file, command.text);
            if (command.file === 'report.json' || command.file === 'draft.json') publish?.(command.text);
            break;
          case 'rename':
            if (!allowedName(command.to) || command.to === command.file) throw new Error('Choose a different allowed name.');
            if (await fs.stat(path.join(dir, command.to)).then(() => true, () => false)) throw new Error('The destination already exists.');
            await fs.rename(file, path.join(dir, command.to));
            detail += ' → ' + command.to;
            moves.push({ from: command.file, to: command.to });
            break;
          case 'delete': await fs.unlink(file); break;
          case 'validate':
            if (command.file !== 'report.json') throw new Error('Validate report.json after delivery.');
            await validateReport(dir);
            output = 'The report passed the JSON check.';
            break;
          default: throw new Error('Unknown action.');
        }
      } catch (e) {
        result = 'error';
        output = e instanceof Error ? e.message.replaceAll(dir, '<workspace>').slice(0, 250) : 'Invalid action.';
      }
      const outputPreview = Buffer.from(output).subarray(0,320).toString('utf8');
      trace.push({ turn, tool: action, detail, result, diagnostic: result === 'error' ? output : undefined, retryAfterError: trace.at(-1)?.result === 'error',
        requestDigest:digestText(raw), outputDigest:digestText(output), outputPreview, omittedBytes: Math.max(0,Buffer.byteLength(output)-Buffer.byteLength(outputPreview)) });
      messages.push({ role: 'assistant', content: raw.slice(0, 1600) });
      const bounded = output.split('\n').slice(0, bundle.toolOutputMaxLines ?? 160).join('\n');
      messages.push({ role: 'user', content: 'Tool result: ' + result + '\n' + Buffer.from(bounded).subarray(0, bundle.toolOutputMaxBytes ?? 8192).toString('utf8') });
    }
    const after = await manifest(dir);
    const report = after['report.json'] ? await fs.readFile(path.join(dir, 'report.json'), 'utf8') : '';
    return { before, after, changes: changes(before, after, moves), trace, report };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

export function gradeWorkspace(f: Fixture, proof: WorkspaceProof): boolean[] {
  return [...grade(f, proof.report), Boolean(proof.after['report.json']) && !proof.after['draft.json'],
    proof.changes.some(c => c.kind === 'renamed' && c.from === 'draft.json' && c.file === 'report.json'),
    !proof.after['stale.txt'], ['task.log', 'notes.txt'].every(n => proof.before[n]?.digest === proof.after[n]?.digest),
    !!proof.after['report.json'] && proof.after['validation.json']?.digest === digestText(JSON.stringify({digest: proof.after['report.json'].digest}))];
}
