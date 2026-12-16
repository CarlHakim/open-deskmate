import type { BuildDeliverableCheck } from '@accomplish/shared';

export default function DeliveryRequirements({ check }: { check: BuildDeliverableCheck }) {
  return <details>
    <summary className="cursor-pointer break-words">{check.passed ? 'Passed' : 'Unfinished'} · {check.path}{!check.passed && ' — ' + check.detail}</summary>
    <ul className="ml-4 list-disc">
      {check.requirements?.map(item => <li key={item.name}>{item.name} · {item.verdict}{item.verdict === 'failed' && ' — ' + item.detail}</li>)}
      {check.qualityChecks?.filter(item => !check.requirements?.some(rule => rule.name === 'Project check · ' + item.kind))
        .map(item => <li key={item.kind}>{item.kind} · {item.verdict ?? (item.passed ? 'passed' : 'failed')} — {item.detail}</li>)}
    </ul>
  </details>;
}
