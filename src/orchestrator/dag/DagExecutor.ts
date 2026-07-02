/**
 * DagExecutor: traverses the dependency graph and executes stages.
 *
 * Key behaviours (directly from assessment CR#4):
 * - Runs nodes at the same level in parallel (Promise.all per level)
 * - Enforces entry gates before each stage starts
 * - Enforces exit gates after each stage completes
 * - Delegates human approval to the injected IApprovalGate (DIP)
 * - Delegates retry/fallback/rollback to the injected ResilienceCoordinator (DIP)
 * - Preserves all outputs in WorkflowContext for downstream stages
 * - Emits structured events to AuditLogger at every state transition
 */

import { NodeId, NodeState, StageInput, StageOutput } from '../../shared/types/WorkflowTypes';
import { ApprovalDecision } from '../../shared/types/WorkflowTypes';
import { IApprovalGate } from '../governance/IApprovalGate';
import { WorkflowContext } from '../context/WorkflowContext';
import { AuditLogger } from '../observability/AuditLogger';
import { MetricsCollector } from '../observability/MetricsCollector';
import { ResilienceCoordinator } from '../resilience/ResilienceCoordinator';
import { IStage } from '../stages/IStage';
import { DependencyGraph } from './DependencyGraph';
import { DagExecutionSummary, ExecutionLevel } from './types';
import {
  GateFailedError,
  ApprovalDeniedError,
  SafeStopError,
} from '../../shared/errors/OrchestratorError';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';
import type { OrchestratorEventBus } from '../../dashboard/OrchestratorEventBus';

export class DagExecutor {
  /** Signals an in-progress run should halt gracefully at the next safe point */
  private safeStopRequested: boolean = false;

  public constructor(
    private readonly graph: DependencyGraph,
    private readonly stageRegistry: Map<NodeId, IStage>,
    private readonly approvalGate: IApprovalGate,
    private readonly context: WorkflowContext,
    private readonly auditLogger: AuditLogger,
    private readonly metrics: MetricsCollector,
    private readonly resilience: ResilienceCoordinator,
    /** Optional event bus — when present, emits real-time node state changes to the dashboard */
    private readonly eventBus?: OrchestratorEventBus,
  ) {}

  /**
   * Executes the full DAG level by level.
   * Nodes within a level run in parallel; levels are sequential.
   */
  public async execute(baseInput: StageInput): Promise<DagExecutionSummary> {
    const levels = this.graph.computeExecutionLevels();
    const summary: DagExecutionSummary = {
      totalNodes: this.graph.getAllNodes().size,
      completed: [],
      failed: [],
      skipped: [],
      rolledBack: [],
      executionOrderByLevel: levels,
    };

    this.log(`Starting DAG execution — ${levels.length} levels, ${summary.totalNodes} nodes`, 'info');

    for (const level of levels) {
      if (this.safeStopRequested) {
        await this.handleSafeStop(level, summary);
        break;
      }

      await this.executeLevel(level, baseInput, summary);

      // Halt if safe-stop was triggered during this level (e.g. approval deferred)
      if (this.safeStopRequested) {
        break;
      }

      // Halt if any node in this level failed — approval denied/deferred always halts,
      // rollbackOnFailure=true also triggers rollback before halting
      const levelHasFailure = level.nodeIds.some((id) => {
        const node = this.graph.getNode(id);
        return node?.state === NodeState.FAILED;
      });

      if (levelHasFailure) {
        const needsRollback = level.nodeIds.some((id) => {
          const node = this.graph.getNode(id);
          return node?.state === NodeState.FAILED && node.config.rollbackOnFailure;
        });
        if (needsRollback) {
          await this.rollbackCompletedNodes(summary.completed);
        }
        break;
      }
    }

    return summary;
  }

  /** Request a graceful halt — current stage completes, no new stages start */
  public requestSafeStop(): void {
    this.safeStopRequested = true;
    this.auditLogger.logEvent('SAFE_STOP_REQUESTED', { timestamp: new Date().toISOString() });
  }

  /** Executes all nodes in a level concurrently */
  private async executeLevel(
    level: ExecutionLevel,
    baseInput: StageInput,
    summary: DagExecutionSummary,
  ): Promise<void> {
    this.log(`Level ${level.level}: executing [${level.nodeIds.join(', ')}] in parallel`, 'info');

    const nodeExecutions = level.nodeIds.map((nodeId) =>
      this.executeNode(nodeId, baseInput, summary),
    );

    await Promise.all(nodeExecutions);
    level.isComplete = true;
  }

