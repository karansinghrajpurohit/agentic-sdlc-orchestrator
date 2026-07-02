/**
 * AuditLogger: append-only, structured JSONL audit trail.
 *
 * Every state transition, decision, approval, retry, and rollback is
 * recorded here with a timestamp and workflow/trace correlation IDs.
 * This is what makes the system "audit-grade" per the assessment requirement.
 *
 * Format: one JSON object per line (JSONL) — easy to parse with jq or import
 * into any log aggregation tool.
 */

import * as fs from 'fs';
import * as path from 'path';
import { IAuditLogger } from './IAuditLogger';
import { WorkflowId, TraceId } from '../../shared/types/WorkflowTypes';
import { WORKFLOW_CONSTANTS } from '../../shared/constants/WorkflowConstants';
import type { OrchestratorEventBus } from '../../dashboard/OrchestratorEventBus';

interface AuditEntry {
  readonly timestamp: string;
  readonly workflowId: WorkflowId;
  readonly traceId: TraceId;
  readonly engineVersion: string;
  readonly eventType: string;
  readonly metadata: Record<string, unknown>;
}

export class AuditLogger implements IAuditLogger {
  private readonly logPath: string;
  private readonly stream: fs.WriteStream;

  public constructor(
    private readonly workflowId: WorkflowId,
    private readonly traceId: TraceId,
    logDir: string = path.join(process.cwd(), 'audit-logs'),
    /** Optional event bus — forwards each audit entry to the dashboard SSE stream */
    private readonly eventBus?: OrchestratorEventBus,
  ) {
    fs.mkdirSync(logDir, { recursive: true });
    const fileName = `${WORKFLOW_CONSTANTS.AUDIT_LOG_PREFIX}-${workflowId}.jsonl`;
    this.logPath = path.join(logDir, fileName);
    this.stream = fs.createWriteStream(this.logPath, { flags: 'a' });
  }

  public logEvent(eventType: string, metadata: Record<string, unknown>): void {
    const timestamp = new Date().toISOString();
    const entry: AuditEntry = {
      timestamp,
      workflowId: this.workflowId,
      traceId: this.traceId,
      engineVersion: WORKFLOW_CONSTANTS.ENGINE_VERSION,
      eventType,
      metadata,
    };
    this.stream.write(JSON.stringify(entry) + '\n');

    // Forward to dashboard SSE stream
    this.eventBus?.publish({ type: 'audit:entry', eventType, metadata, timestamp });
  }

  public close(): void {
    this.stream.end();
  }

  public getLogPath(): string {
    return this.logPath;
  }
}
