import path from 'node:path';
import { DEFAULT_FORMAL_TOOLSETS, FORMAL_TOOLSET_IDS, type SubagentAssignment, type ToolsetId } from '@accomplish/shared';

function strings(value: unknown, limit: number, width: number): string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > limit || value.some(item => typeof item !== 'string'
      || !item.trim() || item.length > width || item.includes('\0'))) throw new Error('Invalid assignment input list.');
  return [...new Set(value.map(item => item.trim()))];
}

export function normalizeAssignment(value: unknown): SubagentAssignment | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid subagent assignment.');
  const raw = value as Record<string, unknown>;
  if (!['simple', 'independent', 'dependent'].includes(String(raw.shape))) throw new Error('Classify the assignment as simple, independent, or dependent.');
  if (raw.specialistRole !== undefined && (typeof raw.specialistRole !== 'string' || raw.specialistRole.length > 150)) throw new Error('Invalid specialist role.');
  const tools = strings(raw.requiredToolsets, FORMAL_TOOLSET_IDS.length, 32);
  if (tools?.some(tool => !FORMAL_TOOLSET_IDS.includes(tool as ToolsetId))) throw new Error('Unknown required toolset.');
  return { shape: raw.shape as SubagentAssignment['shape'], specialistRole: (raw.specialistRole as string | undefined)?.trim(),
    requiredToolsets: tools as ToolsetId[] | undefined, attachments: strings(raw.attachments, 20, 1024), contextRunIds: strings(raw.contextRunIds, 32, 128) };
}

export function directAssignmentReason(assignment: SubagentAssignment | undefined, dependencies: string[] | undefined,
  remaining: number | undefined, stopped: boolean): string | undefined {
  if (!assignment) return;
  if (stopped) return 'This parent task has stopped. No helper was started.';
  if (assignment.shape === 'simple') return 'Complete this single-step task in the parent. A child would duplicate its setup and context.';
  if (assignment.shape === 'dependent' && !dependencies?.length) return 'Continue in the parent until the prerequisite is available, or name its sibling run.';
  if (remaining !== undefined && remaining <= 0) return 'There are no unreserved tokens available in the parent Build allowance.';
}

export function assignedAttachments(assignment: SubagentAssignment | undefined, allowed: string[] | undefined, cwd: string | undefined): string[] | undefined {
  if (!assignment) return allowed;
  const result: string[] = [];
  function key(file: string) {
    if (!path.isAbsolute(file) && !cwd) return file;
    if (file.split(/[\\/]/).includes('..')) throw new Error('Use the exact authorized attachment path.');
    const absolute = path.resolve(cwd || path.dirname(file), file);
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  }
  const authorized = new Map((allowed || []).map(file => [key(file), file]));
  for (const input of assignment.attachments ?? []) {
    const existing = authorized.get(key(input));
    if (!existing) throw new Error('The parent did not authorize this attachment: ' + input);
    if (!result.includes(existing)) result.push(existing);
  }
  return result;
}

export function assignmentContextIds(assignment?: SubagentAssignment, dependencies?: string[]): string[] | undefined {
  return assignment ? [...new Set([...(assignment.contextRunIds ?? []), ...(dependencies ?? [])])] : undefined;
}

const capabilitiesById = new Map(DEFAULT_FORMAL_TOOLSETS.map(set => [set.id, set.capabilityNames]));

export function coversToolsets(available: readonly ToolsetId[], required: readonly ToolsetId[]): boolean {
  const capabilities = new Set(available.flatMap(id => capabilitiesById.get(id) ?? []));
  return required.every(id => {
    const names = capabilitiesById.get(id);
    return !!names?.length && names.every(name => capabilities.has(name));
  });
}

type Candidate = { id: string; roleName?: string; name: string; description?: string; tools: readonly ToolsetId[] };

export function rankSpecialists(assignment: SubagentAssignment, task: string, candidates: Candidate[], parentId: string): { id?: string; reason: string } {
  const required = assignment.requiredToolsets ?? [];
  const eligible = candidates.filter(candidate => coversToolsets(candidate.tools, required));
  if (!eligible.length) return { reason: required.length ? 'No allowed target has every required toolset: ' + required.join(', ') : 'No allowed targets.' };
  const words = (value: string) => new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(word => word.length > 2) ?? []);
  const requested = words(assignment.specialistRole || task);
  const score = (candidate: Candidate) => {
    const role = (candidate.roleName || '').toLowerCase();
    const roleWords = words(role);
    const profileWords = words(candidate.name + ' ' + (candidate.description || ''));
    let fit = assignment.specialistRole && role === assignment.specialistRole.toLowerCase() ? 100 : 0;
    for (const word of requested) fit += roleWords.has(word) ? 4 : profileWords.has(word) ? 1 : 0;
    return fit;
  };
  const ranked = eligible.map(candidate => ({ id: candidate.id, score: score(candidate) }))
    .sort((a, b) => b.score - a.score || Number(b.id === parentId) - Number(a.id === parentId) || a.id.localeCompare(b.id));
  const equal = ranked.filter(item => item.score === ranked[0].score);
  return { id: ranked[0].id, reason: (required.length ? 'Required tools: ' + required.join(', ') + '. ' : '')
    + (equal.length > 1 ? 'Equal fit: ' + equal.map(item => item.id).join(', ') + '. Preferred parent, then stable agent ID.' :
      'Best eligible role/profile match: ' + ranked[0].id + '.') };
}

export function measureSpecialistRouting() {
  const allowed:Candidate[] = [
    {id:'manager',name:'Manager',roleName:'Coordinator',tools:['chat_safe']},
    {id:'analyst',name:'Alex',roleName:'Data analyst',tools:['coding']},
    {id:'editor',name:'Erin',roleName:'Editor',tools:['coding','chat_safe']},
    {id:'researcher',name:'Rae',roleName:'Research analyst',tools:['research']},
  ];
  const cases:Array<[string,ToolsetId[],string|undefined]> = [
    ['Data analyst',['coding'],'analyst'],['Editor',['coding'],'editor'],['Research analyst',['research'],'researcher'],
    ['Coordinator',['chat_safe'],'manager'],['Operator',['desktop_full'],undefined],
  ];
  let correct=0, fallbackCorrect=0, forbidden=0, fallbackForbidden=0;
  for (const [specialistRole,requiredToolsets,expected] of cases) {
    const result=rankSpecialists({shape:'independent',specialistRole,requiredToolsets},specialistRole,allowed,'manager');
    const chosen=allowed.find(agent=>agent.id===result.id);
    correct+=Number(result.id===expected); fallbackCorrect+=Number(allowed[0].id===expected);
    if (chosen && !coversToolsets(chosen.tools, requiredToolsets)) forbidden++;
    if (!coversToolsets(allowed[0].tools, requiredToolsets)) fallbackForbidden++;
  }
  return {cases:cases.length,correct,fallbackCorrect,forbidden,fallbackForbidden};
}
