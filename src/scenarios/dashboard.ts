/**
 * dashboard.ts: starts the Orchestrator Dashboard web server.
 *
 * Run: npm run scenario:dashboard
 *
 * Then open http://localhost:4000 in your browser.
 * Select a scenario, click Run, and watch the DAG execute in real time.
 * Approval checkpoints pause execution and show a modal — click Approve to continue.
 */

import * as dotenv from 'dotenv';
import { DashboardServer } from '../dashboard/DashboardServer';

dotenv.config();

const PORT = parseInt(process.env.DASHBOARD_PORT ?? '4000', 10);

const server = new DashboardServer(PORT);
server.start();
