/**
 * OrchestratorEventBus: typed EventEmitter for orchestrator lifecycle events.
 *
 * DagExecutor, AuditLogger, and OrchestratorEngine emit events here.
 * DashboardServer subscribes and forwards them to SSE clients.
 *
 * Using a dedicated bus keeps orchestrator components decoupled from the HTTP
 * transport layer — they emit domain events; the dashboard decides how to present them.
 */

import { EventEmitter } from 'events';
import { NodeId, NodeState, StageId } from '../shared/types/WorkflowTypes';
import { ApprovalRequest } from '../orchestrator/governance/IApprovalGate';

// ─── Event payload types ────────────────────────────────────────────────────

export interface DagStructureEvent {
  readonly type: 'dag:structure';
  readonly nodes: DagNodeInfo[];
  readonly edges: DagEdgeInfo[];
  readonly scenarioType: string;
  readonly requirement: string;
  readonly workflowId: string;
}

export interface NodeStateChangeEvent {
  readonly type: 'node:stateChange';
  readonly nodeId: NodeId;
  readonly stageId: StageId;
  readonly label: string;
  readonly state: NodeState;
  readonly retryCount: number;
  readonly executionMs?: number;
  readonly error?: string;
  readonly timestamp: string;
}

export interface ApprovalRequestedEvent {
  readonly type: 'approval:requested';
  readonly nodeId: NodeId;
  readonly stageId: StageId;
  readonly priority: string;
  readonly description: string;
  readonly approvalId: string;
  /** Relevant stage output to show the engineer before they approve */
  readonly contextSummary?: string;
}

export interface ApprovalResolvedEvent {
  readonly type: 'approval:resolved';
  readonly approvalId: string;
  readonly decision: 'APPROVED' | 'REJECTED' | 'DEFERRED';
  readonly comment?: string;
}

export interface AuditEntryEvent {
  readonly type: 'audit:entry';
  readonly eventType: string;
  readonly metadata: Record<string, unknown>;
  readonly timestamp: string;
}

export interface MetricsUpdateEvent {
  readonly type: 'metrics:update';
  readonly successRate: number;
  readonly totalRetries: number;
  readonly totalExecutionMs: number;
  readonly completedStages: number;
  readonly totalStages: number;
  readonly failedStages: number;
}

export interface WorkflowCompleteEvent {
  readonly type: 'workflow:complete';
  readonly outcome: string;
  readonly metrics: MetricsUpdateEvent;
  readonly auditLogPath: string;
}

export interface DagNodeInfo {
  readonly id: NodeId;
  readonly stageId: StageId;
  readonly label: string;
  readonly requiresApproval: boolean;
  readonly approvalPriority?: string;
}

export interface DagEdgeInfo {
  readonly from: NodeId;
  readonly to: NodeId;
  readonly label?: string;
}

export type OrchestratorEvent =
  | DagStructureEvent
  | NodeStateChangeEvent
  | ApprovalRequestedEvent
  | ApprovalResolvedEvent
  | AuditEntryEvent
  | MetricsUpdateEvent
  | WorkflowCompleteEvent;

// ─── Bus ────────────────────────────────────────────────────────────────────

export class OrchestratorEventBus extends EventEmitter {
  /** Emit a typed orchestrator event */
  public emit(event: 'orchestrator:event', payload: OrchestratorEvent): boolean {
    return super.emit('orchestrator:event', payload);
  }

  /** Subscribe to all orchestrator events */
  public onEvent(listener: (payload: OrchestratorEvent) => void): this {
    return this.on('orchestrator:event', listener);
  }

  /** Convenience: publish any event payload */
  public publish(payload: OrchestratorEvent): void {
    this.emit('orchestrator:event', payload);
  }
}
