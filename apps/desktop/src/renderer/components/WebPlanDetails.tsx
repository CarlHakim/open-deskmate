import type { WebBuildReview } from '@shared/types/desk-web';

export function WebPlanDetails({ plan }: { plan: WebBuildReview }) {
  return (
    <section style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', display: 'grid', gap: 10, fontSize: 14 }}>
      <p>
        <strong>{plan.project}</strong> · {plan.agent} · {plan.model}
      </p>
      <p>Allowance · {plan.allowance}</p>
      {plan.unrestricted && (
        <p>
          <strong>This request can use unrestricted PC tools.</strong>
        </p>
      )}
      <details open>
        <summary>Original prompt</summary>
        <div style={{ maxHeight: '25vh', overflow: 'auto' }}>{plan.prompt}</div>
      </details>
      {plan.attachments.length > 0 && <p>Attached files · {plan.attachments.join(', ')}</p>}
      {!!plan.stagedFiles?.length && <p>Answer files in the project · {plan.stagedFiles.join(', ')}</p>}
      <p>
        <strong>Proposed change</strong>
        <br />
        {plan.change}
      </p>
      <p>
        <strong>Files to change</strong>
        <br />
        {plan.files.join('\n')}
      </p>
      <p>
        <strong>How to verify</strong>
        <br />
        {plan.check}
      </p>
      <small>
        Expires at {new Date(plan.expires).toLocaleTimeString()}. Approval starts this Build on the PC with the
        requesting device’s permissions and can spend model tokens.
      </small>
    </section>
  );
}
