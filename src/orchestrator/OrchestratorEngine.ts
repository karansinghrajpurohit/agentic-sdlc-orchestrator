/**
 * OrchestratorEngine: the top-level composition root.
 *
 * This class wires every layer together and exposes a single
 * run(scenarioConfig) method. It does NOT contain business logic —
 * that lives in stages and agents. Its job is instantiation and wiring.
 *
 * Design principle (from assessment): "Agents execute under defined autonomy
 * boundaries; humans own oversight, approvals, and final quality."
 * This class enforces that boundary by requiring an IApprovalGate on
 * every node marked requiresApproval: true.
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';

import { DependencyGraph, DagExecutor } from './dag';
import { WorkflowContext, DecisionLineage, ContextSerializer } from './context';
import { IApprovalGate, CliApprovalGate, SafeStop } from './governance';
import { RetryPolicy, FallbackHandler, RollbackController, ResilienceCoordinator } from './resilience';
import { AuditLogger, MetricsCollector, TraceContext } from './observability';
import { ChangeDetector, ImpactAnalyzer, Replanner } from './replanning';
import type { OrchestratorEventBus } from '../dashboard/OrchestratorEventBus';

import {
  ScenarioType,
  WorkflowResult,
  WorkflowOutcome,
  NodeId,
  StageId,
  ApprovalPriority,
} from '../shared/types/WorkflowTypes';
import { DagNodeConfig } from '../shared/types/StageTypes';
import { NodeState } from '../shared/types/WorkflowTypes';
import { CLI_COLORS } from '../shared/constants/WorkflowConstants';

export interface ScenarioConfig {
  readonly requirement: string;
  readonly scenarioType: ScenarioType;
  /** Override the approval gate — useful for tests using MockApprovalGate */
  readonly approvalGate?: IApprovalGate;
  /** Skip human approvals entirely (for non-interactive demo runs) */
  readonly autoApprove?: boolean;
  /** Optional event bus — when provided, streams real-time events to the dashboard */
  readonly eventBus?: OrchestratorEventBus;
}

dotenv.config();

