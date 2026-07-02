/**
 * BaseStage: shared behavior for all SDLC stages.
 *
 * Handles:
 * - Execution timing (measures executionMs)
 * - Consistent decision recording into the DecisionLineage
 * - Audit logging of stage lifecycle events
 * - Error wrapping so stages never throw untyped errors
 *
 * Concrete stages extend this and implement executeInternal() (Template Method pattern).
 * OCP: add a new stage by subclassing — never modify BaseStage.
 */

import { IStage } from './IStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export abstract class BaseStage implements IStage {
  public constructor(
    protected readonly stageId: StageId,
    protected readonly lineage: DecisionLineage,
    protected readonly auditLogger: AuditLogger,
  ) {}

  /** Entry point called by DagExecutor — wraps executeInternal with timing and error handling */
  public async execute(input: StageInput): Promise<StageOutput> {
    const startMs = Date.now();
    this.printStageHeader();

    try {
      const output = await this.executeInternal(input);
      const executionMs = Date.now() - startMs;
      return { ...output, executionMs };
    } catch (error) {
      const executionMs = Date.now() - startMs;
      const message = error instanceof Error ? error.message : String(error);

      return {
        stageId: this.stageId,
        success: false,
        artifacts: [],
        decisions: [],
        summary: `Stage ${this.stageId} failed: ${message}`,
        executionMs,
      };
    }
  }

  /** Implemented by each concrete stage — contains the actual stage logic */
  protected abstract executeInternal(input: StageInput): Promise<StageOutput>;

  /** Convenience: records a decision and returns it for inclusion in StageOutput */
  protected recordDecision(
    description: string,
    rationale: string,
    alternatives: string[] = [],
    tradeOffs: string[] = [],
  ) {
    return this.lineage.record(this.stageId, description, rationale, alternatives, tradeOffs);
  }

  private printStageHeader(): void {
    // eslint-disable-next-line no-console
    console.log(
      `\n${CLI_COLORS.BLUE}━━━ Stage: ${CLI_COLORS.BRIGHT}${this.stageId}${CLI_COLORS.RESET}${CLI_COLORS.BLUE} ━━━${CLI_COLORS.RESET}`,
    );
  }
}
