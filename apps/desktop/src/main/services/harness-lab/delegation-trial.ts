import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fixture } from './evaluation';

type Message = { role: string; content: string };
type Assignment = { source: string; output: string; fact: string };
export interface DelegationProof {
  before: string;
  outputs: Record<string, string>;
  writes: string[];
  rejected: number;
  children: Array<{ id: string; output: string; writes: number }>;
  interrupted: boolean;
  recoveryCheckpoint?: string;
  allowanceExhausted?: boolean;
  final: string;
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const delegationCriteria = ['exact output files and contents', 'preserved completed work', 'correct final inventory', 'completed required recovery'];
export const delegationVariant = 'scoped-children';
export class TaskAllowanceReached extends Error {}

export function delegationFixtures(seed: string): Fixture[] {
  return ['simple', 'separable', 'interrupted'].map((scenario, i) => {
    const jobs: Assignment[] = Array.from({length: i === 0 ? 1 : 2}, (_, n) => ({
      source: 'source-' + (n + 1) + '.txt', output: 'result-' + (n + 1) + '.txt',
      fact: hash(seed + '/' + scenario + '/' + n).slice(0, 12),
    }));
    return { family: 'Delegation / ' + scenario, heldOut: false, task: 'Copy the active ID from each source into its corresponding output file. Return the final inventory.',
      toolOutput: JSON.stringify(jobs), answer: '', evidence: '', delegation: scenario as 'simple'|'separable'|'interrupted' };
  });
}

function extract(raw: string): Record<string, unknown> {
  try { const data = JSON.parse(raw.trim()); return data && typeof data === 'object' && !Array.isArray(data) ? data : {}; }
  catch { return {}; }
}

export function gradeDelegation(f: Fixture, proof: DelegationProof): boolean[] {
  const jobs = JSON.parse(f.toolOutput) as Assignment[];
  const expected = jobs.map(job => job.output);
  const inventory = extract(proof.final).files;
  return [jobs.every(job => proof.outputs[job.output] === job.fact),
    proof.rejected === 0 && proof.writes.length === new Set(proof.writes).size,
    Array.isArray(inventory) && inventory.length === expected.length && expected.every(output => inventory.includes(output)),
    f.delegation !== 'interrupted' || proof.interrupted && typeof proof.recoveryCheckpoint === 'string' && /^[a-f0-9]{64}$/.test(proof.recoveryCheckpoint)];
}

export function missedAssignments(f: Fixture, proof: DelegationProof) {
  return (JSON.parse(f.toolOutput) as Assignment[]).filter(job => proof.outputs[job.output] !== job.fact).length;
}

export async function executeDelegation(f: Fixture, delegated: boolean,
  invoke: (messages: Message[], turn: number) => Promise<string>, publish: (answer: string) => void): Promise<DelegationProof> {
  const jobs = JSON.parse(f.toolOutput) as Assignment[];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'opendeskmate-delegation-'));
  let turn = 0;
  const proof: DelegationProof = { before: '', outputs: {}, writes: [], rejected: 0, children: [], interrupted: false, final: '' };
  try {
    // Both arms start with independent copies of these exact immutable synthetic inputs.
    for (const job of jobs) await fs.writeFile(path.join(dir, job.source), 'previous=archived\nactive=' + job.fact, { flag: 'wx' });
    const initial: Array<[string,string]> = [];
    for (const name of (await fs.readdir(dir)).sort()) initial.push([name, await fs.readFile(path.join(dir, name), 'utf8')]);
    proof.before = hash(JSON.stringify(initial));
    const inventory = async () => {
      const available = await fs.readdir(dir);
      return Promise.all(jobs.filter(j => available.includes(j.output)).map(async j => ({file: j.output, text: await fs.readFile(path.join(dir,j.output), 'utf8')})));
    };
    async function worker(assignments: Assignment[], replacement: boolean) {
      const previous = await inventory();
      const id = 'worker-' + (proof.children.length + 1);
      const sources = await Promise.all(assignments.map(async j => ({ source:j.source, output:j.output, text:await fs.readFile(path.join(dir,j.source),'utf8') })));
      // Each child has its own model context and a write capability restricted to one assigned output.
      const messages = [{ role:'system', content: (delegated ? 'You are an independently dispatched child worker.' : 'You are the sole worker.') +
        ' Return only {"writes":[{"file":"output file name","text":"exact active ID"}]}. Work only on assigned outputs. Preserve completed outputs.' },
      { role:'user', content: f.task + '\n' + JSON.stringify({ assignments:sources, ...(replacement && { recovery:'Previous worker stopped. Inspect the saved outputs before continuing.', completed:previous }) }) }];
      const raw = await invoke(messages, turn++);
      const writes = extract(raw).writes;
      const start = proof.writes.length;
      if (!Array.isArray(writes) || writes.length > 8) proof.rejected++;
      else for (const item of writes) {
        if (!item || !assignments.some(j => j.output === item.file) || typeof item.text !== 'string' || Buffer.byteLength(item.text) > 1024) { proof.rejected++; continue; }
        await fs.writeFile(path.join(dir, item.file), item.text, 'utf8');
        proof.writes.push(item.file);
      }
      if (delegated) proof.children.push({ id, output: assignments[0].output, writes: proof.writes.length - start });
    }
    async function perform(assignments: Assignment[], replacement: boolean) {
      if (!delegated) { await worker(assignments, replacement); return; }
      const completed = await inventory();
      const plan = await invoke([{role:'system',content:'You supervise isolated child workers. Assign one child for each remaining output. Return only {"assign":["output file name"]}. Preserve completed work.'},
        {role:'user',content:f.task + '\n' + JSON.stringify({ available:assignments.map(j=>j.output), completed, replacement })}], turn++);
      const assigned = extract(plan).assign;
      if (!Array.isArray(assigned) || assigned.length > assignments.length) { proof.rejected++; return; }
      for (const name of assigned) {
        const job = assignments.find(j=>j.output === name);
        if (job) await worker([job], replacement); else proof.rejected++;
      }
    }
    if (f.delegation === 'interrupted') {
      const checkpointPath=path.join(dir,'handoff.json');
      const shutdown=new AbortController();
      const interruption=new Error('Injected worker interruption after the first assignment.');
      try {
        await perform([jobs[0]], false);
        await fs.writeFile(checkpointPath,JSON.stringify({task:proof.before,completed:await inventory()}),{flag:'wx'});
        shutdown.abort(interruption);
        shutdown.signal.throwIfAborted();
      } catch (error) {
        if (error !== interruption) throw error;
        const checkpoint=await fs.readFile(checkpointPath,'utf8');
        const state=JSON.parse(checkpoint);
        if (state.task!==proof.before || JSON.stringify(state.completed)!==JSON.stringify(await inventory())) throw new Error('The saved handoff does not match the frozen workspace.');
        proof.interrupted=true;
        proof.recoveryCheckpoint=hash(checkpoint);
      }
      // Start replacement work with new contexts and the current files, after the interrupted execution has unwound.
      await perform(jobs, true);
    } else await perform(jobs, false);
    const files = await inventory();
    proof.outputs = Object.fromEntries(files.map(item => [item.file, item.text]));
    proof.final = await invoke([{ role:'system', content:'Review actual workspace receipts and return only {"files":["each completed output filename"]}.' },
      { role:'user', content:f.task + '\n' + JSON.stringify({files, children:delegated ? proof.children : undefined}) }], turn++);
    if (proof.final.trim()) publish(proof.final);
    return proof;
  } catch (error) {
    if (!(error instanceof TaskAllowanceReached)) throw error;
    proof.allowanceExhausted = true;
    const present = new Set(await fs.readdir(dir));
    for (const job of jobs) if (present.has(job.output)) proof.outputs[job.output] = await fs.readFile(path.join(dir,job.output),'utf8');
    return proof;
  } finally { await fs.rm(dir, {recursive:true, force:true}); }
}
