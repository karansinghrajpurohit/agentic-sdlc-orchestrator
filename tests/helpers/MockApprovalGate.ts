/**
 * MockApprovalGate: test double for IApprovalGate.
 *
 * DIP pays off here — this mock can be injected anywhere IApprovalGate
 * is expected without any changes to production code.
 */

import { IApprovalGate, ApprovalRequest, ApprovalResponse } from '../../src/orchestrator/governance/IApprovalGate';
import { ApprovalDecision } from '../../src/shared/types/WorkflowTypes';

export class MockApprovalGate implements IApprovalGate {
  public readonly requests: ApprovalRequest[] = [];

  public constructor(
    private readonly defaultDecision: ApprovalDecision = ApprovalDecision.APPROVED,
  ) {}

  public async requestApproval(request: ApprovalRequest): Promise<ApprovalResponse> {
    this.requests.push(request);
    return {
      decision: this.defaultDecision,
      decidedBy: 'mock-gate',
      decidedAt: new Date().toISOString(),
      comment: `Auto-${this.defaultDecision.toLowerCase()} by MockApprovalGate`,
    };
  }

  /** Returns how many approval requests were made */
  public get callCount(): number {
    return this.requests.length;
  }
}
