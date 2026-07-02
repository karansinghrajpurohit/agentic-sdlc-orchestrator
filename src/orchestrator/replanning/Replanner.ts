/**
 * Replanner: coordinates the full re-planning flow.
 *
 * When ChangeDetector detects a change, Replanner:
 * 1. Gets the impact report from ImpactAnalyzer
 * 2. Resets affected nodes to PENDING
 * 3. Logs the re-planning decision to DecisionLineage
 * 4. Returns the nodes that need to be re-executed for the executor to schedule
 *
 * This directly satisfies CR#4: "dynamically re-plan when upstream outputs
 * change while maintaining governance and controlled agent autonomy."
 */

import { NodeId, StageId } from '../../shared/types/WorkflowTypes';
import { ChangeDetector, ChangeEvent } from './ChangeDetector';
import { ImpactAnalyzer } from './ImpactAnalyzer';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export class Replanner {
  public constructor(
    private readonly changeDetector: ChangeDetector,
    private readonly impactAnalyzer: ImpactAnalyzer,
    private readonly lineage: DecisionLineage,
    private readonly auditLogger: AuditLogger,
  ) {}

  /**
   * Called after each stage completes.
   * If the output changed from a prior run, triggers re-planning.
   * Returns the list of nodes that need re-execution, or empty if no change.
   */
  public checkAndReplan(
    nodeId: NodeId,
    stageId: StageId,
    output: unknown,
  ): NodeId[] {
    const change = this.changeDetector.recordOutput(nodeId, output);

    if (!change) return [];

    return this.executeReplan(change, stageId);
  }

  private executeReplan(change: ChangeEvent, stageId: StageId): NodeId[] {
    const impact = this.impactAnalyzer.analyze(change.nodeId);

    if (impact.affectedNodes.length === 0) return [];

    // Reset affected nodes so the executor re-runs them
    this.impactAnalyzer.resetAffectedNodes(impact);

    // Record re-planning as an explicit decision with full rationale
    this.lineage.record(
      stageId,
      `Re-planning triggered: ${impact.affectedNodes.length} downstream nodes reset`,
      `Output of ${change.nodeId} changed (hash ${change.previousHash} → ${change.currentHash}). ` +
      `Affected nodes: [${impact.affectedNodes.join(', ')}] must re-execute to maintain consistency.`,
      ['Skip re-planning and accept stale downstream outputs'],
      ['Re-planning adds latency — mitigated by only re-running affected subgraph, not full DAG'],
    );

    this.auditLogger.logEvent('REPLAN_TRIGGERED', {
      changedNode: change.nodeId,
      affectedNodes: impact.affectedNodes,
      reason: impact.reason,
    });

    // eslint-disable-next-line no-console
    console.log(
      `${CLI_COLORS.MAGENTA}[Replanner]${CLI_COLORS.RESET} ` +
      `Re-planning: ${impact.affectedNodes.length} nodes reset — ${impact.reason}`,
    );

    return impact.affectedNodes;
  }
}
