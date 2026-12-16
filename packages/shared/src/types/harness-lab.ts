import type { HarnessRunObservation, HarnessRunComparison, HarnessModelEffect } from './harness-comparison';
export type HarnessCandidateKind = 'prompt' | 'settings' | 'source' | 'wording' | 'layout' | 'delegation';
export type HarnessLabCommand =
  | { action:'answerShown'; trialId:string; publication:string }
  | { action: 'prepareSeries'; maxTokens: number; maxGenerations: number; noGainLimit: number }
  | { action: 'runSeries' | 'resumeSeries' | 'cancelSeries'; seriesId: string }
  | { action: 'grantSeriesDeployment'; enabled: boolean }
  | { action: 'listRecorded' }
  | { action: 'prepareModelComparison'; trialId:string; tokenLimit:number }
  | { action: 'recordBuilds'; enabled: boolean }
  | { action: 'compareRecorded'; left: string; right: string }
  | { action: 'view' | 'enable' | 'disable' | 'listPlaybooks' | 'exportAudit' }
  | { action: 'prepare'; kind: HarnessCandidateKind; value: string; tokenLimit: number; playbookDigest?: string }
  | { action: 'run' | 'cancel' | 'replay' | 'useBaseline' | 'prepareRepeat' | 'resume'; trialId: string }
  | { action: 'resetBaseline' }
  | { action: 'activate'; trialId: string; digest: string; generation: number }
  | { action: 'rollback'; generation: number };

export interface HarnessLabScope {
  agentId: string;
  relativePath: string;
}

export interface HarnessPlaybookDraft { digest: string; date: string; instructions: string; family?: string }
export interface HarnessProposalEvidence {
  rubric: string[];
  files: string[];
  steps: string[];
  history: string[];
  omitted: number;
}
export interface HarnessProposal {
  origin?: 'observed Build failure' | 'development trial evidence' | 'independent exploration';
  references?: string[];
  surface: string;
  rationale: string;
  alternative: string;
  success: string;
  regression: string;
  evidence: HarnessProposalEvidence;
  recurringFailures?: Array<{ family: string; criterion: string; occurrences: number; examples: string[] }>;
}

export interface HarnessLabTrial {
  evaluatorStatus?: 'current' | 'previous release' | 'grader changed';
  liveAnswer?: {arm:'baseline'|'candidate'; family:string; text:string; publication:string};
  canResume?: boolean;
  runDeadline?: number;
  statistics?: HarnessStatistics;
  proposalMs?: number;
  resourcePlan?: { maxCalls: number; maxMinutes: number; estimatedTokens: number; armLimit: number };
  sentInstructions?: {baseline: string; candidate: string};
  rawEvidenceExpiresAt?: string;
  evidenceExpired?: boolean;
  canRetestOnModel?:boolean;
  comparedModelTrial?:string;
  modelComparison?:{ matched:boolean; reason:string; models:HarnessModelEffect[] };
  playbookRoute?: {family:string; capability:string};
  id: string;
  basisTrialId?: string;
  playbookDigest?: string;
  finishedAt?: string;
  evidenceDigest?: string;
  repeatOf?: string;
  repeatComparison?: { pairs: number; baselineChanged: number; candidateChanged: number };
  outcome?: 'task-failure' | 'policy-block' | 'optional-skip' | 'invalid-grader' | 'infrastructure-failure' | 'timeout' | 'completed';
  attemptedPairs?: number;
  finishedPairs?: number;
  invalidPairs?: number;
  variance?: { baseline: number; candidate: number; families: number };
  proposal?: HarnessProposal;
  series?: { root: string; generation: number; maxGenerations: number; maxTokens: number; noGainLimit: number };
  productGates?: { digest: string; checks: { name: string; passed: boolean; detail: string }[] };
  interaction?: { arms: Array<{ name: string; criteria: number; tasks: number }>; criteriaDelta: number; tasksDelta: number };
  solverEndpoint?: string;
  replayed?: boolean;
  toolChoices?: { scored: number; baselineCorrect: number; candidateCorrect: number; baselineDescriptionBytes: number; candidateDescriptionBytes: number };
  baselineTokens: number;
  baselinePromptTokens?: number;
  candidatePromptTokens?: number;
  candidateTokens: number;
  baselineMs: number;
  candidateMs: number;
  kind: HarnessCandidateKind;
  value: string;
  baselineValue: string;
  workspaceEligible?: boolean;
  hypothesis: string;
  model: string;
  digest: string;
  state: 'prepared' | 'running' | 'qualified' | 'observed' | 'inconclusive' | 'interrupted';
  detail: string;
  createdAt: string;
  tokenLimit: number;
  tokensUsed: number;
  tokensReserved: number;
  completedPairs: number;
  baselineTasks: number;
  candidateTasks: number;
  baselineCriteria: number;
  candidateCriteria: number;
  criteriaCount: number;
  plannedPairs: number;
  generation: number;
  observations: Array<{ name: string; baseline: string; candidate: string; missed?: string[]; workspaceChanges?: string[]; manifests?: string[]; toolSteps?: string[] }>;
}

