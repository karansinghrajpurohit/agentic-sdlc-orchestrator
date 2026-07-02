/**
 * RetryPolicy: bounded exponential backoff retry logic.
 *
 * Keeps retry mechanics isolated from the caller — DagExecutor just calls
 * executeWithResilience() and RetryPolicy handles the "when to retry" logic.
 */

import { NodeId, StageId } from '../../shared/types/WorkflowTypes';
import { StageExecutionError } from '../../shared/errors/OrchestratorError';
import { WORKFLOW_CONSTANTS } from '../../shared/constants/WorkflowConstants';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export class RetryPolicy {
  public constructor(
    private readonly maxRetries: number = WORKFLOW_CONSTANTS.DEFAULT_MAX_RETRIES,
    private readonly baseDelayMs: number = WORKFLOW_CONSTANTS.RETRY_BASE_DELAY_MS,
    private readonly backoffMultiplier: number = WORKFLOW_CONSTANTS.RETRY_BACKOFF_MULTIPLIER,
    private readonly maxDelayMs: number = WORKFLOW_CONSTANTS.RETRY_MAX_DELAY_MS,
  ) {}

  /**
   * Executes the operation, retrying on failure with exponential backoff.
   * Throws StageExecutionError after exhausting all retries.
   */
  public async execute<T>(
    nodeId: NodeId,
    stageId: StageId,
    operation: () => Promise<T>,
    onRetry?: (attempt: number, error: Error) => void,
  ): Promise<{ result: T; retriesUsed: number }> {
    let lastError: Error = new Error('Unknown error');

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const result = await operation();
        return { result, retriesUsed: attempt };
      } catch (error) {
        lastError = error as Error;

        if (attempt === this.maxRetries) break;

        const delayMs = this.computeDelay(attempt);
        onRetry?.(attempt + 1, lastError);
        this.log(nodeId, stageId, attempt + 1, delayMs, lastError.message);
        await this.sleep(delayMs);
      }
    }

    throw new StageExecutionError(nodeId, stageId, this.maxRetries, lastError);
  }

  /** Computes delay with exponential backoff, capped at maxDelayMs */
  private computeDelay(attempt: number): number {
    return Math.min(
      this.baseDelayMs * Math.pow(this.backoffMultiplier, attempt),
      this.maxDelayMs,
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private log(nodeId: NodeId, stageId: StageId, attempt: number, delayMs: number, error: string): void {
    // eslint-disable-next-line no-console
    console.log(
      `${CLI_COLORS.YELLOW}[RetryPolicy]${CLI_COLORS.RESET} ` +
      `${stageId} (${nodeId}) attempt ${attempt}/${this.maxRetries} ` +
      `— retrying in ${delayMs}ms. Error: ${error}`,
    );
  }
}
