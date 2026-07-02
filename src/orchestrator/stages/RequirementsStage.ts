/**
 * RequirementsStage: SDLC stage 1 — requirement understanding and decomposition.
 * Delegates to RequirementsAgent and records decisions into DecisionLineage.
 */

import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { RequirementsAgent } from '../agents/RequirementsAgent';

export class RequirementsStage extends BaseStage {
  private readonly agent: RequirementsAgent;

  public constructor(lineage: DecisionLineage, auditLogger: AuditLogger) {
    super(StageId.REQUIREMENTS, lineage, auditLogger);
    this.agent = new RequirementsAgent();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    const analysis = await this.agent.analyze(input.requirement);

    // Record ambiguities as decisions with rationale
    for (const ambiguity of analysis.ambiguities) {
      this.recordDecision(
        `Resolved ambiguity: ${ambiguity.description}`,
        `Chose interpretation: "${ambiguity.recommendedInterpretation}" — best fit for a URL shortener context`,
        ambiguity.interpretations,
        [`Impact if wrong: ${ambiguity.impact}`],
      );
    }

    const decision = this.recordDecision(
      'Requirements decomposition approach',
      `Decomposed into ${analysis.tasks.length} tasks across SDLC stages based on dependency analysis`,
      ['Feature-slice decomposition', 'Monolithic implementation'],
      ['Task granularity affects parallelism opportunities in the DAG'],
    );

    return {
      stageId: this.stageId,
      success: true,
      artifacts: [
        {
          type: ArtifactType.DOCUMENTATION,
          name: 'requirements-analysis.json',
          content: JSON.stringify(analysis, null, 2),
        },
      ],
      decisions: [decision],
      summary: `Analyzed requirement into ${analysis.tasks.length} tasks. Found ${analysis.ambiguities.length} ambiguities, all resolved.`,
      executionMs: 0, // Set by BaseStage
    };
  }
}
