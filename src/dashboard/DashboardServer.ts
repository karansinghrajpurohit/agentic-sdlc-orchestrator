/**
 * DashboardServer: Express server powering the orchestrator dashboard.
 *
 * Routes:
 *   GET  /                    — serves dashboard HTML
 *   GET  /events              — SSE stream of orchestrator events
 *   POST /api/run             — starts a workflow run (body: { scenarioType, requirement })
 *   POST /api/approve/:id     — resolves an approval checkpoint (body: { decision, comment })
 *   GET  /api/status          — returns current run status
 *
 * SSE format: each message is `data: <JSON>\n\n` (standard EventSource format).
 * The browser connects once and receives all events for the lifetime of the run.
 */

import express, { Request, Response } from 'express';
import * as path from 'path';
import * as http from 'http';
import { OrchestratorEventBus, OrchestratorEvent } from './OrchestratorEventBus';
import { WebApprovalGate } from './WebApprovalGate';
import { OrchestratorEngine } from '../orchestrator/OrchestratorEngine';
import { ScenarioType, ApprovalDecision } from '../shared/types/WorkflowTypes';
import { CLI_COLORS } from '../shared/constants/WorkflowConstants';

interface RunStatus {
  isRunning: boolean;
  workflowId: string | null;
  scenarioType: string | null;
  outcome: string | null;
}

export class DashboardServer {
  private readonly app: express.Express;
  private readonly bus: OrchestratorEventBus;
  private readonly approvalGate: WebApprovalGate;
  /** Active SSE response objects — one per connected browser tab */
  private readonly sseClients: Set<Response> = new Set();
  /** All events since last run start — replayed to newly connecting clients */
  private eventReplay: OrchestratorEvent[] = [];
  private status: RunStatus = { isRunning: false, workflowId: null, scenarioType: null, outcome: null };

  public constructor(
    private readonly port: number = 4000,
  ) {
    this.bus = new OrchestratorEventBus();
    this.approvalGate = new WebApprovalGate(this.bus);
    this.app = express();
    this.configureMiddleware();
    this.configureRoutes();
    this.subscribeToBus();
  }

  public start(): http.Server {
    const server = this.app.listen(this.port, () => {
      // eslint-disable-next-line no-console
      console.log(
        `\n${CLI_COLORS.CYAN}${CLI_COLORS.BRIGHT}  Orchestrator Dashboard running at http://localhost:${this.port}${CLI_COLORS.RESET}\n`,
      );
    });
    return server;
  }

  /** Expose the bus so OrchestratorEngine can publish to it */
  public getEventBus(): OrchestratorEventBus {
    return this.bus;
  }

  private configureMiddleware(): void {
    this.app.use(express.json());
    this.app.use(express.static(path.join(__dirname, 'public')));
  }

  private configureRoutes(): void {
    // SSE endpoint — browser connects here for real-time events
    this.app.get('/events', (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.flushHeaders();

      // Replay all events from current run so late-joining clients get full state
      for (const event of this.eventReplay) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }

      // If running but no dag:structure in replay (server restarted mid-run),
      // send a synthetic reconnect notice so the UI shows something
      const hasDagStructure = this.eventReplay.some((e) => e.type === 'dag:structure');
      if (this.status.isRunning && !hasDagStructure) {
        res.write(`data: ${JSON.stringify({
          type: 'audit:entry',
          eventType: 'WORKFLOW_RUNNING',
          metadata: { message: 'Workflow is running — DAG structure will appear when next stage starts' },
          timestamp: new Date().toISOString(),
        })}\n\n`);
      }

      // Send current status as synthetic event
      res.write(`data: ${JSON.stringify({ type: 'status:sync', status: this.status })}\n\n`);

      this.sseClients.add(res);

      req.on('close', () => {
        this.sseClients.delete(res);
      });
    });

    // Start a workflow run
    this.app.post('/api/run', (req: Request, res: Response): void => {
      if (this.status.isRunning) {
        res.status(409).json({ error: 'A workflow is already running' });
        return;
      }

      const { scenarioType, requirement } = req.body as {
        scenarioType?: string;
        requirement?: string;
      };

      const validScenarios = Object.values(ScenarioType) as string[];
      if (!scenarioType || !validScenarios.includes(scenarioType)) {
        res.status(400).json({ error: `scenarioType must be one of: ${validScenarios.join(', ')}` });
        return;
      }

      // Start run asynchronously — do not await
      void this.startRun(scenarioType as ScenarioType, requirement);
      res.json({ message: 'Workflow started', scenarioType });
    });

    // Resolve an approval checkpoint
    this.app.post('/api/approve/:approvalId', (req: Request, res: Response): void => {
      const { decision, comment } = req.body as { decision?: string; comment?: string };
      const validDecisions = Object.values(ApprovalDecision) as string[];

      if (!decision || !validDecisions.includes(decision)) {
        res.status(400).json({ error: `decision must be one of: ${validDecisions.join(', ')}` });
        return;
      }

      const resolved = this.approvalGate.resolveApproval(
        req.params.approvalId,
        decision as ApprovalDecision,
        comment,
      );

      if (!resolved) {
        res.status(404).json({ error: 'Approval not found or already resolved' });
        return;
      }

      res.json({ message: 'Approval resolved', decision });
    });

    // Current run status
    this.app.get('/api/status', (_req: Request, res: Response) => {
      res.json(this.status);
    });
  }

  private async startRun(scenarioType: ScenarioType, customRequirement?: string): Promise<void> {
    this.status = { isRunning: true, workflowId: null, scenarioType, outcome: null };
    this.eventReplay = [];

    const requirementMap: Record<ScenarioType, string> = {
      [ScenarioType.GREENFIELD]: 'Build a URL shortener service with core APIs, analytics, and reliability features.',
      [ScenarioType.BROWNFIELD]: 'Add custom alias support to the existing URL shortener service.',
      [ScenarioType.AMBIGUOUS]: 'Make the URL shortener service more reliable.',
    };

    const requirement = customRequirement?.trim() || requirementMap[scenarioType];
    const engine = new OrchestratorEngine();

    try {
      const result = await engine.run({
        requirement,
        scenarioType,
        approvalGate: this.approvalGate,
        eventBus: this.bus,
      });

      this.status = {
        isRunning: false,
        workflowId: result.workflowId,
        scenarioType,
        outcome: result.outcome,
      };
    } catch (error) {
      this.status = {
        isRunning: false,
        workflowId: null,
        scenarioType,
        outcome: 'FAILED',
      };
      this.broadcast({
        type: 'audit:entry',
        eventType: 'WORKFLOW_ERROR',
        metadata: { error: error instanceof Error ? error.message : String(error) },
        timestamp: new Date().toISOString(),
      });
    }
  }

  /** Forward all bus events to all SSE clients and append to replay buffer */
  private subscribeToBus(): void {
    this.bus.onEvent((event) => {
      this.eventReplay.push(event);
      this.broadcast(event);
    });
  }

  private broadcast(event: OrchestratorEvent): void {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.sseClients) {
      client.write(data);
    }
  }
}
