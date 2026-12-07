import { expect,it } from 'vitest';
import type { SubagentRunRecord, TaskMessage } from '@accomplish/shared';
import { subagentReportPage } from '@main/services/subagents/subagent-report-page';
it('reads the tail past the relay cap, keeps the page bounded, and detects a replaced report', () => {
  const run = {runId:'child',lastResumedAt:'2026-03-02',finalReport:'Clipped first lines'} as SubagentRunRecord;
  const messages = [{type:'assistant',content:'x'.repeat(65000)+'last evidence',timestamp:'2026-03-03'}] as TaskMessage[];
  const page = subagentReportPage(run,messages,'tail',13);
  expect(page.text).toBe('last evidence');
  expect(page.start).toBe(65000);
  expect(subagentReportPage(run,messages,0,3,page.digest).text).toBe('xxx');
  messages[0].content='Updated answer';
  expect(()=>subagentReportPage(run,messages,0,3,page.digest)).toThrow('changed');
  expect(()=>subagentReportPage(run,messages,0,10000)).toThrow('4096');
  messages[0].timestamp='2025-01-01';
  expect(subagentReportPage(run,messages,0,512).text).toBe(run.finalReport);
});
