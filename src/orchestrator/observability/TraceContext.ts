/**
 * TraceContext: generates and propagates correlation IDs.
 *
 * Every workflow run gets a unique workflowId.
 * Every agent call within a run inherits a traceId so log entries
 * across stages can be correlated in the audit file.
 */

import { v4 as uuidv4 } from 'uuid';
import { WorkflowId, TraceId } from '../../shared/types/WorkflowTypes';

export class TraceContext {
  public readonly workflowId: WorkflowId;
  public readonly traceId: TraceId;
  public readonly startedAt: string;

  public constructor(workflowId?: WorkflowId) {
    this.workflowId = workflowId ?? `wf-${uuidv4()}`;
    this.traceId = `trace-${uuidv4()}`;
    this.startedAt = new Date().toISOString();
  }

  /** Creates a child trace for a sub-operation (e.g., individual agent call) */
  public createChildTrace(): TraceId {
    return `${this.traceId}:${uuidv4().slice(0, 8)}`;
  }

  public toHeader(): Record<string, string> {
    return {
      'x-workflow-id': this.workflowId,
      'x-trace-id': this.traceId,
    };
  }
}
