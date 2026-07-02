/**
 * DependencyGraph: builds and validates the workflow DAG.
 *
 * Responsibilities (SRP):
 * - Accept node and edge registrations
 * - Validate for cycles (topological sort)
 * - Compute execution levels for parallel scheduling
 * - Expose readonly graph structure to the executor
 *
 * This class does NOT execute anything — that is DagExecutor's concern (SRP).
 */

import { NodeId } from '../../shared/types/WorkflowTypes';
import { DagNodeConfig, DagEdge, EntryGate, ExitGate } from '../../shared/types/StageTypes';
import { CyclicDependencyError } from '../../shared/errors/OrchestratorError';
import { DagNode, ExecutionLevel } from './types';
import { NodeState } from '../../shared/types/WorkflowTypes';

export class DependencyGraph {
  private readonly nodes: Map<NodeId, DagNode> = new Map();
  private readonly edges: DagEdge[] = [];

  /** Register a node. Throws if a node with the same ID already exists. */
  public addNode(
    config: DagNodeConfig,
    entryGate?: EntryGate,
    exitGate?: ExitGate,
  ): void {
    if (this.nodes.has(config.id)) {
      throw new Error(`Node with id '${config.id}' already registered in graph`);
    }
    this.nodes.set(config.id, {
      config,
      state: NodeState.PENDING,
      retryCount: 0,
      entryGate,
      exitGate,
    });
  }

  /** Register a directed edge (dependency). Both nodes must already be registered. */
  public addEdge(edge: DagEdge): void {
    if (!this.nodes.has(edge.from)) {
      throw new Error(`Edge source node '${edge.from}' not found in graph`);
    }
    if (!this.nodes.has(edge.to)) {
      throw new Error(`Edge target node '${edge.to}' not found in graph`);
    }
    this.edges.push(edge);
  }

  /**
   * Validates the graph and computes execution levels.
   * Level 0 = nodes with no dependencies (run first).
   * Nodes at the same level can run in parallel.
   *
   * Throws CyclicDependencyError if any cycle is detected.
   */
  public computeExecutionLevels(): ExecutionLevel[] {
    const inDegree = this.computeInDegrees();
    const levelMap = new Map<NodeId, number>();
    const queue: NodeId[] = [];

    // Kahn's algorithm — seed with zero in-degree nodes
    for (const [nodeId, degree] of inDegree) {
      if (degree === 0) {
        queue.push(nodeId);
        levelMap.set(nodeId, 0);
      }
    }

    let processedCount = 0;

    while (queue.length > 0) {
      const current = queue.shift()!;
      processedCount++;

      for (const edge of this.edges) {
        if (edge.from !== current) continue;

        const newLevel = (levelMap.get(current) ?? 0) + 1;
        const existingLevel = levelMap.get(edge.to) ?? 0;
        levelMap.set(edge.to, Math.max(existingLevel, newLevel));

        const newDegree = (inDegree.get(edge.to) ?? 0) - 1;
        inDegree.set(edge.to, newDegree);

        if (newDegree === 0) {
          queue.push(edge.to);
        }
      }
    }

    // If we didn't process all nodes, there is a cycle
    if (processedCount !== this.nodes.size) {
      const cycle = this.detectCyclePath();
      throw new CyclicDependencyError(cycle);
    }

    return this.groupNodesByLevel(levelMap);
  }

  /** Returns the live node object for mutation by the executor */
  public getNode(nodeId: NodeId): DagNode | undefined {
    return this.nodes.get(nodeId);
  }

  /** Returns all nodes as an immutable snapshot for reporting */
  public getAllNodes(): ReadonlyMap<NodeId, DagNode> {
    return this.nodes;
  }

  /** Returns all edges for display in architecture diagrams */
  public getAllEdges(): readonly DagEdge[] {
    return this.edges;
  }

  /** Returns the direct dependencies (parent node IDs) for a given node */
  public getDependencies(nodeId: NodeId): NodeId[] {
    return this.edges.filter((e) => e.to === nodeId).map((e) => e.from);
  }

  /** Returns nodes that directly depend on the given node (children) */
  public getDependents(nodeId: NodeId): NodeId[] {
    return this.edges.filter((e) => e.from === nodeId).map((e) => e.to);
  }

  /** Computes in-degree for every node (number of incoming edges) */
  private computeInDegrees(): Map<NodeId, number> {
    const inDegree = new Map<NodeId, number>();
    for (const nodeId of this.nodes.keys()) {
      inDegree.set(nodeId, 0);
    }
    for (const edge of this.edges) {
      inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
    }
    return inDegree;
  }

  /** Groups nodes into levels based on their computed level values */
  private groupNodesByLevel(levelMap: Map<NodeId, number>): ExecutionLevel[] {
    const levelGroups = new Map<number, NodeId[]>();

    for (const [nodeId, level] of levelMap) {
      const group = levelGroups.get(level) ?? [];
      group.push(nodeId);
      levelGroups.set(level, group);
    }

    return Array.from(levelGroups.entries())
      .sort(([a], [b]) => a - b)
      .map(([level, nodeIds]) => ({
        level,
        nodeIds,
        isComplete: false,
      }));
  }

  /** DFS-based cycle detection — returns the cycle path for error reporting */
  private detectCyclePath(): NodeId[] {
    const visited = new Set<NodeId>();
    const stack = new Set<NodeId>();
    const cyclePath: NodeId[] = [];

    const dfs = (nodeId: NodeId): boolean => {
      visited.add(nodeId);
      stack.add(nodeId);

      for (const edge of this.edges) {
        if (edge.from !== nodeId) continue;
        if (!visited.has(edge.to)) {
          if (dfs(edge.to)) return true;
        } else if (stack.has(edge.to)) {
          cyclePath.push(edge.to);
          return true;
        }
      }

      stack.delete(nodeId);
      cyclePath.push(nodeId);
      return false;
    };

    for (const nodeId of this.nodes.keys()) {
      if (!visited.has(nodeId)) {
        dfs(nodeId);
      }
    }

    return cyclePath.reverse();
  }
}
