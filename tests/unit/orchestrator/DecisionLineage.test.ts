import { DecisionLineage } from '../../../src/orchestrator/context/DecisionLineage';
import { StageId } from '../../../src/shared/types/WorkflowTypes';

describe('DecisionLineage', () => {
  let lineage: DecisionLineage;

  beforeEach(() => {
    lineage = new DecisionLineage('wf-test-001');
  });

  it('records a decision and returns it', () => {
    const decision = lineage.record(
      StageId.REQUIREMENTS,
      'Chose REST over GraphQL',
      'REST is simpler for CRUD operations and widely understood',
      ['GraphQL', 'gRPC'],
      ['REST has over-fetching issues at scale'],
    );

    expect(decision.stageId).toBe(StageId.REQUIREMENTS);
    expect(decision.description).toBe('Chose REST over GraphQL');
    expect(decision.rationale).toBe('REST is simpler for CRUD operations and widely understood');
    expect(decision.alternatives).toEqual(['GraphQL', 'gRPC']);
    expect(decision.id).toBeDefined();
    expect(decision.timestamp).toBeDefined();
  });

  it('throws if rationale is empty', () => {
    expect(() =>
      lineage.record(StageId.REQUIREMENTS, 'Some decision', '  ', [], []),
    ).toThrow('rationale is required');
  });

  it('getAll returns decisions in insertion order', () => {
    lineage.record(StageId.REQUIREMENTS, 'Decision A', 'Rationale A');
    lineage.record(StageId.ARCHITECTURE, 'Decision B', 'Rationale B');

    const all = lineage.getAll();
    expect(all).toHaveLength(2);
    expect(all[0].description).toBe('Decision A');
    expect(all[1].description).toBe('Decision B');
  });

  it('getByStage filters correctly', () => {
    lineage.record(StageId.REQUIREMENTS, 'Req decision', 'rationale');
    lineage.record(StageId.ARCHITECTURE, 'Arch decision', 'rationale');
    lineage.record(StageId.REQUIREMENTS, 'Another req decision', 'rationale');

    const reqDecisions = lineage.getByStage(StageId.REQUIREMENTS);
    expect(reqDecisions).toHaveLength(2);
    expect(reqDecisions.every((d) => d.stageId === StageId.REQUIREMENTS)).toBe(true);
  });

  it('toReport returns a non-empty human-readable string', () => {
    lineage.record(StageId.ARCHITECTURE, 'Use SQLite', 'Zero dependencies for local setup', ['PostgreSQL'], ['Does not scale horizontally']);
    const report = lineage.toReport();
    expect(report).toContain('Use SQLite');
    expect(report).toContain('Zero dependencies');
    expect(report).toContain('PostgreSQL');
  });

  it('returns "No decisions recorded" for empty lineage', () => {
    expect(lineage.toReport()).toBe('No decisions recorded.');
  });
});
