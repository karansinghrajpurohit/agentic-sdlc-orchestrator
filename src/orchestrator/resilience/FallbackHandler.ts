/**
 * FallbackHandler: provides degraded-but-safe alternatives when a stage fails
 * after exhausting retries.
 *
 * Fallbacks are registered per-stage. If no fallback is registered,
 * the failure propagates to the caller for rollback decision.
 */

import { StageId, StageOutput, StageInput, ArtifactType } from '../../shared/types/WorkflowTypes';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

type FallbackFn = (input: StageInput, error: Error) => Promise<StageOutput>;

export class FallbackHandler {
  private readonly fallbacks: Map<StageId, FallbackFn> = new Map();

  /** Registers a fallback for a given stage */
  public register(stageId: StageId, fallback: FallbackFn): void {
    this.fallbacks.set(stageId, fallback);
  }

  /** True if a fallback is available for the given stage */
  public hasFallback(stageId: StageId): boolean {
    return this.fallbacks.has(stageId);
  }

  /**
   * Executes the registered fallback for the stage.
   * The fallback must return a StageOutput marked with success: false
   * so downstream gates know the output is degraded.
   */
  public async execute(
    stageId: StageId,
    input: StageInput,
    originalError: Error,
  ): Promise<StageOutput> {
    const fallback = this.fallbacks.get(stageId);
    if (!fallback) {
      throw new Error(`No fallback registered for stage ${stageId}`);
    }

    // eslint-disable-next-line no-console
    console.log(
      `${CLI_COLORS.MAGENTA}[FallbackHandler]${CLI_COLORS.RESET} ` +
      `Executing fallback for ${stageId} after: ${originalError.message}`,
    );

    return fallback(input, originalError);
  }

  /**
   * Builds a standard "documentation fallback" output — used when
   * the Documentation stage fails to generate content. Returns a
   * skeleton that the engineer can complete manually.
   */
  public static buildSkeletonOutput(stageId: StageId, reason: string): StageOutput {
    return {
      stageId,
      success: false,
      artifacts: [
        {
          type: ArtifactType.DOCUMENTATION,
          name: 'fallback-placeholder.md',
          content: `# ${stageId} Output (Fallback)\n\n> **Note:** This is a fallback skeleton generated because the stage failed.\n> Reason: ${reason}\n\nPlease complete this document manually.\n`,
        },
      ],
      decisions: [],
      summary: `Fallback output for ${stageId} — stage failed: ${reason}`,
      executionMs: 0,
    };
  }
}
