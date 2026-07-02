/**
 * Core workflow type definitions shared across the orchestrator.
 * All stage execution, DAG traversal, and context passing is typed here.
 */

/** Unique identifier for a workflow run */
export type WorkflowId = string;

/** Unique identifier for a DAG node (stage) */
export type NodeId = string;

/** Unique identifier for a correlation trace */
export type TraceId = string;

/** All possible states a DAG node can be in during execution */
export enum NodeState {
  PENDING = 'PENDING',
  WAITING_ENTRY_GATE = 'WAITING_ENTRY_GATE',
  RUNNING = 'RUNNING',
  WAITING_APPROVAL = 'WAITING_APPROVAL',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  RETRYING = 'RETRYING',
  ROLLED_BACK = 'ROLLED_BACK',
  SKIPPED = 'SKIPPED',
  SAFE_STOPPED = 'SAFE_STOPPED',
}

/** Which scenario type is being orchestrated */
export enum ScenarioType {
  GREENFIELD = 'GREENFIELD',
  BROWNFIELD = 'BROWNFIELD',
  AMBIGUOUS = 'AMBIGUOUS',
}

/** SDLC stage identifiers — maps directly to assessment requirements */
export enum StageId {
  REQUIREMENTS = 'REQUIREMENTS',
  RISK_ASSESSMENT = 'RISK_ASSESSMENT',
  ARCHITECTURE = 'ARCHITECTURE',
  CODEBASE_SCAN = 'CODEBASE_SCAN',
  IMPLEMENTATION = 'IMPLEMENTATION',
  TESTING = 'TESTING',
  DOCUMENTATION = 'DOCUMENTATION',
  RELEASE_READINESS = 'RELEASE_READINESS',
}

/** Priority of a human approval checkpoint */
export enum ApprovalPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

/** Result of a human approval gate */
export enum ApprovalDecision {
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  DEFERRED = 'DEFERRED',
}

/** Outcome of a workflow run */
export enum WorkflowOutcome {
  SUCCESS = 'SUCCESS',
  PARTIAL_SUCCESS = 'PARTIAL_SUCCESS',
  FAILED = 'FAILED',
  SAFE_STOPPED = 'SAFE_STOPPED',
  ROLLED_BACK = 'ROLLED_BACK',
}

/** Payload handed to a stage when it begins execution */
export interface StageInput {
  readonly workflowId: WorkflowId;
  readonly traceId: TraceId;
  readonly scenarioType: ScenarioType;
  readonly requirement: string;
  /**
   * Root directory for all generated project output.
   * Format: generated/<workflowId>/
   * All agent-generated files (source, tests, docs) are written here —
   * never mixed with the orchestrator's own code.
   */
  readonly outputDir: string;
  /** Accumulated context from all previously completed stages */
  readonly priorContext: Record<string, unknown>;
}

/** Typed output every stage must produce */
export interface StageOutput {
  readonly stageId: StageId;
  readonly success: boolean;
  readonly artifacts: StageArtifact[];
  readonly decisions: DecisionRecord[];
  readonly summary: string;
  readonly executionMs: number;
}

/** A concrete artifact produced by a stage (e.g. a code file, a design doc) */
export interface StageArtifact {
  readonly type: ArtifactType;
  readonly name: string;
  readonly content: string;
  readonly filePath?: string;
}

export enum ArtifactType {
  CODE_FILE = 'CODE_FILE',
  TEST_FILE = 'TEST_FILE',
  SCHEMA = 'SCHEMA',
  DOCUMENTATION = 'DOCUMENTATION',
  ARCHITECTURE_DIAGRAM = 'ARCHITECTURE_DIAGRAM',
  RISK_REPORT = 'RISK_REPORT',
  RELEASE_CHECKLIST = 'RELEASE_CHECKLIST',
}

/** Every significant decision an agent makes must be recorded with rationale */
export interface DecisionRecord {
  readonly id: string;
  readonly stageId: StageId;
  readonly timestamp: string;
  readonly description: string;
  readonly rationale: string;
  readonly alternatives: string[];
  readonly tradeOffs: string[];
}

/** Metrics collected per stage and rolled up for the entire workflow */
export interface StageMetrics {
  readonly nodeId: NodeId;
  readonly stageId: StageId;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly executionMs: number;
  readonly retryCount: number;
  readonly wasRolledBack: boolean;
  readonly outcome: 'success' | 'failure' | 'rollback' | 'skipped';
}

/** Final summary emitted at the end of a workflow run */
export interface WorkflowResult {
  readonly workflowId: WorkflowId;
  readonly scenarioType: ScenarioType;
  readonly outcome: WorkflowOutcome;
  readonly stageResults: Map<StageId, StageOutput>;
  readonly metrics: WorkflowMetricsSummary;
  readonly auditLogPath: string;
  /** Root directory containing all agent-generated output for this run */
  readonly outputDir: string;
}

/** Aggregated reliability metrics across the entire workflow */
export interface WorkflowMetricsSummary {
  readonly totalStages: number;
  readonly successfulStages: number;
  readonly failedStages: number;
  readonly rolledBackStages: number;
  readonly successRate: number;
  readonly totalRetries: number;
  readonly totalExecutionMs: number;
  readonly mttrMs: number | null;
}
