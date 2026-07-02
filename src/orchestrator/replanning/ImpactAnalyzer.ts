/**
 * ImpactAnalyzer: determines which downstream nodes must be re-executed
 * when a change is detected in an upstream node's output.
 *
 * Uses transitive closure of the dependency graph to find all
 * descendants of the changed node.
 */

import { NodeId } from '../../shared/types/WorkflowTypes';
import { DependencyGraph } from '../dag/DependencyGraph';
import { NodeState } from '../../shared/types/WorkflowTypes';

export interface ImpactReport {
  readonly changedNode: NodeId;
  readonly affectedNodes: NodeId[];
  readonly reason: string;
}

export class ImpactAnalyzer {
  public constructor(private readonly graph: DependencyGraph) {}

  /**
   * Returns all nodes transitively dependent on the changed node.
   * These nodes need to be reset to PENDING for re-execution.
   */
  public analyze(changedNodeId: NodeId): ImpactReport {
    const affected = this.collectDescendants(changedNodeId);

    return {
      changedNode: changedNodeId,
      affectedNodes: affected,
      reason: `Output of ${changedNodeId} changed — ${affected.length} downstream node(s) must re-execute`,
    };
  }

  /** Marks all affected nodes back to PENDING so the executor will re-run them */
  public resetAffectedNodes(report: ImpactReport): void {
    for (const nodeId of report.affectedNodes) {
      const node = this.graph.getNode(nodeId);
      if (node && node.state === NodeState.COMPLETED) {
        node.state = NodeState.PENDING;
        node.output = undefined;
      }
    }
  }

  /** BFS to collect all transitive descendants of a node */
  private collectDescendants(startNodeId: NodeId): NodeId[] {
    const visited = new Set<NodeId>();
    const queue = [startNodeId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const dependent of this.graph.getDependents(current)) {
        if (!visited.has(dependent)) {
          visited.add(dependent);
          queue.push(dependent);
        }
      }
    }

    return Array.from(visited);
  }
}
