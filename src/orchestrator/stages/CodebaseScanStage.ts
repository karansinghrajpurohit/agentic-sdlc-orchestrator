/**
 * CodebaseScanStage: brownfield-only SDLC stage.
 *
 * Reads existing source files and passes them to the CodebaseScanAgent
 * for impact analysis. Only included in the brownfield scenario DAG.
 */

import * as fs from 'fs';
import * as path from 'path';
import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { CodebaseScanAgent } from '../agents/CodebaseScanAgent';

export class CodebaseScanStage extends BaseStage {
  private readonly agent: CodebaseScanAgent;

  public constructor(
    lineage: DecisionLineage,
    auditLogger: AuditLogger,
    /** Root directory to scan for existing source files (set to outputDir at runtime) */
    private readonly scanRoot?: string,
  ) {
    super(StageId.CODEBASE_SCAN, lineage, auditLogger);
    this.agent = new CodebaseScanAgent();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    // For Brownfield: scan the most recent Greenfield output.
    // Priority: explicit scanRoot → latest.json pointer → current outputDir
    const scanRoot = this.scanRoot ?? this.resolveLatestOutputSrc() ?? path.join(input.outputDir ?? process.cwd(), 'src');
    const existingFiles = this.readSourceFiles(scanRoot);
    const scanResult = await this.agent.scan(existingFiles, input.requirement);

    const decision = this.recordDecision(
      'Brownfield impact analysis scope',
      `Scanned ${existingFiles.length} existing files. Found ${scanResult.impactedFiles.length} files requiring changes.`,
      ['Full rewrite', 'Targeted modification only'],
      [`Blast radius: ${scanResult.impactedFiles.filter((f) => f.risk === 'HIGH').length} high-risk changes`],
    );

    return {
      stageId: this.stageId,
      success: true,
      artifacts: [
        {
          type: ArtifactType.DOCUMENTATION,
          name: 'codebase-scan.json',
          content: JSON.stringify(scanResult, null, 2),
        },
      ],
      decisions: [decision],
      summary: `Scanned ${existingFiles.length} files. ${scanResult.impactedFiles.length} impacted. ${scanResult.breakingChanges.length} breaking changes identified.`,
      executionMs: 0,
    };
  }

  /**
   * Reads generated/latest.json and returns the src/ path of the most recent
   * successful workflow run — used by Brownfield to find the code to scan.
   */
  private resolveLatestOutputSrc(): string | undefined {
    const latestPath = path.join(process.cwd(), 'generated', 'latest.json');
    if (!fs.existsSync(latestPath)) return undefined;
    try {
      const latest = JSON.parse(fs.readFileSync(latestPath, 'utf-8')) as { outputDir: string };
      // Resolve relative path (e.g. ./generated/wf-xxx) to absolute so fs calls work everywhere
      const absoluteOutputDir = path.resolve(process.cwd(), latest.outputDir);
      const srcDir = path.join(absoluteOutputDir, 'src');
      return fs.existsSync(srcDir) ? srcDir : undefined;
    } catch {
      return undefined;
    }
  }

  /** Reads all .ts files under the scan root (max 20 files to avoid context overflow) */
  private readSourceFiles(dir: string): Array<{ path: string; content: string }> {
    if (!fs.existsSync(dir)) return [];

    const files: Array<{ path: string; content: string }> = [];
    const walk = (current: string): void => {
      const entries = fs.readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        if (files.length >= 20) return;
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
          files.push({
            path: path.relative(process.cwd(), fullPath),
            content: fs.readFileSync(fullPath, 'utf-8'),
          });
        }
      }
    };

    walk(dir);
    return files;
  }
}