export class OrchestratorEngine {
  /**
   * Entry point for all three scenarios.
   * Builds the DAG for the given scenario type and executes it.
   */
  public async run(config: ScenarioConfig): Promise<WorkflowResult> {
    const trace = new TraceContext();
    const workflowId = trace.workflowId;

    this.printBanner(config.scenarioType, workflowId);

    // --- Infrastructure ---
    const auditLogger = new AuditLogger(workflowId, trace.traceId, undefined, config.eventBus);
    const metrics = new MetricsCollector();
    const context = new WorkflowContext(workflowId, config.scenarioType, config.requirement);
    const lineage = new DecisionLineage(workflowId);

    // --- Resilience ---
    const retryPolicy = new RetryPolicy();
    const fallbackHandler = new FallbackHandler();
    const rollbackController = new RollbackController();
    const resilience = new ResilienceCoordinator(retryPolicy, fallbackHandler, rollbackController);

    // --- Governance ---
    const approvalGate = config.approvalGate ?? (config.autoApprove ? this.buildAutoApproveGate() : new CliApprovalGate());

    // --- DAG construction ---
    const graph = new DependencyGraph();
    const stageRegistry = this.buildStages(
      config.scenarioType,
      lineage,
      auditLogger,
      resilience,
    );

    this.buildDag(graph, config.scenarioType);

    // Emit full DAG structure to dashboard so UI can render nodes before execution starts
    if (config.eventBus) {
      config.eventBus.publish({
        type: 'dag:structure',
        workflowId,
        scenarioType: config.scenarioType,
        requirement: config.requirement,
        nodes: Array.from(graph.getAllNodes().values()).map((n) => ({
          id: n.config.id,
          stageId: n.config.stageId,
          label: n.config.label,
          requiresApproval: n.config.requiresApproval,
          approvalPriority: n.config.approvalPriority,
        })),
        edges: graph.getAllEdges().map((e) => ({ from: e.from, to: e.to, label: e.label })),
      });
    }

    // --- Executor ---
    const executor = new DagExecutor(
      graph,
      stageRegistry,
      approvalGate,
      context,
      auditLogger,
      metrics,
      resilience,
      config.eventBus,
    );

    // --- Safe stop signal handler ---
    const safeStop = new SafeStop(executor, context, lineage, auditLogger);
    safeStop.register();

    // --- Re-planning ---
    const changeDetector = new ChangeDetector();
    const impactAnalyzer = new ImpactAnalyzer(graph);
    const _replanner = new Replanner(changeDetector, impactAnalyzer, lineage, auditLogger);

    auditLogger.logEvent('WORKFLOW_STARTED', {
      workflowId,
      scenarioType: config.scenarioType,
      requirement: config.requirement,
      autoApprove: config.autoApprove ?? false,
    });

    // --- Execute ---
    // All agent-generated files go into generated/<workflowId>/ — isolated per run,
    // never mixed with the orchestrator's own source code.
    const outputDir = path.join(process.cwd(), 'generated', workflowId);
    const baseInput = {
      workflowId,
      traceId: trace.traceId,
      scenarioType: config.scenarioType,
      requirement: config.requirement,
      outputDir,
      priorContext: {},
    };

    const summary = await executor.execute(baseInput);

    safeStop.deregister();

    // --- Results ---
    const metricsSummary = metrics.buildSummary();
    const outcome = this.determineOutcome(summary);

    // Save context for resumability
    const savedContextPath = await ContextSerializer.save(context, lineage);

    // Write a latest.json pointer so Brownfield/Ambiguous scenarios can find the
    // most recent Greenfield output directory without needing a workflowId
    const generatedRoot = path.join(process.cwd(), 'generated');
    const fs = await import('fs');
    fs.mkdirSync(generatedRoot, { recursive: true });
    fs.writeFileSync(
      path.join(generatedRoot, 'latest.json'),
      JSON.stringify({
        workflowId,
        scenarioType: config.scenarioType,
        outputDir: outputDir.replace(process.cwd(), '.'),
        completedAt: new Date().toISOString(),
        outcome,
      }, null, 2),
    );

    // Store relative paths — absolute paths leak machine-specific info (username, company folder)
    const relativeContextPath = savedContextPath.replace(process.cwd(), '.');
    const relativeOutputDir = outputDir.replace(process.cwd(), '.');

    auditLogger.logEvent('WORKFLOW_COMPLETED', {
      outcome,
      metrics: metricsSummary,
      savedContextPath: relativeContextPath,
      outputDir: relativeOutputDir,
    });
    auditLogger.close();

    const result: WorkflowResult = {
      workflowId,
      scenarioType: config.scenarioType,
      outcome,
      stageResults: context.getAllOutputs() as never,
      metrics: metricsSummary,
      auditLogPath: auditLogger.getLogPath().replace(process.cwd(), '.'),
      outputDir: relativeOutputDir,
    };

    // Notify dashboard that workflow is complete
    if (config.eventBus) {
      config.eventBus.publish({
        type: 'workflow:complete',
        outcome,
        metrics: {
          type: 'metrics:update',
          successRate: metricsSummary.successRate,
          totalRetries: metricsSummary.totalRetries,
          totalExecutionMs: metricsSummary.totalExecutionMs,
          completedStages: metricsSummary.successfulStages,
          totalStages: metricsSummary.totalStages,
          failedStages: metricsSummary.failedStages,
        },
        auditLogPath: result.auditLogPath,
      });
    }

    this.printSummary(result, lineage);
    return result;
  }

