import { createHash } from 'node:crypto';
import path from 'node:path';
import { deliverableFamily } from './playbook-route';
import type { HarnessPlaybookDraft, UserSkillAutomationDraftRecord, Task } from '@accomplish/shared';

const operations = [
  [/\b(inspect|locate|search|inventory|read)\b/i, 'Locate the required inputs and inspect their current contents.'],
  [/\b(extract|filter|select|parse)\b/i, 'Select the records that satisfy the requested criteria.'],
  [/\b(edit|patch|modify|update)\b/i, 'Apply the requested change to the selected inputs.'],
  [/\b(create|generate|write|export)\b/i, 'Write each required output to the approved path and format.'],
  [/\b(compare|reconcile|cross-check)\b/i, 'Compare the outputs against their sources and resolve discrepancies.'],
  [/\b(test|validate|verify|assert|check)\b/i, 'Run the relevant checks and retain evidence for each required output.'],
  [/\b(review|summarize|report)\b/i, 'Report the verified results and identify any unfinished requirement.'],
] as const;

/** Export only known operations. No name, filename, free text, transcript, or fixture crosses this boundary. */
export function sanitizePastPlaybook(draft: UserSkillAutomationDraftRecord, task: Pick<Task, 'id' | 'agentId' | 'workingDirectory' | 'privacyMode' | 'status'> | undefined,
  workspace: string, agentId: string): HarnessPlaybookDraft | undefined {
  if (!task || draft.taskId !== task.id || draft.status !== 'staged' || !draft.evaluation.reusable || task.status !== 'completed' ||
      task.privacyMode === 'incognito' || (task.agentId || 'main') !== agentId || (draft.agentId || 'main') !== agentId ||
      !task.workingDirectory || path.relative(workspace, task.workingDirectory)) return;
  const steps = new Set<string>();
  const lines = draft.draft.skillMd.slice(0, 32000).split(/\r?\n/);
  for (const line of lines) {
    if (!/^\s*(?:[-*]|\d+[.)])\s+/.test(line)) continue;
    for (const [pattern, instruction] of operations) if (pattern.test(line)) steps.add(instruction);
  }
  if (steps.size < 2) return;
  const instructions = [...steps].map((step, index) => (index + 1) + '. ' + step).join('\n');
  return { digest: createHash('sha256').update(JSON.stringify([draft.id, instructions])).digest('hex'),
    date: /^\d{4}-\d{2}-\d{2}/.exec(draft.createdAt)?.[0] ?? '', instructions };
}

export async function listPastPlaybooks(workspace: string, agentId: string): Promise<HarnessPlaybookDraft[]> {
  const { listStagedUserSkillAutomationDrafts } = await import('../skill-workflow-generator');
  const { getTask } = await import('../../store/taskHistory');
  return listStagedUserSkillAutomationDrafts({ agentId }).flatMap(draft => {
    const task = getTask(draft.taskId, agentId);
    const result = sanitizePastPlaybook(draft, task, workspace, agentId);
    return result ? [{ ...result, family:deliverableFamily(task?.buildDeliverables) }] : [];
  }).slice(0, 20);
}
