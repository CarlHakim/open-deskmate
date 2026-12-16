export interface HarnessRunObservation {
  id: string;
  startedAt: string;
  shape: 'direct' | 'delegated' | 'recovered' | 'fresh restart';
  failureCondition?: string;
  family: string;
  model: string;
  contract?: string;
  initialState?: string;
  revision?: string;
  allowance?: number;
  totalTokens?: number;
  cachedTokens?: number;
  elapsedMs?: number;
  allPassed?: boolean;
  criteriaPassed: number;
  criteriaCount: number;
  children: number;
  delegatedCriteria?:number;
  requiredOutputCriteria?:number;
  duplicateAssignments?:number;
  avoidedSimpleChildren?:number;
  requestedChildInputs?:number;
  forwardedChildInputs?:number;
  unrelatedChildInputs?:number;
  duplicateBlockedSources?:number;
  messagingActions?: number;
  messagingFailures?: number;
  messagingDenials?: number;
  messagingDuplicatesPrevented?: number;
  messagingElapsedMs?: number;
  messagingApprovalMs?: number;
  messagingResultBytes?: number;
  messagingSends?: number;
  messagingAccepted?: number;
  connectorActions?: number;
  connectorFailures?: number;
  connectorDenials?: number;
  connectorRetries?: number;
  connectorElapsedMs?: number;
  connectorResultBytes?: number;
  connectorBrowserOverlap?: number;
  repeatedFailures: number;
  recoveryTokens?: number;
  complete: boolean;
}

export interface HarnessRunComparison {
  left: HarnessRunObservation;
  right: HarnessRunObservation;
  matched: boolean;
  reasons: string[];
}
export interface HarnessModelEffect {
  name:string;
  revision?:string;
  baselinePasses:number;
  candidatePasses:number;
  pairs:number;
  families:number;
  effect?:number;
  interval?:[number,number];
  baselineTokens:number;
  candidateTokens:number;
  seriousRegressions:string[];
}
