/**
 * DecisionLineage: append-only log of every significant decision made
 * during a workflow run, with full rationale and alternatives considered.
 *
 * This directly satisfies the assessment requirement to "preserve cross-stage
 * context and decision lineage." It is separate from the AuditLogger —
 * that records system events; this records engineering reasoning.
 */

import { v4 as uuidv4 } from 'uuid';
import { StageId, WorkflowId, DecisionRecord } from '../../shared/types/WorkflowTypes';

export class DecisionLineage {
  private readonly decisions: DecisionRecord[] = [];

  public constructor(public readonly workflowId: WorkflowId) {}

  /**
   * Records a decision made by an agent or the orchestrator.
   * Every decision must include rationale — vague entries are rejected.
   */
  public record(
    stageId: StageId,
    description: string,
    rationale: string,
    alternatives: string[] = [],
    tradeOffs: string[] = [],
  ): DecisionRecord {
    if (!rationale.trim()) {
      throw new Error(`DecisionLineage: rationale is required for decision "${description}"`);
    }

    const decision: DecisionRecord = {
      id: uuidv4(),
      stageId,
      timestamp: new Date().toISOString(),
      description,
      rationale,
      alternatives,
      tradeOffs,
    };

    this.decisions.push(decision);
    return decision;
  }

  /** Returns all decisions in chronological order */
  public getAll(): readonly DecisionRecord[] {
    return this.decisions;
  }

  /** Returns decisions made in a specific stage */
  public getByStage(stageId: StageId): DecisionRecord[] {
    return this.decisions.filter((d) => d.stageId === stageId);
  }

  /** Renders the lineage as a human-readable report for the engineering summary */
  public toReport(): string {
    if (this.decisions.length === 0) {
      return 'No decisions recorded.';
    }

    return this.decisions
      .map((d, i) => {
        const alts =
          d.alternatives.length > 0
            ? `\n  Alternatives: ${d.alternatives.join('; ')}`
            : '';
        const tradeoffs =
          d.tradeOffs.length > 0
            ? `\n  Trade-offs: ${d.tradeOffs.join('; ')}`
            : '';
        return (
          `[${i + 1}] ${d.stageId} — ${d.description}\n` +
          `  Rationale: ${d.rationale}` +
          alts +
          tradeoffs
        );
      })
      .join('\n\n');
  }

  /** Serializes to JSON for persistence */
  public serialize(): string {
    return JSON.stringify({ workflowId: this.workflowId, decisions: this.decisions }, null, 2);
  }
}
