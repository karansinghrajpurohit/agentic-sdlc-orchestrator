/**
 * DocumentationStage: SDLC stage 5 — documentation generation.
 * Only starts after TestingStage exits successfully (exit gate enforced in DAG).
 */

import * as fs from 'fs';
import * as path from 'path';
import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { DocumentationAgent } from '../agents/DocumentationAgent';
import { ArchitectureDesign, ImplementationPlan } from '../../shared/types/AgentTypes';

export class DocumentationStage extends BaseStage {
  private readonly agent: DocumentationAgent;

  public constructor(lineage: DecisionLineage, auditLogger: AuditLogger) {
    super(StageId.DOCUMENTATION, lineage, auditLogger);
    this.agent = new DocumentationAgent();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    const stageOutputs = input.priorContext['stageOutputs'] as Record<string, { artifacts: Array<{ name: string; content: string }> }>;

    const architecture = this.extractJson<ArchitectureDesign>(stageOutputs, 'ARCHITECTURE', 'architecture-design.json');
    const implPlan = this.buildImplPlan(stageOutputs);

    const docs = await this.agent.generate(architecture, implPlan);

    // Write docs into the run-specific output directory — not the orchestrator's own docs/
    const outputDir = input.outputDir ?? path.join(process.cwd(), 'generated', 'default');
    const docsDir = path.join(outputDir, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(path.join(docsDir, 'api-spec.md'), docs.apiSpec, 'utf-8');
    fs.writeFileSync(path.join(docsDir, 'api-spec.yaml'), docs.openApiYaml, 'utf-8');
    fs.writeFileSync(path.join(docsDir, 'setup-instructions.md'), docs.setupInstructions, 'utf-8');

    const decision = this.recordDecision(
      'Documentation generation approach',
      'Generated docs from architecture and implementation artifacts to ensure accuracy',
      ['Hand-written docs only', 'Auto-generated only without review'],
      ['Generated docs may need manual review for accuracy of edge cases'],
    );

    return {
      stageId: this.stageId,
      success: true,
      artifacts: [
        { type: ArtifactType.DOCUMENTATION, name: 'api-spec.md', content: docs.apiSpec, filePath: `${outputDir.replace(process.cwd(), '.')}/docs/api-spec.md` },
        { type: ArtifactType.DOCUMENTATION, name: 'api-spec.yaml', content: docs.openApiYaml, filePath: `${outputDir.replace(process.cwd(), '.')}/docs/api-spec.yaml` },
        { type: ArtifactType.DOCUMENTATION, name: 'setup-instructions.md', content: docs.setupInstructions, filePath: `${outputDir.replace(process.cwd(), '.')}/docs/setup-instructions.md` },
      ],
      decisions: [decision],
      summary: 'Generated API spec (OpenAPI 3.0 YAML), API reference docs, and setup instructions.',
      executionMs: 0,
    };
  }

  private extractJson<T>(
    stageOutputs: Record<string, { artifacts: Array<{ name: string; content: string }> }>,
    stageName: string,
    artifactName: string,
  ): T {
    const artifact = stageOutputs[stageName]?.artifacts?.find((a) => a.name === artifactName);
    if (!artifact) throw new Error(`Artifact ${artifactName} not found in ${stageName}`);
    return JSON.parse(artifact.content) as T;
  }

  private buildImplPlan(
    stageOutputs: Record<string, { artifacts: Array<{ name: string; content: string }> }>,
  ): ImplementationPlan {
    const artifacts = stageOutputs['IMPLEMENTATION']?.artifacts ?? [];
    return {
      files: artifacts.map((a) => ({ filePath: a.name, language: 'typescript', content: a.content, description: a.name })),
      summary: 'Implementation stage output',
    };
  }
}
