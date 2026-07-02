/**
 * WorkflowContext: the shared state bus for a single workflow run.
 *
 * Every stage reads prior outputs from here and writes its own output here.
 * This is what enables non-linear, stateful execution — stages don't call
 * each other; they communicate through this shared context.
 *
 * Thread-safety note: Node.js is single-threaded so concurrent Promise.all
 * calls are safe here — no mutex needed.
 */

import { NodeId, StageId, StageOutput, ScenarioType, WorkflowId } from '../../shared/types/WorkflowTypes';

export interface WorkflowContextSnapshot {
  readonly workflowId: WorkflowId;
  readonly scenarioType: ScenarioType;
  readonly requirement: string;
  readonly stageOutputs: Record<string, StageOutput>;
  readonly metadata: Record<string, unknown>;
}

export class WorkflowContext {
  private readonly stageOutputs: Map<StageId, StageOutput> = new Map();
  private readonly allOutputs: Map<NodeId, unknown> = new Map();
  private readonly metadata: Map<string, unknown> = new Map();

  public constructor(
    public readonly workflowId: WorkflowId,
    public readonly scenarioType: ScenarioType,
    public readonly requirement: string,
  ) {}

  /** Store the output of a completed stage */
  public setStageOutput(stageId: StageId, output: StageOutput): void {
    this.stageOutputs.set(stageId, output);
    this.allOutputs.set(stageId as unknown as NodeId, output);
  }

  /** Retrieve a specific stage's output for downstream use */
  public getStageOutput(stageId: StageId): StageOutput | undefined {
    return this.stageOutputs.get(stageId);
  }

  /** Returns all outputs keyed by NodeId — used by entry gates */
  public getAllOutputs(): Map<NodeId, unknown> {
    return new Map(this.allOutputs);
  }

  /** Store arbitrary metadata (e.g. ambiguity choices, brownfield impact list) */
  public setMetadata(key: string, value: unknown): void {
    this.metadata.set(key, value);
  }

  public getMetadata<T>(key: string): T | undefined {
    return this.metadata.get(key) as T | undefined;
  }

  /** Produces a plain serializable snapshot — used by gates and ContextSerializer */
  public getSnapshot(): Record<string, unknown> {
    const outputs: Record<string, StageOutput> = {};
    for (const [stageId, output] of this.stageOutputs) {
      outputs[stageId] = output;
    }
    return {
      workflowId: this.workflowId,
      scenarioType: this.scenarioType,
      requirement: this.requirement,
      stageOutputs: outputs,
      metadata: Object.fromEntries(this.metadata),
    };
  }

  /** True if a stage has completed and its output is available */
  public hasOutput(stageId: StageId): boolean {
    return this.stageOutputs.has(stageId);
  }
}