  /** Builds the stage registry — maps NodeId → IStage instance */
  private buildStages(
    scenarioType: ScenarioType,
    lineage: DecisionLineage,
    auditLogger: AuditLogger,
    resilience: ResilienceCoordinator,
  ): Map<NodeId, import('./stages/IStage').IStage> {
    // Lazy imports to keep the constructor fast
    const {
      RequirementsStage,
      ArchitectureStage,
      RiskAssessmentStage,
      CodebaseScanStage,
      ImplementationStage,
      TestingStage,
      DocumentationStage,
      ReleaseReadinessStage,
    } = require('./stages');

    const registry = new Map<NodeId, import('./stages/IStage').IStage>();

    registry.set('requirements', new RequirementsStage(lineage, auditLogger));
    registry.set('risk-assessment', new RiskAssessmentStage(lineage, auditLogger));
    registry.set('architecture', new ArchitectureStage(lineage, auditLogger));
    registry.set('implementation', new ImplementationStage(lineage, auditLogger, resilience, 'implementation'));
    registry.set('testing', new TestingStage(lineage, auditLogger));
    registry.set('documentation', new DocumentationStage(lineage, auditLogger));
    registry.set('release-gate', new ReleaseReadinessStage(lineage, auditLogger));

    if (scenarioType === ScenarioType.BROWNFIELD) {
      registry.set('codebase-scan', new CodebaseScanStage(lineage, auditLogger));
    }

    return registry;
  }

  /** Builds the DAG structure for the given scenario type */
  private buildDag(graph: DependencyGraph, scenarioType: ScenarioType): void {
    const requiresApproval = (id: NodeId, label: string, priority: ApprovalPriority, desc: string): DagNodeConfig => ({
      id,
      stageId: id as StageId,
      label,
      dependencies: [],
      requiresApproval: true,
      approvalPriority: priority,
      approvalDescription: desc,
      maxRetries: 2,
      rollbackOnFailure: false,
      canParallelize: false,
    });

    const node = (id: NodeId, label: string, stageId: StageId, parallel = false): DagNodeConfig => ({
      id,
      stageId,
      label,
      dependencies: [],
      requiresApproval: false,
      maxRetries: 2,
      rollbackOnFailure: false,
      canParallelize: parallel,
    });

    if (scenarioType === ScenarioType.GREENFIELD) {
      this.buildGreenfieldDag(graph, node, requiresApproval);
    } else if (scenarioType === ScenarioType.BROWNFIELD) {
      this.buildBrownfieldDag(graph, node, requiresApproval);
    } else {
      this.buildAmbiguousDag(graph, node, requiresApproval);
    }
  }

  private buildGreenfieldDag(
    graph: DependencyGraph,
    node: (id: NodeId, label: string, stageId: StageId, parallel?: boolean) => DagNodeConfig,
    requiresApproval: (id: NodeId, label: string, priority: ApprovalPriority, desc: string) => DagNodeConfig,
  ): void {
    // Level 0: Requirements
    graph.addNode(node('requirements', 'Requirements Analysis', StageId.REQUIREMENTS));
    // Level 1: Risk + Architecture run in PARALLEL — no approval needed, they only analyse/design
    graph.addNode({ ...node('risk-assessment', 'Risk Assessment', StageId.RISK_ASSESSMENT, true) });
    graph.addNode({ ...node('architecture', 'System Architecture', StageId.ARCHITECTURE, true) });
    // Level 2: Implementation — approval fires HERE so engineer reviews the completed architecture
    //          before any code is written to disk (the high-impact irreversible action)
    graph.addNode({
      ...requiresApproval('implementation', 'Code Generation', ApprovalPriority.HIGH,
        'Architecture design is complete — review it above, then approve to start code generation'),
      stageId: StageId.IMPLEMENTATION,
      rollbackOnFailure: true,
    });
    // Level 3: Testing
    graph.addNode(node('testing', 'Test Generation & Execution', StageId.TESTING));
    // Level 4: Documentation
    graph.addNode(node('documentation', 'Documentation Generation', StageId.DOCUMENTATION));
    // Level 5: Release Gate — runs checklist FIRST, then shows engineer the report for approval
    graph.addNode({
      ...requiresApproval('release-gate', 'Release Readiness Gate', ApprovalPriority.CRITICAL,
        'Release readiness report is complete — review the checklist above, then approve or reject'),
      stageId: StageId.RELEASE_READINESS,
      approvalPosition: 'after',
    });

    // Edges
    graph.addEdge({ from: 'requirements', to: 'risk-assessment', label: 'requirements needed for risk analysis' });
    graph.addEdge({ from: 'requirements', to: 'architecture', label: 'requirements drive architecture' });
    graph.addEdge({ from: 'risk-assessment', to: 'implementation', label: 'risk mitigations inform implementation' });
    graph.addEdge({ from: 'architecture', to: 'implementation', label: 'architecture defines what to build' });
    graph.addEdge({ from: 'implementation', to: 'testing', label: 'tests validate implementation' });
    graph.addEdge({ from: 'testing', to: 'documentation', label: 'docs generated after tests pass' });
    graph.addEdge({ from: 'documentation', to: 'release-gate', label: 'release gate checks all outputs' });
  }

