/**
 * Error hierarchy for the orchestrator.
 * Using typed errors allows catch blocks to make precise decisions
 * (retry vs rollback vs safe-stop) without inspecting message strings.
 */

import { NodeId, StageId } from '../types/WorkflowTypes';

/** Base error for all orchestrator failures */
export class OrchestratorError extends Error {
  public constructor(
    message: string,
    public readonly code: string,
    public readonly nodeId?: NodeId,
    public readonly stageId?: StageId,
  ) {
    super(message);
    this.name = 'OrchestratorError';
    // Maintains proper prototype chain in TypeScript
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Thrown when an entry or exit gate condition fails */
export class GateFailedError extends OrchestratorError {
  public constructor(
    nodeId: NodeId,
    stageId: StageId,
    public readonly gateType: 'entry' | 'exit',
    reason: string,
  ) {
    super(`${gateType} gate failed for stage ${stageId}: ${reason}`, 'GATE_FAILED', nodeId, stageId);
    this.name = 'GateFailedError';
  }
}

/** Thrown when a human rejects an approval checkpoint */
export class ApprovalDeniedError extends OrchestratorError {
  public constructor(nodeId: NodeId, stageId: StageId, reason: string) {
    super(`Approval denied for stage ${stageId}: ${reason}`, 'APPROVAL_DENIED', nodeId, stageId);
    this.name = 'ApprovalDeniedError';
  }
}

/** Thrown when a stage fails and has exhausted all retries */
export class StageExecutionError extends OrchestratorError {
  public constructor(
    nodeId: NodeId,
    stageId: StageId,
    public readonly retriesAttempted: number,
    cause: Error,
  ) {
    super(
      `Stage ${stageId} failed after ${retriesAttempted} retries: ${cause.message}`,
      'STAGE_EXECUTION_FAILED',
      nodeId,
      stageId,
    );
    this.name = 'StageExecutionError';
    // Error.cause is ES2022 — cast to any to avoid TS lib target mismatch
    (this as unknown as { cause: Error }).cause = cause;
  }
}

/** Thrown when the DAG contains a cycle, making execution impossible */
export class CyclicDependencyError extends OrchestratorError {
  public constructor(public readonly cycle: NodeId[]) {
    super(`Cyclic dependency detected: ${cycle.join(' → ')}`, 'CYCLIC_DEPENDENCY');
    this.name = 'CyclicDependencyError';
  }
}

/** Thrown when a policy guardrail blocks a stage from executing */
export class PolicyViolationError extends OrchestratorError {
  public constructor(nodeId: NodeId, stageId: StageId, policy: string, reason: string) {
    super(`Policy violation in stage ${stageId} [${policy}]: ${reason}`, 'POLICY_VIOLATION', nodeId, stageId);
    this.name = 'PolicyViolationError';
  }
}

/** Thrown when a safe-stop signal is received */
export class SafeStopError extends OrchestratorError {
  public constructor(reason: string) {
    super(`Safe stop triggered: ${reason}`, 'SAFE_STOP');
    this.name = 'SafeStopError';
  }
}

/** Thrown when the LLM agent returns malformed or unparseable output */
export class AgentOutputError extends OrchestratorError {
  public constructor(stageId: StageId, reason: string) {
    super(`Agent output invalid for stage ${stageId}: ${reason}`, 'AGENT_OUTPUT_INVALID', undefined, stageId);
    this.name = 'AgentOutputError';
  }
}
