/**
 * Type definitions for DAG node configuration and stage gate contracts.
 */

import { NodeId, StageId, ApprovalPriority } from './WorkflowTypes';

/** Full configuration of a single node in the workflow DAG */
export interface DagNodeConfig {
  readonly id: NodeId;
  readonly stageId: StageId;
  readonly label: string;
  /** IDs of nodes that must complete before this node can start */
  readonly dependencies: NodeId[];
  /** Whether this node requires human approval */
  readonly requiresApproval: boolean;
  readonly approvalPriority?: ApprovalPriority;
  /** Human-readable description of what this approval gate is for */
  readonly approvalDescription?: string;
  /**
   * When to request approval:
   * 'before' (default) — approve before stage runs (engineer approves the plan)
   * 'after'            — run stage first, then approve (engineer reviews the output)
   */
  readonly approvalPosition?: 'before' | 'after';
  /** Maximum retry attempts before triggering fallback */
  readonly maxRetries: number;
  /** Whether a failure here should trigger rollback of prior nodes */
  readonly rollbackOnFailure: boolean;
  /** Whether this node can run in parallel with its siblings */
  readonly canParallelize: boolean;
}

/** An edge in the DAG, connecting two nodes with an optional condition */
export interface DagEdge {
  readonly from: NodeId;
  readonly to: NodeId;
  /** Optional label explaining why this dependency exists */
  readonly label?: string;
}

/** Entry gate: conditions checked before a stage is allowed to start */
export interface EntryGate {
  readonly nodeId: NodeId;
  /** Returns null if gate passes, or an error message if it fails */
  check(priorOutputs: Map<NodeId, unknown>): string | null;
}

/** Exit gate: conditions checked before a stage output is accepted */
export interface ExitGate {
  readonly nodeId: NodeId;
  /** Returns null if output is acceptable, or an error message if not */
  check(output: unknown): string | null;
}

/** Snapshot of a node at a point in time — used for rollback */
export interface NodeSnapshot {
  readonly nodeId: NodeId;
  readonly stageId: StageId;
  readonly timestamp: string;
  readonly outputSnapshot: unknown;
  readonly filesWritten: string[];
}