  private buildBrownfieldDag(
    graph: DependencyGraph,
    node: (id: NodeId, label: string, stageId: StageId, parallel?: boolean) => DagNodeConfig,
    requiresApproval: (id: NodeId, label: string, priority: ApprovalPriority, desc: string) => DagNodeConfig,
  ): void {
    graph.addNode(node('requirements', 'Requirements Analysis', StageId.REQUIREMENTS));
    graph.addNode(node('codebase-scan', 'Codebase Impact Scan', StageId.CODEBASE_SCAN));
    // Architecture runs without approval — engineer reviews the completed plan before code changes
    graph.addNode(node('architecture', 'Architecture Change Plan', StageId.ARCHITECTURE));
    // Approval fires here — engineer sees completed impact analysis + change plan before any file is modified
    graph.addNode({
      ...requiresApproval('implementation', 'Incremental Code Changes', ApprovalPriority.HIGH,
        'Impact analysis and change plan are complete — review them above, then approve to modify existing code'),
      stageId: StageId.IMPLEMENTATION,
      rollbackOnFailure: true,
    });
    graph.addNode(node('testing', 'Regression + New Tests', StageId.TESTING));
    graph.addNode(node('documentation', 'Documentation Update', StageId.DOCUMENTATION));
    graph.addNode({
      ...requiresApproval('release-gate', 'Release Readiness Gate', ApprovalPriority.CRITICAL,
        'Release readiness report is complete — review the checklist above, then approve or reject'),
      stageId: StageId.RELEASE_READINESS,
      approvalPosition: 'after',
    });

    graph.addEdge({ from: 'requirements', to: 'codebase-scan' });
    graph.addEdge({ from: 'codebase-scan', to: 'architecture', label: 'scan results inform change plan' });
    graph.addEdge({ from: 'architecture', to: 'implementation' });
    graph.addEdge({ from: 'implementation', to: 'testing' });
    graph.addEdge({ from: 'testing', to: 'documentation' });
    graph.addEdge({ from: 'documentation', to: 'release-gate' });
  }

  private buildAmbiguousDag(
    graph: DependencyGraph,
    node: (id: NodeId, label: string, stageId: StageId, parallel?: boolean) => DagNodeConfig,
    requiresApproval: (id: NodeId, label: string, priority: ApprovalPriority, desc: string) => DagNodeConfig,
  ): void {
    // Ambiguous: requirements stage surfaces interpretations — human MUST pick one before proceeding
    // This is approval AFTER requirements runs (approvalPosition: 'after') so engineer sees the interpretations
    graph.addNode({
      ...requiresApproval('requirements', 'Requirements Clarification', ApprovalPriority.HIGH,
        'Multiple interpretations found — review them above and approve to proceed with the recommended one'),
      stageId: StageId.REQUIREMENTS,
      approvalPosition: 'after',
    });
    // Risk + Architecture run in PARALLEL after interpretation is chosen — no approval (same as Greenfield)
    graph.addNode({ ...node('risk-assessment', 'Risk Assessment', StageId.RISK_ASSESSMENT, true) });
    graph.addNode({ ...node('architecture', 'Architecture for Chosen Interpretation', StageId.ARCHITECTURE, true) });
    // Approval on Implementation AFTER architecture completes — engineer reviews design before code is written
    graph.addNode({
      ...requiresApproval('implementation', 'Implementation', ApprovalPriority.HIGH,
        'Architecture for the chosen interpretation is complete — review it above, then approve to start code generation'),
      stageId: StageId.IMPLEMENTATION,
      rollbackOnFailure: true,
    });
    graph.addNode(node('testing', 'Testing', StageId.TESTING));
    graph.addNode(node('documentation', 'Documentation', StageId.DOCUMENTATION));
    graph.addNode({
      ...requiresApproval('release-gate', 'Release Gate', ApprovalPriority.CRITICAL,
        'Release readiness report is complete — review the checklist above, then approve or reject'),
      stageId: StageId.RELEASE_READINESS,
      approvalPosition: 'after',
    });

    graph.addEdge({ from: 'requirements', to: 'risk-assessment' });
    graph.addEdge({ from: 'requirements', to: 'architecture' });
    graph.addEdge({ from: 'risk-assessment', to: 'implementation' });
    graph.addEdge({ from: 'architecture', to: 'implementation' });
    graph.addEdge({ from: 'implementation', to: 'testing' });
    graph.addEdge({ from: 'testing', to: 'documentation' });
    graph.addEdge({ from: 'documentation', to: 'release-gate' });
  }