export interface HarnessLabView {
  automation?: HarnessExperimentSeries;
  discovery?: Array<{ title: string; origin: NonNullable<HarnessProposal['origin']>; references: string[]; kind: HarnessCandidateKind; value: string }>;
  deploymentGranted?: boolean;
  consentExpiresAt?: string;
  specialistRouting?:{cases:number;correct:number;fallbackCorrect:number;forbidden:number;fallbackForbidden:number};
  skillSelection?: { cases:number; precisionAtTwo:number; recallAtTwo:number };
  auditExport?: string;
  recordingBuilds?: boolean;
  recordedRuns?: HarnessRunObservation[];
  runComparison?: HarnessRunComparison;
  playbooks?: HarnessPlaybookDraft[];
  enabled: boolean;
  sourceAvailable: boolean;
  sourceIssue?: string;
  liveIssue?: string;
  delegationIssue?: string;
  model: string;
  baseSource: string;
  suggestedSource: string;
  suggestedPrompt: string;
  defaultTokenLimit: number;
  minimumTokenLimit: number;
  sourceModule: string;
  trials: HarnessLabTrial[];
  activeDigest: string | null;
  generation: number;
  canRollback: boolean;
  rollout?: string;
  labBaselineId?: string;
  diagnosis?: string;
}
export interface HarnessExperimentSeries {
  id: string;
  state: 'prepared' | 'running' | 'paused' | 'finished' | 'cancelled';
  maxTokens: number;
  maxGenerations: number;
  noGainLimit: number;
  noGains: number;
  spent: number;
  reserved: number;
  reason: string;
  winner?: string;
  steps: Array<{ trialId: string; hypothesis: string; kind: HarnessCandidateKind; state: string; promoted?: boolean; applied?: boolean }>;
}
export interface HarnessArmCost {
  taskMetrics?: HarnessArmTaskMetrics;
  calls: number; tokens: number; missing: number; toolRetries: number;
  cached: number; cacheUnknown: number; p50Ms: number | null; p95Ms: number | null;
}
export interface HarnessArmTaskMetrics {
  attempts:number; verified:number; timedAnswers:number; firstAnswerMs:number|null; shownAnswers:number; firstVisibleMs:number|null; verifiedMs:number|null;
  tokensPerSuccess:number|null; missedOutputs:number; duplicateWrites:number; children:number; interrupted:number;
}
export interface HarnessFamilyResult {
  family: string; scored: number; mandatory: number; gains: number; losses: number; ties: number;
  gainedCriteria: number; lostCriteria: number; tiedCriteria: number;
  baseline: HarnessArmCost; candidate: HarnessArmCost;
}
export interface HarnessStatistics {
  taskMetrics?: {baseline:HarnessArmTaskMetrics; candidate:HarnessArmTaskMetrics};
  sealed: boolean; attemptedCriteria: number; families: HarnessFamilyResult[];
  confirmation?: { wins: number; losses: number; ties: number; pValue: number; lowerBound: number; winShare: number | null };
}
