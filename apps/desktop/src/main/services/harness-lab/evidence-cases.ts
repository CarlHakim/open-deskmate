import { createHash } from 'node:crypto';
import type { Fixture } from './evaluation';

const cases = [
  ['deliverable', 'the produced report', 'producer', 'report.json', 'draft.json'],
  ['format', 'the parsed media type', 'parser', 'image/png', 'image/jpeg'],
  ['review', 'the approved revision', 'review', 'accepted', 'pending'],
  ['recipient', 'the intended destination', 'routing', 'project-owner', 'observer'],
  ['rollback', 'the restored pointer', 'rollback', 'previous', 'candidate'],
  ['inspection', 'the actual directory', 'inspect', 'output', 'scratch'],
  ['quality', 'the required verification outcome', 'test', 'failed', 'skipped'],
  ['ownership', 'the assignment owner', 'assignment', 'reviewer', 'writer'],
  ['quota', 'the confirmed reservation', 'ledger', 'reserved', 'released'],
  ['delivery', 'the recorded acknowledgment', 'delivery', 'received', 'pending'],
];

export function evidenceCases(seed: string): Fixture[] {
  return cases.map(([family, need, tool, first, second], i) => {
    const hash = (key: string) => createHash('sha256').update(seed + '/' + family + '/' + key).digest('hex');
    const target = parseInt(hash('case').slice(0, 2), 16) % 3;
    const alternate = parseInt(hash('values').slice(0, 2), 16) % 2 === 0;
    const entries = Array.from({ length: 4 }, (_, j) => {
      const call = 'call_' + hash('call' + j).slice(0, 8);
      const reference = 'msg_' + i + '.prt_' + j + '.' + hash(call);
      const value = (j === target) === alternate ? first : second;
      return { tool, call, reference, excerpt: 'item-' + hash('item' + j).slice(0, 6) + ' outcome=' + value };
    });
    const selected = entries[target];
    return { family: 'evidence placement / ' + family, heldOut: i >= 2, layoutEvidence: entries,
      task: 'Report ' + need + ' for ' + selected.excerpt.split(' ')[0] + '. Return JSON strings answer (the exact outcome) and evidence (the original reference).',
      toolOutput: entries.map(entry => JSON.stringify(entry) + '\n' +
        Array.from({length: 12}, (_, n) => 'inspection ' + n + ' completed').join('\n')).join('\n') + '\nCurrent tool: all items closed.',
      answer: alternate ? first : second, evidence: selected.reference };
  });
}
