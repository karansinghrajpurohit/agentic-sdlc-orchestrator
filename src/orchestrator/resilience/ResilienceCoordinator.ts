/**
 * ResilienceCoordinator: single entry point for all resilience concerns.
 *
 * Composes RetryPolicy, FallbackHandler, and RollbackController.
 * DagExecutor calls this instead of the individual components directly,
 * keeping the executor free of resilience branching logic (SRP).
 */

import { NodeId, StageId, StageInput, StageOutput } from '../../shared/types/WorkflowTypes';
import { RetryPolicy } from './RetryPolicy';
import { FallbackHandler } from './FallbackHandler';
import { RollbackController } from './RollbackController';

export class ResilienceCoordinator {
  public constructor(
    private readonly retryPolicy: RetryPolicy,
    private readonly fallbackHandler: FallbackHandler,
    private readonly rollbackController: RollbackController,
  ) {}

  /**
   * Executes an operation with full resilience:
   * 1. Retry with exponential backoff
   * 2. If retries exhausted, try fallback if registered
   * 3. If no fallback, rethrow for the caller to handle
   */
  public async executeWithResilience(
    nodeId: NodeId,
    stageId: StageId,
    operation: () => Promise<StageOutput>,
    maxRetries: number,
    input?: StageInput,
  ): Promise<StageOutput> {
    const customPolicy = new RetryPolicy(maxRetries);

    try {
      const { result } = await customPolicy.execute(nodeId, stageId, operation);
      return result;
    } catch (retryError) {
      if (this.fallbackHandler.hasFallback(stageId) && input) {
        return this.fallbackHandler.execute(stageId, input, retryError as Error);
      }
      throw retryError;
    }
  }

  /** Delegates rollback to the RollbackController */
  public async rollback(nodeId: NodeId, stageId: StageId): Promise<void> {
    await this.rollbackController.rollback(nodeId, stageId);
  }

  /** Exposes snapshot registration for stages that write files */
  public takeSnapshot(
    nodeId: NodeId,
    stageId: StageId,
    output: unknown,
    files: string[],
  ): void {
    this.rollbackController.takeSnapshot(nodeId, stageId, output, files);
  }
}