  /** Full lifecycle for a single node: gate → approval → stage → gate → emit */
  private async executeNode(
    nodeId: NodeId,
    baseInput: StageInput,
    summary: DagExecutionSummary,
  ): Promise<void> {
    const node = this.graph.getNode(nodeId);
    if (!node) return;

    const stage = this.stageRegistry.get(nodeId);
    if (!stage) {
      this.log(`No stage registered for node ${nodeId} — skipping`, 'warn');
      node.state = NodeState.SKIPPED;
      summary.skipped.push(nodeId);
      return;
    }

    try {
      // 1. Entry gate check
      node.state = NodeState.WAITING_ENTRY_GATE;
      this.emitNodeState(nodeId);
      this.checkEntryGate(nodeId);

      // 2. Pre-stage approval (default) — engineer approves before stage runs
      if (node.config.requiresApproval && node.config.approvalPosition !== 'after') {
        node.state = NodeState.WAITING_APPROVAL;
        this.emitNodeState(nodeId);
        await this.requestApproval(nodeId);
      }

      // 3. Build stage input from accumulated context
      node.state = NodeState.RUNNING;
      node.startedAt = new Date().toISOString();
      this.metrics.recordStageStart(nodeId, node.config.stageId);
      this.auditLogger.logEvent('STAGE_STARTED', { nodeId, stageId: node.config.stageId });
      this.emitNodeState(nodeId);

      const input: StageInput = {
        ...baseInput,
        priorContext: this.context.getSnapshot(),
      };

      // 4. Execute stage with resilience (retry + fallback)
      const output = await this.resilience.executeWithResilience(
        nodeId,
        node.config.stageId,
        () => stage.execute(input),
        node.config.maxRetries,
      );

      // 5. If stage returned success:false, treat as a failure so DAG halts
      if (!output.success) {
        throw new Error(output.summary);
      }

      // 6. Exit gate check
      this.checkExitGate(nodeId, output);

      // 6b. Post-stage approval — fires after stage runs so engineer sees the output
      if (node.config.requiresApproval && node.config.approvalPosition === 'after') {
        // Temporarily commit output to context so buildContextSummary can read it
        this.context.setStageOutput(node.config.stageId, output);
        node.state = NodeState.WAITING_APPROVAL;
        this.emitNodeState(nodeId);
        await this.requestApproval(nodeId);
      }

      // 7. Commit output to context and mark complete
      node.output = output;
      node.state = NodeState.COMPLETED;
      node.completedAt = new Date().toISOString();
      this.context.setStageOutput(node.config.stageId, output);
      this.metrics.recordStageComplete(nodeId, node.config.stageId, output.executionMs, node.retryCount);
      this.auditLogger.logEvent('STAGE_COMPLETED', {
        nodeId,
        stageId: node.config.stageId,
        artifacts: output.artifacts.length,
        decisions: output.decisions.length,
      });
      this.emitNodeState(nodeId, output.executionMs);
      this.emitMetrics();

      summary.completed.push(nodeId);
      this.printStageResult(nodeId, node.config.label, true);
    } catch (error) {
      await this.handleNodeFailure(nodeId, error as Error, summary);
    }
  }

  /** Evaluates the entry gate; throws GateFailedError on failure */
  private checkEntryGate(nodeId: NodeId): void {
    const node = this.graph.getNode(nodeId)!;
    if (!node.entryGate) return;

    const priorOutputs = this.context.getAllOutputs();
    const failure = node.entryGate.check(priorOutputs);

    if (failure) {
      throw new GateFailedError(nodeId, node.config.stageId, 'entry', failure);
    }
  }

  /** Evaluates the exit gate on the stage's output; throws on failure */
  private checkExitGate(nodeId: NodeId, output: StageOutput): void {
    const node = this.graph.getNode(nodeId)!;
    if (!node.exitGate) return;

    const failure = node.exitGate.check(output);
    if (failure) {
      throw new GateFailedError(nodeId, node.config.stageId, 'exit', failure);
    }
  }

  /** Builds a human-readable summary of what the stage produced, to show in the approval modal */
  private buildContextSummary(nodeId: NodeId): string {
    const node = this.graph.getNode(nodeId)!;
    const deps = this.graph.getDependencies(nodeId);
    const lines: string[] = [`Approving: ${node.config.label}\n`];

    for (const depId of deps) {
      const depNode = this.graph.getNode(depId);
      if (!depNode?.output) continue;
      const output = depNode.output as { summary?: string; decisions?: Array<{ description: string; rationale: string }> };
      if (output.summary) {
        lines.push(`[${depNode.config.label}] ${output.summary}`);
      }
      if (output.decisions?.length) {
        lines.push('Key decisions:');
        output.decisions.slice(0, 3).forEach(d => {
          lines.push(`  • ${d.description}`);
          lines.push(`    Rationale: ${d.rationale}`);
        });
      }
    }

    return lines.join('\n');
  }

