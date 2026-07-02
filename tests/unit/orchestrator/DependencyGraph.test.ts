import { DependencyGraph } from '../../../src/orchestrator/dag/DependencyGraph';
import { CyclicDependencyError } from '../../../src/shared/errors/OrchestratorError';
import { StageId, NodeState } from '../../../src/shared/types/WorkflowTypes';
import { ApprovalPriority } from '../../../src/shared/types/WorkflowTypes';

function makeNodeConfig(id: string, stageId: StageId = StageId.REQUIREMENTS) {
  return {
    id,
    stageId,
    label: id,
    dependencies: [],
    requiresApproval: false,
    maxRetries: 2,
    rollbackOnFailure: false,
    canParallelize: false,
  };
}

describe('DependencyGraph', () => {
  let graph: DependencyGraph;

  beforeEach(() => {
    graph = new DependencyGraph();
  });

  describe('addNode', () => {
    it('registers a node successfully', () => {
      graph.addNode(makeNodeConfig('n1'));
      expect(graph.getNode('n1')).toBeDefined();
    });

    it('throws if a duplicate node id is added', () => {
      graph.addNode(makeNodeConfig('n1'));
      expect(() => graph.addNode(makeNodeConfig('n1'))).toThrow("Node with id 'n1' already registered");
    });

    it('initializes node state to PENDING', () => {
      graph.addNode(makeNodeConfig('n1'));
      expect(graph.getNode('n1')?.state).toBe(NodeState.PENDING);
    });
  });

  describe('addEdge', () => {
    it('registers an edge between two existing nodes', () => {
      graph.addNode(makeNodeConfig('a'));
      graph.addNode(makeNodeConfig('b'));
      graph.addEdge({ from: 'a', to: 'b' });
      expect(graph.getDependencies('b')).toContain('a');
    });

    it('throws if source node does not exist', () => {
      graph.addNode(makeNodeConfig('b'));
      expect(() => graph.addEdge({ from: 'nonexistent', to: 'b' })).toThrow("Edge source node 'nonexistent' not found");
    });

    it('throws if target node does not exist', () => {
      graph.addNode(makeNodeConfig('a'));
      expect(() => graph.addEdge({ from: 'a', to: 'nonexistent' })).toThrow("Edge target node 'nonexistent' not found");
    });
  });

  describe('computeExecutionLevels', () => {
    it('assigns level 0 to nodes with no dependencies', () => {
      graph.addNode(makeNodeConfig('root'));
      const levels = graph.computeExecutionLevels();
      expect(levels[0].nodeIds).toContain('root');
      expect(levels[0].level).toBe(0);
    });

    it('assigns correct levels for a linear chain', () => {
      graph.addNode(makeNodeConfig('a'));
      graph.addNode(makeNodeConfig('b'));
      graph.addNode(makeNodeConfig('c'));
      graph.addEdge({ from: 'a', to: 'b' });
      graph.addEdge({ from: 'b', to: 'c' });

      const levels = graph.computeExecutionLevels();
      expect(levels).toHaveLength(3);
      expect(levels[0].nodeIds).toContain('a');
      expect(levels[1].nodeIds).toContain('b');
      expect(levels[2].nodeIds).toContain('c');
    });

    it('groups parallel nodes at the same level', () => {
      graph.addNode(makeNodeConfig('root'));
      graph.addNode(makeNodeConfig('parallel1'));
      graph.addNode(makeNodeConfig('parallel2'));
      graph.addEdge({ from: 'root', to: 'parallel1' });
      graph.addEdge({ from: 'root', to: 'parallel2' });

      const levels = graph.computeExecutionLevels();
      const level1 = levels.find((l) => l.level === 1);
      expect(level1?.nodeIds).toContain('parallel1');
      expect(level1?.nodeIds).toContain('parallel2');
    });

    it('throws CyclicDependencyError on a cycle', () => {
      graph.addNode(makeNodeConfig('a'));
      graph.addNode(makeNodeConfig('b'));
      graph.addEdge({ from: 'a', to: 'b' });
      graph.addEdge({ from: 'b', to: 'a' });

      expect(() => graph.computeExecutionLevels()).toThrow(CyclicDependencyError);
    });

    it('handles diamond dependency correctly', () => {
      graph.addNode(makeNodeConfig('a'));
      graph.addNode(makeNodeConfig('b'));
      graph.addNode(makeNodeConfig('c'));
      graph.addNode(makeNodeConfig('d'));
      graph.addEdge({ from: 'a', to: 'b' });
      graph.addEdge({ from: 'a', to: 'c' });
      graph.addEdge({ from: 'b', to: 'd' });
      graph.addEdge({ from: 'c', to: 'd' });

      const levels = graph.computeExecutionLevels();
      // d must be at a higher level than both b and c
      const levelD = levels.find((l) => l.nodeIds.includes('d'))?.level ?? -1;
      const levelB = levels.find((l) => l.nodeIds.includes('b'))?.level ?? 0;
      const levelC = levels.find((l) => l.nodeIds.includes('c'))?.level ?? 0;
      expect(levelD).toBeGreaterThan(levelB);
      expect(levelD).toBeGreaterThan(levelC);
    });
  });
});