  private buildAutoApproveGate(): IApprovalGate {
    const { ApprovalDecision } = require('../shared/types/WorkflowTypes');
    return {
      async requestApproval(request) {
        // eslint-disable-next-line no-console
        console.log(`${CLI_COLORS.DIM}[AutoApprove] Approved: ${request.stageId}${CLI_COLORS.RESET}`);
        return {
          decision: ApprovalDecision.APPROVED,
          decidedBy: 'auto-approve',
          decidedAt: new Date().toISOString(),
        };
      },
    };
  }

  private determineOutcome(
    summary: import('./dag/types').DagExecutionSummary,
  ): WorkflowOutcome {
    if (summary.failed.length === 0 && summary.rolledBack.length === 0) {
      return WorkflowOutcome.SUCCESS;
    }
    if (summary.rolledBack.length > 0) return WorkflowOutcome.ROLLED_BACK;
    if (summary.completed.length > 0) return WorkflowOutcome.PARTIAL_SUCCESS;
    return WorkflowOutcome.FAILED;
  }

  private printBanner(scenarioType: ScenarioType, workflowId: string): void {
    const border = '═'.repeat(60);
    // eslint-disable-next-line no-console
    console.log(`\n${CLI_COLORS.CYAN}${border}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.CYAN}${CLI_COLORS.BRIGHT}  AGENTIC SDLC ORCHESTRATOR${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.CYAN}  Scenario: ${scenarioType}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.CYAN}  Workflow: ${workflowId}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.CYAN}${border}${CLI_COLORS.RESET}\n`);
  }

  private printSummary(result: WorkflowResult, lineage: DecisionLineage): void {
    const border = '─'.repeat(60);
    const outcomeColor = result.outcome === WorkflowOutcome.SUCCESS ? CLI_COLORS.GREEN : CLI_COLORS.RED;
    // eslint-disable-next-line no-console
    console.log(`\n${CLI_COLORS.CYAN}${border}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.BRIGHT}  WORKFLOW COMPLETE${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`  Outcome  : ${outcomeColor}${result.outcome}${CLI_COLORS.RESET}`);
    // eslint-disable-next-line no-console
    console.log(`  Duration : ${(result.metrics.totalExecutionMs / 1000).toFixed(1)}s`);
    // eslint-disable-next-line no-console
    console.log(`  Stages   : ${result.metrics.successfulStages}/${result.metrics.totalStages} succeeded`);
    // eslint-disable-next-line no-console
    console.log(`  Retries  : ${result.metrics.totalRetries}`);
    // eslint-disable-next-line no-console
    console.log(`  Decisions: ${lineage.getAll().length} recorded`);
    // eslint-disable-next-line no-console
    console.log(`  Audit log: ${result.auditLogPath}`);
    // eslint-disable-next-line no-console
    console.log(`  Output   : ${result.outputDir}`);
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.CYAN}${border}${CLI_COLORS.RESET}\n`);
  }
}
