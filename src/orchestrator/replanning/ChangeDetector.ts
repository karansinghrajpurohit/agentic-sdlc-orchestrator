/**
 * ChangeDetector: identifies when a stage's output has materially changed
 * from its previous execution — triggering downstream re-planning.
 *
 * Uses content hashing to detect changes. Two outputs with identical
 * JSON content are considered unchanged, even if timestamps differ.
 */

import * as crypto from 'crypto';
import { NodeId } from '../../shared/types/WorkflowTypes';

export interface ChangeEvent {
  readonly nodeId: NodeId;
  readonly previousHash: string;
  readonly currentHash: string;
  readonly changedAt: string;
}

export class ChangeDetector {
  private readonly outputHashes: Map<NodeId, string> = new Map();

  /**
   * Records the hash of a node's output.
   * Returns a ChangeEvent if the output differs from the prior run,
   * or null if this is the first time or the output is unchanged.
   */
  public recordOutput(nodeId: NodeId, output: unknown): ChangeEvent | null {
    const currentHash = this.hash(output);
    const previousHash = this.outputHashes.get(nodeId);

    this.outputHashes.set(nodeId, currentHash);

    if (!previousHash) return null; // First run — no prior to compare against

    if (previousHash === currentHash) return null; // No change

    return {
      nodeId,
      previousHash,
      currentHash,
      changedAt: new Date().toISOString(),
    };
  }

  /** Returns true if the stored hash for a node matches the given output */
  public isUnchanged(nodeId: NodeId, output: unknown): boolean {
    const currentHash = this.hash(output);
    return this.outputHashes.get(nodeId) === currentHash;
  }

  private hash(value: unknown): string {
    const json = JSON.stringify(value, Object.keys(value as object).sort());
    return crypto.createHash('sha256').update(json).digest('hex').slice(0, 16);
  }
}
