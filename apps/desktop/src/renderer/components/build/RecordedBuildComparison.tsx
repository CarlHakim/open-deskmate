import { useState } from 'react';
import type { HarnessLabScope, HarnessLabCommand, HarnessLabView } from '@accomplish/shared';
import { getAccomplish } from '../../lib/accomplish';

export function RecordedBuildComparison({agentId,relativePath}: HarnessLabScope) {
  const [view,setView] = useState<HarnessLabView>();
  const [left,setLeft] = useState('');
  const [right,setRight] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  async function send(command: HarnessLabCommand) {
    setBusy(true); setError('');
    try { setView(await getAccomplish().harnessLab({agentId,relativePath},command)); }
    catch(e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const result = view?.runComparison;
  return <details onToggle={event => { if (event.currentTarget.open && !view && !busy) void send({action:'listRecorded'}); }}>
    <summary>Compare recorded Builds</summary>
    <div className="space-y-2 py-2">
      {error && <p role="alert">{error}</p>}
      {view && <label className="flex items-center gap-2"><input type="checkbox" checked={!!view.recordingBuilds} disabled={busy}
        onChange={event => void send({action:'recordBuilds',enabled:event.target.checked})} />Record future Build metrics locally</label>}
      <p className="text-muted-foreground">Compare single-agent, delegated, and recovered work. Collection starts with your next Build and uses zero model tokens.</p>
      {view?.specialistRouting && <details><summary>Specialist selection on labelled assignments</summary>
        <p>Correct first choices: {view.specialistRouting.correct}/{view.specialistRouting.cases} by role and tools, {view.specialistRouting.fallbackCorrect}/{view.specialistRouting.cases} using the default target.
          {' '}Selections without the required tools: {view.specialistRouting.forbidden} and {view.specialistRouting.fallbackForbidden}.</p></details>}
      {view?.recordedRuns?.length ? <>
        {(['First run','Second run'] as const).map((label,i) => <label className="block" key={label}>{label}
          <select className="w-full rounded border bg-background p-1" value={i ? right : left} onChange={e => (i ? setRight : setLeft)(e.target.value)}>
            <option value="">Select a recorded run</option>{view.recordedRuns!.map(row => <option key={row.id} value={row.id}>
              {new Date(row.startedAt).toLocaleString()} · {row.shape} · {row.family}
            </option>)}
          </select></label>)}
        <button type="button" className="rounded border px-2 py-1" disabled={busy || !left || !right || left === right} onClick={() => void send({action:'compareRecorded',left,right})}>Compare runs</button>
      </> : view && <p>No recorded Builds in this workspace yet.</p>}
      {result && result.left.id === left && result.right.id === right && <div>
        <b>{result.matched ? 'Matched runs · observational comparison' : 'Unmatched runs'}</b>
        {result.reasons.map(reason => <p key={reason}>{reason}</p>)}
        <table className="w-full"><thead><tr><th>Measure</th><th>First</th><th>Second</th></tr></thead>
          <tbody>{(['shape','allowance','criteriaPassed','criteriaCount','allPassed','totalTokens','cachedTokens','elapsedMs','children','repeatedFailures','recoveryTokens','delegatedCriteria','requiredOutputCriteria','duplicateAssignments','avoidedSimpleChildren','requestedChildInputs','forwardedChildInputs','unrelatedChildInputs','duplicateBlockedSources','messagingActions','messagingFailures','messagingDenials','messagingDuplicatesPrevented','messagingElapsedMs','messagingApprovalMs','messagingResultBytes','messagingSends','messagingAccepted','connectorActions','connectorFailures','connectorDenials','connectorRetries','connectorElapsedMs','connectorResultBytes','connectorBrowserOverlap'] as const).map((field,i) =>
            <tr key={field}><td>{['Strategy','Starting allowance','Passed criteria','Total criteria','All passed','Total tokens incl. helpers','Cached input','Elapsed ms','Helpers','Repeated failures','Tokens after recovery','Required outputs assigned','Required outputs','Identical child assignments','Simple spawns avoided','Requested child attachments','Requested attachments supplied','Unrequested attachments','Repeated blocked sources','Messaging actions','Failed messaging actions','Denied messaging actions','Duplicates prevented','Messaging time (ms)','Approval time (ms)','Messaging result bytes','Send requests','Accepted sends','App actions','Failed app actions','Denied app actions','Retried reads','App action time (ms)','App result bytes','Browser visits to enabled apps'][i]}</td>
              <td>{String(result.left[field] ?? 'Unknown')}</td><td>{String(result.right[field] ?? 'Unknown')}</td></tr>)}</tbody>
        </table>
      </div>}
    </div>
  </details>;
}
