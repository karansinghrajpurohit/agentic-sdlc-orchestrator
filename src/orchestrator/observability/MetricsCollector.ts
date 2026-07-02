/**
 * MetricsCollector: tracks reliability metrics per stage and aggregates
 * them into a workflow-level summary.
 *
 * Metrics tracked (directly from assessment CR#4):
 * - Success rate
 * - Retry/rollback frequency
 * - MTTR (mean time to recovery after failure)
 * - End-to-end latency
 */

import { NodeId, StageId, StageMetrics, WorkflowMetricsSummary } from '../../shared/types/WorkflowTypes';

export class MetricsCollector {
  private readonly stageMetrics: Map<NodeId, StageMetrics> = new Map();
  private readonly startTimes: Map<NodeId, number> = new Map();
  private readonly failureTimes: number[] = [];
  private readonly recoveryTimes: number[] = [];

  public recordStageStart(nodeId: NodeId, stageId: StageId): void {
    this.startTimes.set(nodeId, Date.now());
    // Record as temporary partial entry
    this.stageMetrics.set(nodeId, {
      nodeId,
      stageId,
      startedAt: new Date().toISOString(),
      completedAt: '',
      executionMs: 0,
      retryCount: 0,
      wasRolledBack: false,
      outcome: 'success',
    });
  }

  public recordStageComplete(nodeId: NodeId, stageId: StageId, executionMs: number, retryCount: number): void {
    const startTime = this.startTimes.get(nodeId) ?? Date.now();
    this.stageMetrics.set(nodeId, {
      nodeId,
      stageId,
      startedAt: new Date(startTime).toISOString(),
      completedAt: new Date().toISOString(),
      executionMs,
      retryCount,
      wasRolledBack: false,
      outcome: retryCount > 0 ? 'success' : 'success',
    });

    // If there was a prior failure time, record recovery
    if (this.failureTimes.length > this.recoveryTimes.length) {
      this.recoveryTimes.push(Date.now());
    }
  }

  public recordStageFailure(nodeId: NodeId, stageId: StageId, _errorMessage: string): void {
    const startTime = this.startTimes.get(nodeId) ?? Date.now();
    const now = Date.now();
    this.failureTimes.push(now);

    this.stageMetrics.set(nodeId, {
      nodeId,
      stageId,
      startedAt: new Date(startTime).toISOString(),
      completedAt: new Date(now).toISOString(),
      executionMs: now - startTime,
      retryCount: 0,
      wasRolledBack: false,
      outcome: 'failure',
    });
  }

  public recordStageRollback(nodeId: NodeId): void {
    const existing = this.stageMetrics.get(nodeId);
    if (existing) {
      this.stageMetrics.set(nodeId, { ...existing, wasRolledBack: true, outcome: 'rollback' });
    }
  }

  /** Computes the final summary for the engineering report */
  public buildSummary(): WorkflowMetricsSummary {
    const all = Array.from(this.stageMetrics.values());
    const successful = all.filter((m) => m.outcome === 'success').length;
    const failed = all.filter((m) => m.outcome === 'failure').length;
    const rolledBack = all.filter((m) => m.outcome === 'rollback').length;
    const totalRetries = all.reduce((sum, m) => sum + m.retryCount, 0);
    const totalExecutionMs = all.reduce((sum, m) => sum + m.executionMs, 0);

    const mttrMs = this.computeMttr();

    return {
      totalStages: all.length,
      successfulStages: successful,
      failedStages: failed,
      rolledBackStages: rolledBack,
      successRate: all.length > 0 ? successful / all.length : 0,
      totalRetries,
      totalExecutionMs,
      mttrMs,
    };
  }

  public getStageMetrics(): ReadonlyMap<NodeId, StageMetrics> {
    return this.stageMetrics;
  }

  /** MTTR = average time from failure to recovery */
  private computeMttr(): number | null {
    if (this.failureTimes.length === 0 || this.recoveryTimes.length === 0) return null;

    const pairs = Math.min(this.failureTimes.length, this.recoveryTimes.length);
    const totalRecoveryMs = this.recoveryTimes
      .slice(0, pairs)
      .reduce((sum, recoveryTime, i) => sum + (recoveryTime - this.failureTimes[i]), 0);

    return Math.round(totalRecoveryMs / pairs);
  }
}