  /** Requests human approval and throws ApprovalDeniedError if rejected */
  private async requestApproval(nodeId: NodeId): Promise<void> {
    const node = this.graph.getNode(nodeId)!;
    const context = this.context.getSnapshot();
    const contextSummary = this.buildContextSummary(nodeId);

    this.auditLogger.logEvent('APPROVAL_REQUESTED', {
      nodeId,
      stageId: node.config.stageId,
      priority: node.config.approvalPriority,
    });

    const result = await this.approvalGate.requestApproval({
      nodeId,
      stageId: node.config.stageId,
      priority: node.config.approvalPriority!,
      description: node.config.approvalDescription ?? `Approve execution of stage: ${node.config.label}`,
      context,
      contextSummary,
    });

    this.auditLogger.logEvent('APPROVAL_DECIDED', {
      nodeId,
      decision: result.decision,
      comment: result.comment,
    });

    if (result.decision === ApprovalDecision.REJECTED) {
      throw new ApprovalDeniedError(nodeId, node.config.stageId, result.comment ?? 'No reason given');
    }

    if (result.decision === ApprovalDecision.DEFERRED) {
      throw new SafeStopError(`Approval deferred for stage ${node.config.stageId}`);
    }
  }

  /** Handles node failure: records, optionally rolls back, marks state */
  private async handleNodeFailure(
    nodeId: NodeId,
    error: Error,
    summary: DagExecutionSummary,
  ): Promise<void> {
    const node = this.graph.getNode(nodeId)!;
    node.state = NodeState.FAILED;
    node.lastError = error;
    node.completedAt = new Date().toISOString();

    this.metrics.recordStageFailure(nodeId, node.config.stageId, error.message);
    this.auditLogger.logEvent('STAGE_FAILED', {
      nodeId,
      stageId: node.config.stageId,
      error: error.message,
      retriesAttempted: node.retryCount,
    });
    this.emitNodeState(nodeId, undefined, error.message);
    this.emitMetrics();

    summary.failed.push(nodeId);
    this.printStageResult(nodeId, node.config.label, false, error.message);
  }

  /** Rolls back completed nodes in reverse order */
  private async rollbackCompletedNodes(completedNodeIds: NodeId[]): Promise<void> {
    const reversed = [...completedNodeIds].reverse();
    for (const nodeId of reversed) {
      const node = this.graph.getNode(nodeId);
      if (!node) continue;

      await this.resilience.rollback(nodeId, node.config.stageId);
      node.state = NodeState.ROLLED_BACK;
      this.auditLogger.logEvent('STAGE_ROLLED_BACK', { nodeId, stageId: node.config.stageId });
    }
  }

  /** Marks remaining nodes as safe-stopped and logs the event */
  private async handleSafeStop(
    currentLevel: ExecutionLevel,
    summary: DagExecutionSummary,
  ): Promise<void> {
    for (const nodeId of currentLevel.nodeIds) {
      const node = this.graph.getNode(nodeId);
      if (node && node.state === NodeState.PENDING) {
        node.state = NodeState.SAFE_STOPPED;
        summary.skipped.push(nodeId);
      }
    }
    this.auditLogger.logEvent('SAFE_STOP_COMPLETED', { skipped: summary.skipped });
  }

  /** Publishes current node state to the dashboard event bus if connected */
  private emitNodeState(nodeId: NodeId, executionMs?: number, error?: string): void {
    if (!this.eventBus) return;
    const node = this.graph.getNode(nodeId);
    if (!node) return;
    this.eventBus.publish({
      type: 'node:stateChange',
      nodeId,
      stageId: node.config.stageId,
      label: node.config.label,
      state: node.state,
      retryCount: node.retryCount,
      executionMs,
      error,
      timestamp: new Date().toISOString(),
    });
  }

  /** Publishes current aggregate metrics to the dashboard */
  private emitMetrics(): void {
    if (!this.eventBus) return;
    const summary = this.metrics.buildSummary();
    const nodes = Array.from(this.graph.getAllNodes().values());
    this.eventBus.publish({
      type: 'metrics:update',
      successRate: summary.successRate,
      totalRetries: summary.totalRetries,
      totalExecutionMs: summary.totalExecutionMs,
      completedStages: summary.successfulStages,
      totalStages: nodes.length,
      failedStages: summary.failedStages,
    });
  }

  private log(message: string, level: 'info' | 'warn' | 'error'): void {
    const color =
      level === 'error'
        ? CLI_COLORS.RED
        : level === 'warn'
          ? CLI_COLORS.YELLOW
          : CLI_COLORS.CYAN;
    // eslint-disable-next-line no-console
    console.log(`${color}[DagExecutor]${CLI_COLORS.RESET} ${message}`);
  }

  private printStageResult(nodeId: NodeId, label: string, success: boolean, error?: string): void {
    const icon = success ? `${CLI_COLORS.GREEN}✓${CLI_COLORS.RESET}` : `${CLI_COLORS.RED}✗${CLI_COLORS.RESET}`;
    const detail = error ? ` — ${CLI_COLORS.DIM}${error}${CLI_COLORS.RESET}` : '';
    // eslint-disable-next-line no-console
    console.log(`  ${icon} ${CLI_COLORS.BRIGHT}${label}${CLI_COLORS.RESET} [${nodeId}]${detail}`);
  }
}
