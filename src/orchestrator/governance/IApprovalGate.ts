/**
 * IApprovalGate: contract for human approval checkpoints.
 *
 * Keeping this as an interface (DIP) means:
 * - Production uses CliApprovalGate (interactive terminal)
 * - Tests use MockApprovalGate (auto-approve/reject without blocking)
 * - Future implementations can use Slack, email, or a web UI
 * without changing any orchestrator code.
 */

import { NodeId, StageId, ApprovalPriority, ApprovalDecision } from '../../shared/types/WorkflowTypes';

export interface ApprovalRequest {
  readonly nodeId: NodeId;
  readonly stageId: StageId;
  readonly priority: ApprovalPriority;
  readonly description: string;
  /** Full context snapshot — shown to the reviewer so they have all the facts */
  readonly context: Record<string, unknown>;
  /** Human-readable summary of prior stage outputs — shown in the approval modal */
  readonly contextSummary?: string;
}

export interface ApprovalResponse {
  readonly decision: ApprovalDecision;
  readonly decidedBy: string;
  readonly decidedAt: string;
  /** Optional comment explaining the decision */
  readonly comment?: string;
}

export interface IApprovalGate {
  /**
   * Presents the approval request to a human and returns their decision.
   * Must be async — CLI implementations await stdin, future impls await webhooks.
   */
  requestApproval(request: ApprovalRequest): Promise<ApprovalResponse>;
}
