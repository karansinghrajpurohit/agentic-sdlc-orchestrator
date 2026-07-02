/**
 * SafeStop: handles OS signals and programmatic stop requests.
 *
 * On SIGINT/SIGTERM, instead of crashing mid-stage, we signal the executor
 * to finish its current stage and halt before starting the next one.
 * State is persisted so the run can be resumed.
 */

import { DagExecutor } from '../dag/DagExecutor';
import { WorkflowContext } from '../context/WorkflowContext';
import { DecisionLineage } from '../context/DecisionLineage';
import { ContextSerializer } from '../context/ContextSerializer';
import { AuditLogger } from '../observability/AuditLogger';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export class SafeStop {
  private isRegistered: boolean = false;

  public constructor(
    private readonly executor: DagExecutor,
    private readonly context: WorkflowContext,
    private readonly lineage: DecisionLineage,
    private readonly auditLogger: AuditLogger,
  ) {}

  /** Registers OS signal handlers for graceful shutdown */
  public register(): void {
    if (this.isRegistered) return;

    process.on('SIGINT', () => void this.handleStop('SIGINT'));
    process.on('SIGTERM', () => void this.handleStop('SIGTERM'));

    this.isRegistered = true;
  }

  /** Deregisters signal handlers after workflow completes normally */
  public deregister(): void {
    process.removeAllListeners('SIGINT');
    process.removeAllListeners('SIGTERM');
    this.isRegistered = false;
  }

  private async handleStop(signal: string): Promise<void> {
    // eslint-disable-next-line no-console
    console.log(
      `\n${CLI_COLORS.YELLOW}[SafeStop] ${signal} received — finishing current stage then halting...${CLI_COLORS.RESET}`,
    );

    this.executor.requestSafeStop();
    this.auditLogger.logEvent('SAFE_STOP_SIGNAL', { signal });

    // Persist context so the run can be resumed
    const savedPath = await ContextSerializer.save(this.context, this.lineage);
    // eslint-disable-next-line no-console
    console.log(
      `${CLI_COLORS.YELLOW}[SafeStop] Context saved to ${savedPath}${CLI_COLORS.RESET}`,
    );
    // eslint-disable-next-line no-console
    console.log(
      `${CLI_COLORS.YELLOW}[SafeStop] Resume with: WORKFLOW_ID=${this.context.workflowId}${CLI_COLORS.RESET}\n`,
    );
  }
}
