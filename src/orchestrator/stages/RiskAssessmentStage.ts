/**
 * RiskAssessmentStage: runs in parallel with ArchitectureStage.
 * Identifies risks early so the architecture can incorporate mitigations.
 */

import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { RiskAssessmentAgent } from '../agents/RiskAssessmentAgent';
import { RequirementsAnalysis } from '../../shared/types/AgentTypes';

export class RiskAssessmentStage extends BaseStage {
  private readonly agent: RiskAssessmentAgent;

  public constructor(lineage: DecisionLineage, auditLogger: AuditLogger) {
    super(StageId.RISK_ASSESSMENT, lineage, auditLogger);
    this.agent = new RiskAssessmentAgent();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    const stageOutputs = input.priorContext['stageOutputs'] as Record<string, { artifacts: Array<{ content: string }> }>;
    const reqAnalysis = this.extractRequirementsAnalysis(stageOutputs);

    const assessment = await this.agent.assess(reqAnalysis);

    const decision = this.recordDecision(
      'Risk assessment approach',
      `Assessed ${assessment.risks.length} risks. Overall risk level: ${assessment.overallRiskLevel}`,
      ['Skip formal risk assessment', 'Post-deployment risk review only'],
      ['Early risk identification prevents costly post-implementation fixes'],
    );

    return {
      stageId: this.stageId,
      success: true,
      artifacts: [
        {
          type: ArtifactType.RISK_REPORT,
          name: 'risk-assessment.json',
          content: JSON.stringify(assessment, null, 2),
        },
      ],
      decisions: [decision],
      summary: `Identified ${assessment.risks.length} risks (${assessment.overallRiskLevel} overall). ${assessment.mitigations.length} mitigations proposed.`,
      executionMs: 0,
    };
  }

  private extractRequirementsAnalysis(
    stageOutputs: Record<string, { artifacts: Array<{ content: string }> }>,
  ): RequirementsAnalysis {
    const artifact = stageOutputs['REQUIREMENTS']?.artifacts?.[0];
    if (!artifact) {
      return { normalizedRequirement: 'Build URL shortener', ambiguities: [], tasks: [], assumptions: [], outOfScope: [] };
    }
    return JSON.parse(artifact.content) as RequirementsAnalysis;
  }
}
