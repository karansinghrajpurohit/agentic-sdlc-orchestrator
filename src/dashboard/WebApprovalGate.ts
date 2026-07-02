/**
 * WebApprovalGate: IApprovalGate implementation for the browser dashboard.
 *
 * When the orchestrator hits an approval checkpoint:
 * 1. Emits 'approval:requested' on the event bus — dashboard shows a modal
 * 2. Suspends execution by awaiting a Promise
 * 3. DashboardServer calls resolve() when the engineer clicks Approve/Reject/Defer
 * 4. Emits 'approval:resolved' and resumes orchestration
 *
 * The engineer never touches the terminal — all approval interaction is in the browser.
 */

import { v4 as uuidv4 } from 'uuid';
import { IApprovalGate, ApprovalRequest, ApprovalResponse } from '../orchestrator/governance/IApprovalGate';
import { ApprovalDecision } from '../shared/types/WorkflowTypes';
import { OrchestratorEventBus } from './OrchestratorEventBus';
import { WORKFLOW_CONSTANTS } from '../shared/constants/WorkflowConstants';

interface PendingApproval {
  readonly request: ApprovalRequest;
  readonly resolve: (response: ApprovalResponse) => void;
  readonly reject: (err: Error) => void;
  readonly timeoutHandle: NodeJS.Timeout;
}

export class WebApprovalGate implements IApprovalGate {
  /** Pending approvals keyed by approvalId */
  private readonly pending: Map<string, PendingApproval> = new Map();

  public constructor(private readonly bus: OrchestratorEventBus) {}

  public async requestApproval(request: ApprovalRequest): Promise<ApprovalResponse> {
    const approvalId = uuidv4();

    // Notify the browser — triggers the approval modal
    this.bus.publish({
      type: 'approval:requested',
      nodeId: request.nodeId,
      stageId: request.stageId,
      priority: request.priority,
      description: request.description,
      approvalId,
      contextSummary: request.contextSummary,
    });

    // Suspend execution until the browser responds or timeout fires
    return new Promise<ApprovalResponse>((resolve, reject) => {
      const timeoutHandle = setTimeout(() => {
        this.pending.delete(approvalId);
        reject(new Error(`Approval timeout for stage ${request.stageId} after ${WORKFLOW_CONSTANTS.APPROVAL_TIMEOUT_MS}ms`));
      }, WORKFLOW_CONSTANTS.APPROVAL_TIMEOUT_MS);

      this.pending.set(approvalId, { request, resolve, reject, timeoutHandle });
    });
  }

  /**
   * Called by DashboardServer when the engineer clicks a decision button.
   * Resumes the suspended orchestrator execution.
   */
  public resolveApproval(
    approvalId: string,
    decision: ApprovalDecision,
    comment?: string,
  ): boolean {
    const pending = this.pending.get(approvalId);
    if (!pending) return false;

    clearTimeout(pending.timeoutHandle);
    this.pending.delete(approvalId);

    const response: ApprovalResponse = {
      decision,
      decidedBy: 'engineer (web dashboard)',
      decidedAt: new Date().toISOString(),
      comment,
    };

    this.bus.publish({
      type: 'approval:resolved',
      approvalId,
      decision,
      comment,
    });

    pending.resolve(response);
    return true;
  }

  /** Returns whether there is a pending approval waiting for a decision */
  public hasPending(approvalId: string): boolean {
    return this.pending.has(approvalId);
  }
}
