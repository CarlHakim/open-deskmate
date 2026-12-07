import { createHash } from 'node:crypto';
import type { SubagentRunRecord, TaskMessage } from '@accomplish/shared';

export function subagentReportPage(run:SubagentRunRecord,messages:TaskMessage[],offset:unknown,limit:unknown=2000,expectedDigest?:unknown) {
  if (offset !== 'tail' && !(typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0)) throw new Error('Use a zero-based report offset or tail.');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 4096) throw new Error('Choose a page of 1 to 4096 characters.');
  const since = Date.parse(run.lastResumedAt || run.createdAt);
  let full:TaskMessage|undefined;
  for (let i=messages.length-1;i>=0;i--) {
    const message = messages[i];
    if (message.type === 'assistant' && Date.parse(message.timestamp) >= since && message.content.trim()) { full=message; break; }
  }
  const report = full?.content || run.finalReport || run.resultBundle?.partialReport || '';
  const digest = createHash('sha256').update(report).digest('hex');
  if (expectedDigest !== undefined && expectedDigest !== digest) throw new Error('The report changed. Read the current report again.');
  const start = offset === 'tail' ? Math.max(0,report.length-limit) : Math.min(offset as number,report.length);
  const end = Math.min(report.length,start+limit);
  return {runId:run.runId,start,end,length:report.length,digest,source:full ? 'transcript' : 'retained report',text:report.slice(start,end)};
}
