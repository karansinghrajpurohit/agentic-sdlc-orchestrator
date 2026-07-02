/**
 * ContextSerializer: persists and restores WorkflowContext to disk.
 *
 * Enables resumable workflows — if a run is interrupted (e.g. safe-stop),
 * the context can be restored and execution can continue from the last
 * completed stage rather than restarting from scratch.
 */

import * as fs from 'fs';
import * as path from 'path';
import { WorkflowContext } from './WorkflowContext';
import { DecisionLineage } from './DecisionLineage';
import { WorkflowId, ScenarioType, StageId, StageOutput } from '../../shared/types/WorkflowTypes';

const CONTEXT_DIR = path.join(process.cwd(), 'audit-logs', 'context');

export class ContextSerializer {
  /** Persists current context + lineage to disk */
  public static async save(
    context: WorkflowContext,
    lineage: DecisionLineage,
  ): Promise<string> {
    fs.mkdirSync(CONTEXT_DIR, { recursive: true });

    const filePath = path.join(CONTEXT_DIR, `${context.workflowId}.json`);
    const payload = {
      snapshot: context.getSnapshot(),
      lineage: JSON.parse(lineage.serialize()),
      savedAt: new Date().toISOString(),
    };

    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');
    return filePath;
  }

  /** Restores a WorkflowContext from a saved snapshot file */
  public static async restore(workflowId: WorkflowId): Promise<{
    context: WorkflowContext;
    lineage: DecisionLineage;
  }> {
    const filePath = path.join(CONTEXT_DIR, `${workflowId}.json`);

    if (!fs.existsSync(filePath)) {
      throw new Error(`No saved context found for workflow ${workflowId}`);
    }

    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as {
      snapshot: {
        workflowId: WorkflowId;
        scenarioType: ScenarioType;
        requirement: string;
        stageOutputs: Record<string, StageOutput>;
        metadata: Record<string, unknown>;
      };
      lineage: { decisions: Array<{ stageId: StageId; description: string; rationale: string; alternatives: string[]; tradeOffs: string[] }> };
    };

    const context = new WorkflowContext(
      raw.snapshot.workflowId,
      raw.snapshot.scenarioType,
      raw.snapshot.requirement,
    );

    // Restore stage outputs
    for (const [stageId, output] of Object.entries(raw.snapshot.stageOutputs)) {
      context.setStageOutput(stageId as StageId, output);
    }

    // Restore metadata
    for (const [key, value] of Object.entries(raw.snapshot.metadata)) {
      context.setMetadata(key, value);
    }

    // Restore decision lineage
    const lineage = new DecisionLineage(workflowId);
    for (const d of raw.lineage.decisions) {
      lineage.record(d.stageId, d.description, d.rationale, d.alternatives, d.tradeOffs);
    }

    return { context, lineage };
  }
}
