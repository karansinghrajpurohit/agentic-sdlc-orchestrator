/**
 * ImplementationStage: SDLC stage 3 — code generation.
 *
 * Generates TypeScript files via ImplementationAgent, validates them
 * through PolicyGuardrails, then writes to disk via CodeWriter.
 * Takes a snapshot before writing for RollbackController.
 */

import * as fs from 'fs';
import * as path from 'path';
import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { ImplementationAgent } from '../agents/ImplementationAgent';
import { PolicyGuardrails } from '../governance/PolicyGuardrails';
import { ResilienceCoordinator } from '../resilience/ResilienceCoordinator';
import { ArchitectureDesign, RequirementsAnalysis } from '../../shared/types/AgentTypes';

export class ImplementationStage extends BaseStage {
  private readonly agent: ImplementationAgent;
  private readonly guardrails: PolicyGuardrails;

  public constructor(
    lineage: DecisionLineage,
    auditLogger: AuditLogger,
    private readonly resilience: ResilienceCoordinator,
    private readonly nodeId: string,
    private readonly existingFiles?: string[],
  ) {
    super(StageId.IMPLEMENTATION, lineage, auditLogger);
    this.agent = new ImplementationAgent();
    this.guardrails = new PolicyGuardrails();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    const stageOutputs = input.priorContext['stageOutputs'] as Record<string, { artifacts: Array<{ name: string; content: string }> }>;
    const architecture = this.extractArtifact<ArchitectureDesign>(stageOutputs, 'ARCHITECTURE', 'architecture-design.json');
    const requirements = this.extractArtifact<RequirementsAnalysis>(stageOutputs, 'REQUIREMENTS', 'requirements-analysis.json');

    const plan = await this.agent.generate(architecture, requirements, this.existingFiles);

    // Policy validation before any disk writes
    this.guardrails.validateFiles(plan.files, this.stageId, this.nodeId);

    // Brownfield: write into the previous Greenfield run's folder (from latest.json)
    // Greenfield: write into this run's own isolated folder
    const outputDir = this.resolveBrownfieldOutputDir(input);

    // Snapshot before writing (enables rollback)
    const targetPaths = plan.files.map((f) => path.join(outputDir, f.filePath));
    this.resilience.takeSnapshot(this.nodeId, this.stageId, plan, targetPaths);

    // Write files to disk under outputDir
    for (const file of plan.files) {
      const absolutePath = path.join(outputDir, file.filePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, file.content, 'utf-8');
    }

    // Write migration SQL if present
    if (plan.migrationSql) {
      const migrationPath = path.join(outputDir, `db/migrations/${Date.now()}_agent_generated.sql`);
      fs.mkdirSync(path.dirname(migrationPath), { recursive: true });
      fs.writeFileSync(migrationPath, plan.migrationSql, 'utf-8');
    }

    const decision = this.recordDecision(
      'Code generation strategy',
      `Generated ${plan.files.length} files via ImplementationAgent with PolicyGuardrails validation`,
      ['Manual implementation', 'Scaffold-only with manual fill-in'],
      ['Generated code quality depends on LLM capability — validated by tests in next stage'],
    );

    return {
      stageId: this.stageId,
      success: true,
      artifacts: plan.files.map((f) => ({
        type: f.filePath.includes('.test.') ? ArtifactType.TEST_FILE : ArtifactType.CODE_FILE,
        name: path.basename(f.filePath),
        content: f.content,
        filePath: f.filePath,
      })),
      decisions: [decision],
      summary: `Generated and wrote ${plan.files.length} files. ${plan.summary}`,
      executionMs: 0,
    };
  }

  /**
   * For Brownfield: returns the latest Greenfield run's output directory so
   * changes are written into the existing generated project.
   * For Greenfield: returns this run's own isolated directory.
   */
  private resolveBrownfieldOutputDir(input: { scenarioType: string; outputDir?: string; workflowId?: string }): string {
    const { ScenarioType } = require('../../shared/types/WorkflowTypes');
    if (input.scenarioType === ScenarioType.BROWNFIELD) {
      const latestPath = path.join(process.cwd(), 'generated', 'latest.json');
      if (fs.existsSync(latestPath)) {
        try {
          const latest = JSON.parse(fs.readFileSync(latestPath, 'utf-8')) as { outputDir: string };
          // Resolve relative path to absolute so all subsequent path.join calls work correctly
          const absoluteOutputDir = path.resolve(process.cwd(), latest.outputDir);
          if (fs.existsSync(absoluteOutputDir)) return absoluteOutputDir;
        } catch { /* fall through */ }
      }
    }
    return input.outputDir ?? path.join(process.cwd(), 'generated', 'default');
  }

  private extractArtifact<T>(
    stageOutputs: Record<string, { artifacts: Array<{ name: string; content: string }> }>,
    stageName: string,
    artifactName: string,
  ): T {
    const artifact = stageOutputs[stageName]?.artifacts?.find((a) => a.name === artifactName);
    if (!artifact) {
      throw new Error(`Required artifact '${artifactName}' from stage '${stageName}' not found in context`);
    }
    return JSON.parse(artifact.content) as T;
  }
}
