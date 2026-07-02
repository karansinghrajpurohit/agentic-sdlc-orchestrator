/**
 * Internal DAG runtime types — distinct from config types so the executor
 * can mutate state without touching the immutable configuration contracts.
 */

import { NodeId, NodeState, StageId } from '../../shared/types/WorkflowTypes';
import { DagNodeConfig, EntryGate, ExitGate } from '../../shared/types/StageTypes';

/** A live DAG node — combines static config with mutable runtime state */
export interface DagNode {
  readonly config: DagNodeConfig;
  state: NodeState;
  /** ISO timestamp when execution started */
  startedAt?: string;
  /** ISO timestamp when execution completed (success or failure) */
  completedAt?: string;
  retryCount: number;
  lastError?: Error;
  output?: unknown;
  readonly entryGate?: EntryGate;
  readonly exitGate?: ExitGate;
}

/** Execution group: nodes at the same depth level that can run in parallel */
export interface ExecutionLevel {
  readonly level: number;
  readonly nodeIds: NodeId[];
  /** True when all nodes in this level have reached a terminal state */
  isComplete: boolean;
}

/** Summary of a completed DAG traversal */
export interface DagExecutionSummary {
  readonly totalNodes: number;
  readonly completed: NodeId[];
  readonly failed: NodeId[];
  readonly skipped: NodeId[];
  readonly rolledBack: NodeId[];
  readonly executionOrderByLevel: ExecutionLevel[];
}

/** Maps stage IDs to their resolved DAG node IDs */
export type StageNodeMap = Map<StageId, NodeId>;
