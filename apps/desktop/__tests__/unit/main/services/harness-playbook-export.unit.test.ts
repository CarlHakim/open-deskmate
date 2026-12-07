import { expect, it } from 'vitest';
import path from 'node:path';
import type { UserSkillAutomationDraftRecord, Task } from '@accomplish/shared';
import { sanitizePastPlaybook } from '@main/services/harness-lab/playbook-export';

it('transfers reusable operations only from a reviewable normal task in this workspace', () => {
  const workspace = path.resolve('test-workspace');
  const input = {
    id: 'draft', taskId: 'task', agentId: 'desk', status: 'staged', mode: 'approval', createdAt: '2026-01-02T10:00:00Z',
    draft: { skillId: 'private-id', name: 'Private client', skillMd: '- Read customer-private.csv\n- Verify the private value SECRET.' },
    evaluation: { reusable: true, reasons: [], blockers: [], confidence: 1, confidenceLabel: 'high' },
  } satisfies UserSkillAutomationDraftRecord;
  const task = { id: 'task', agentId: 'desk', workingDirectory: workspace, status: 'completed' } as const;
  const exported = sanitizePastPlaybook(input, task, workspace, 'desk');
  expect(exported?.instructions).toMatch(/Locate the required inputs[\s\S]*checks/);
  expect(JSON.stringify(exported)).not.toMatch(/private|SECRET/i);
  for (const invalid of [{ ...task, privacyMode: 'incognito' }, { ...task, workingDirectory: path.join(workspace, 'other') },
    { ...task, agentId: 'other' }] as Array<typeof task & { privacyMode?: Task['privacyMode'] }>) {
    expect(sanitizePastPlaybook(input, invalid, workspace, 'desk')).toBeUndefined();
  }
});
