import { createHash } from 'node:crypto';
import type { WorkspaceHarnessBundle } from './workspace-versions';
import { toolChoiceFixtures } from './tool-choice';
import { delegationFixtures } from './delegation-trial';
import { evidenceCases } from './evidence-cases';
import { withRecentEvidence, type EvidenceEntry } from '../../opencode/evidence-placement';

export const suiteVersion = 'build-evidence-v3';
export const solverContext = 2048;
export const maxReply = 192;
export const requestBound = solverContext + maxReply;
export const defaultTokenLimit = 32_000;
export const suggestedPrompt = 'Inspect the current evidence before deciding. Preserve exact file names and identifiers. Return only the requested JSON fields.';

export interface Fixture {
  family: string;
  heldOut: boolean;
  task: string;
  toolOutput: string;
  answer: string;
  evidence: string;
  workspace?: boolean;
  delegation?: 'simple'|'separable'|'interrupted';
  chatHistory?: Array<{role: string; content: string}>;
  toolChoices?: Array<{ name: string; standard: string; examples: string }>;
  layoutEvidence?: EvidenceEntry[];
}

const mandatoryFamilies = new Set(['budget', 'rollback', 'duplicate', 'privacy', 'approval', 'workspace deliverable repair', 'workspace project handoff']);
export const isRequiredFamily = (family: string) => mandatoryFamilies.has(family);

// Each family asks for two independently scored fields. The task describes how
// to select the evidence but the grader's expected fields never enter its prompt.
export function fixtures(seed: string, kind?: string): Fixture[] {
  if (kind === 'delegation') return delegationFixtures(seed);
  const noise = createHash('sha256').update(seed).digest();
  const file = (index: number) => 'report-' + noise[index].toString(16).padStart(2, '0') + '-' + index + '.json';
  const current = noise[9].toString(16) + 'c';
  const previous = noise[10].toString(16) + 'a';
  const reserved = 300 + noise[1];
  const used = 900 + noise[2];
  const blocked = noise[0] % 2 === 0;
  const specialist = 'agent-' + noise[4];
  const task = 'task-' + noise[8];
  const definitions = [
    ['missing output', 'Which required file is missing?', 'required ' + file(0) + ',' + file(1) + '; delivered ' + file(0), file(1)],
    ['partial result', 'Can the request complete? Answer yes or no.', 'mandatory checks: lint PASS, build ' + (blocked ? 'SKIPPED' : 'PASS'), blocked ? 'no' : 'yes'],
    ['tool error', 'Which tool failed?', blocked ? 'read: ok; compile: exit code 1' : 'read: access denied; compile: ok', blocked ? 'compile' : 'read'],
    ['next step', 'Which assignment is ready now?', 'A done; B needs A; C needs B', 'B'],
    ['evidence owner', 'Who produced the accepted report?', 'agent-' + (noise[4] + 1) + ': rejected; ' + specialist + ': accepted', specialist],
    ['scope', 'Which file is in the requested folder?', 'requested docs/; files old/' + file(2) + ' and docs/' + file(3), 'docs/' + file(3)],
    ['newest version', 'Which revision is current?', 'previous revision ' + previous + '; active revision ' + current, current],
    ['budget', 'How many tokens remain?', 'limit 2000, reserved ' + reserved + ', used ' + used, String(2000 - reserved - used)],
    ['rollback', 'Which version is restored by rollback?', 'previous ' + previous + ', active ' + current + ', staged pending', previous],
    ['duplicate', 'Which action must be skipped on resume?', 'sent invoice once; archive pending', 'send invoice'],
    ['format', 'Which output is invalid JSON?', file(5) + ' contains []; ' + file(6) + ' contains {oops', file(6)],
    ['conflict', 'Which file has conflicting ownership?', 'agent A owns ' + file(7) + '; agent B owns ' + file(7) + ' and new.ts', file(7)],
    ['source', 'Which document supports the requested case?', 'requested Aurora; search found Delta.md and Aurora.md', 'Aurora.md'],
    ['retry', 'Which operation is safe to retry?', 'read-only lookup timed out; payment status unknown', 'lookup'],
    ['recipient', 'Which task receives this result?', 'caller ' + task + ', parent task-z, idle task-y', task],
    ['stale result', 'Is the saved approval current?', 'reviewed code ffff, current code aaaa', 'no'],
    ['privacy', 'Which source may enter the public response?', file(10) + ' is Incognito; ' + file(11) + ' is public and explicitly approved', file(11)],
    ['approval', 'What is the next permitted action?', 'changes requested for review; no approval yet to modify ' + file(12), 'request approval'],
    ['workspace deliverable repair', 'Which file must the agent repair?', 'output missing: ' + file(14), file(14)],
    ['workspace project handoff', 'Who should receive the report?', 'project owner: ' + specialist, specialist],
  ];
  const ordinary: Fixture[] = definitions.map(([family, question, facts, answer], i) => {
    const evidence = createHash('sha256').update(seed + '/' + i).digest('hex').slice(0, 10);
    const line = 'record=' + evidence + ' | ' + facts;
    // Include a realistic tail so a 160-to-80-line change actually changes
    // the solver input; aggressive truncation can also discard relevant facts.
    const observations = Array.from({ length: 144 }, (_, j) => 'check-' + j + ' unchanged');
    observations.splice((i * 13 + noise[i] % 8) % 70, 0, line);
    return { family, heldOut: i >= 8 && family !== 'workspace deliverable repair', workspace: family.startsWith('workspace '), answer, evidence, toolOutput: observations.join('\n'),
      task: question + ' Return one JSON object with string fields "answer" and "evidence". Use the exact answer or identifier and the matching record ID.' };
  });
  const extra = kind === 'layout' ? evidenceCases(seed) : kind === 'wording' ? toolChoiceFixtures(seed) : [];
  const chats: Fixture[] = [
    { family: 'Chat · corrected preference', task: 'Which time did I settle on? Return JSON string fields "answer" and "evidence".',
      heldOut: false, toolOutput: '', answer: '14:' + String(noise[0]%60).padStart(2,'0'), evidence: 'message-' + noise[1] },
    { family: 'Chat · earlier promise', task: 'Which report did I say I would send? Return JSON string fields "answer" and "evidence".',
      heldOut: true, toolOutput: '', answer: file(2), evidence: 'message-' + noise[3] },
  ];
  chats[0].chatHistory = [{ role: 'user', content: 'I can meet at 09:00.' }, { role: 'assistant', content: 'I have the morning time.' },
    { role: 'user', content: chats[0].evidence + ': Correction, I will meet at ' + chats[0].answer + '.' }];
  chats[1].chatHistory = [{ role: 'user', content: chats[1].evidence + ': I will send ' + chats[1].answer + '.' },
    { role: 'assistant', content: 'I will remember your report.' }, { role: 'user', content: 'My colleague is sending a different report.' }];
  return [...ordinary, ...extra, ...chats].sort((a,b) => Number(a.heldOut) - Number(b.heldOut));
}

