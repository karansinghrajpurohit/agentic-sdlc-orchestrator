/**
 * RollbackController: undoes file system artifacts written by a stage.
 *
 * Each stage that writes files registers a snapshot here before writing.
 * If rollback is triggered, files are deleted and the snapshot is cleared.
 */

import * as fs from 'fs';
import * as path from 'path';
import { NodeId, StageId } from '../../shared/types/WorkflowTypes';
import { NodeSnapshot } from '../../shared/types/StageTypes';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export class RollbackController {
  private readonly snapshots: Map<NodeId, NodeSnapshot> = new Map();

  /** Called before a stage writes any files — records what will be written */
  public takeSnapshot(
    nodeId: NodeId,
    stageId: StageId,
    outputSnapshot: unknown,
    filesAboutToBeWritten: string[],
  ): void {
    this.snapshots.set(nodeId, {
      nodeId,
      stageId,
      timestamp: new Date().toISOString(),
      outputSnapshot,
      filesWritten: filesAboutToBeWritten,
    });
  }

  /**
   * Removes all files written by the given node.
   * Safe to call even if no snapshot exists (no-op).
   */
  public async rollback(nodeId: NodeId, stageId: StageId): Promise<void> {
    const snapshot = this.snapshots.get(nodeId);

    if (!snapshot) {
      // eslint-disable-next-line no-console
      console.log(
        `${CLI_COLORS.DIM}[RollbackController] No snapshot for ${stageId} (${nodeId}) — nothing to roll back${CLI_COLORS.RESET}`,
      );
      return;
    }

    let deletedCount = 0;
    for (const filePath of snapshot.filesWritten) {
      const absolutePath = path.isAbsolute(filePath)
        ? filePath
        : path.join(process.cwd(), filePath);

      if (fs.existsSync(absolutePath)) {
        fs.unlinkSync(absolutePath);
        deletedCount++;
      }
    }

    this.snapshots.delete(nodeId);

    // eslint-disable-next-line no-console
    console.log(
      `${CLI_COLORS.MAGENTA}[RollbackController]${CLI_COLORS.RESET} ` +
      `Rolled back ${stageId} — deleted ${deletedCount} file(s)`,
    );
  }

  /** Returns the snapshot for a given node (used by replanning) */
  public getSnapshot(nodeId: NodeId): NodeSnapshot | undefined {
    return this.snapshots.get(nodeId);
  }
}
