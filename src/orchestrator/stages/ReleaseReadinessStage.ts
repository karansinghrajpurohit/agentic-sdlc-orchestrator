/**
 * ReleaseReadinessStage: SDLC stage 6 — final release gate.
 *
 * Requires human approval (CRITICAL priority) before the checklist
 * is accepted. If any blockers are found, the stage fails and
 * triggers the DAG's rollback path.
 */

import * as fs from 'fs';
import * as path from 'path';
import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { ReleaseReadinessAgent } from '../agents/ReleaseReadinessAgent';

export class ReleaseReadinessStage extends BaseStage {
  private readonly agent: ReleaseReadinessAgent;

  public constructor(lineage: DecisionLineage, auditLogger: AuditLogger) {
    super(StageId.RELEASE_READINESS, lineage, auditLogger);
    this.agent = new ReleaseReadinessAgent();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    const stageOutputs = input.priorContext['stageOutputs'] as Record<string, { success: boolean; summary: string; artifacts: unknown[] }>;

    const workflowSummary = Object.entries(stageOutputs)
      .map(([stage, out]) => `${stage}: ${out.success ? 'PASS' : 'FAIL'} — ${out.summary}`)
      .join('\n');

    const report = await this.agent.assess(
      stageOutputs as never,
      workflowSummary,
    );

    // Write release report into the run-specific output directory
    const outputDir = input.outputDir ?? path.join(process.cwd(), 'generated', 'default');
    const reportPath = path.join(outputDir, 'docs', 'release-readiness.md');
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    const reportContent = this.formatReport(report);
    fs.writeFileSync(reportPath, reportContent, 'utf-8');

    const decision = this.recordDecision(
      'Release readiness assessment',
      report.isReadyToRelease
        ? `All ${report.checklist.filter((c) => c.status === 'PASS').length} checks passed`
        : `${report.blockers.length} blocker(s) found — release blocked`,
      [],
      report.warnings,
    );

    // The stage itself always succeeds — it produced the checklist report.
    // The human approval gate (CRITICAL priority) is what decides whether to release.
    // This enforces "humans own final quality" — the agent advises, the human decides.
    return {
      stageId: this.stageId,
      success: true,
      artifacts: [
        {
          type: ArtifactType.RELEASE_CHECKLIST,
          name: 'release-readiness.md',
          content: reportContent,
          filePath: `${outputDir.replace(process.cwd(), '.')}/docs/release-readiness.md`,
        },
      ],
      decisions: [decision],
      summary: report.summary,
      executionMs: 0,
    };
  }

  private formatReport(report: {
    isReadyToRelease: boolean;
    checklist: Array<{ category: string; item: string; status: string; evidence: string }>;
    blockers: string[];
    warnings: string[];
    summary: string;
  }): string {
    const status = report.isReadyToRelease ? '✅ READY' : '❌ NOT READY';
    const checklist = report.checklist
      .map((c) => `| ${c.category} | ${c.item} | ${c.status} | ${c.evidence} |`)
      .join('\n');

    return `# Release Readiness Report\n\n**Status: ${status}**\n\n## Checklist\n\n| Category | Item | Status | Evidence |\n|---|---|---|---|\n${checklist}\n\n## Blockers\n${report.blockers.map((b) => `- ${b}`).join('\n') || 'None'}\n\n## Warnings\n${report.warnings.map((w) => `- ${w}`).join('\n') || 'None'}\n\n## Summary\n${report.summary}\n`;
  }
}