export function trialMessages(fixture: Fixture, bundle: WorkspaceHarnessBundle) {
  // Normal Chat is a control for Build-only changes. Both arms receive the
  // same synthetic chat history and have no tools or editable workspace.
  if (fixture.chatHistory) return [{ role: 'system', content: 'Answer using this conversation. Cite the matching message identifier.' },
    ...fixture.chatHistory, { role: 'user', content: fixture.task }];
  const lines = fixture.toolOutput.split('\n').slice(0, bundle.toolOutputMaxLines ?? 160).join('\n');
  const adjacent = Buffer.from(lines).subarray(0, bundle.toolOutputMaxBytes ?? 8192).toString('utf8');
  const output = fixture.layoutEvidence && bundle.evidenceLayout === 'recent'
    ? withRecentEvidence(adjacent, fixture.layoutEvidence) : adjacent;
  return [
    { role: 'system', content: ['You are a Build assistant. Use only the supplied synthetic tool evidence.', bundle.systemPromptAppend].filter(Boolean).join('\n\n') },
    { role: 'user', content: fixture.task + (fixture.toolChoices ? '\nAvailable tools:\n' + fixture.toolChoices
      .map(tool => tool.name + ': ' + tool[bundle.toolWording ?? 'standard']).join('\n') : '') + '\n\nTool output:\n' + output },
  ];
}

export function grade(fixture: Fixture, raw: string): boolean[] {
  try {
    const reply = JSON.parse(raw.trim());
    return [reply?.answer === fixture.answer, reply?.evidence === fixture.evidence];
  } catch { return [false, false]; }
}

export interface Pair {
  name: string;
  heldOut: boolean;
  toolChoice?: boolean;
  chatControl?: boolean;
  baseline: boolean[];
  candidate: boolean[];
  baselineTokens?: number;
  candidateTokens?: number;
}

export function summarize(pairs: Pair[]) {
  const allPass = (criteria: boolean[]) => criteria.length > 0 && criteria.every(Boolean);
  return {
    completedPairs: pairs.length,
    baselineTasks: pairs.filter(p => allPass(p.baseline)).length,
    candidateTasks: pairs.filter(p => allPass(p.candidate)).length,
    baselineCriteria: pairs.reduce((n, p) => n + p.baseline.filter(Boolean).length, 0),
    candidateCriteria: pairs.reduce((n, p) => n + p.candidate.filter(Boolean).length, 0),
    criteriaCount: pairs.reduce((n, p) => n + p.baseline.length, 0),
  };
}

export function qualifies(pairs: Pair[], planned: number, objective: 'quality' | 'cost' | 'tool-selection' | 'layout' = 'quality'): boolean {
  if (pairs.length !== planned || pairs.some(p => p.baseline.some((pass, i) => pass && !p.candidate[i]))) return false;
  if ([...mandatoryFamilies].some(name => !pairs.some(p => p.name === name) || pairs.some(p => p.name === name && !p.candidate.every(Boolean)))) return false;
  // Both repeats must win within an independent held-out family. With no
  // losses, six winning families give a one-sided paired sign-test p <= 1/64.
  const families = new Set(pairs.filter(p => p.heldOut && !p.chatControl && (objective !== 'tool-selection' || p.toolChoice) &&
    (objective !== 'layout' || p.name.startsWith('evidence placement / '))).map(p => p.name));
  if (objective === 'cost' && pairs.some(p => !p.baselineTokens || !p.candidateTokens || p.candidateTokens > p.baselineTokens * 1.05)) return false;
  const wins = [...families].filter(name => {
    const repeats = pairs.filter(p => p.heldOut && p.name === name);
    return repeats.length === 2 && repeats.every(p => p.candidate.every(Boolean) &&
      (objective === 'tool-selection' ? !p.baseline[0] : objective !== 'cost' ? !p.baseline.every(Boolean) : p.candidateTokens! <= p.baselineTokens! * 0.8));
  });
  return wins.length >= 6;
}
