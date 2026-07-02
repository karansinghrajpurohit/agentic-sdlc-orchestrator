/**
 * Greenfield scenario: build the URL shortener service from scratch.
 *
 * This scenario demonstrates:
 * - Requirement decomposition into actionable tasks
 * - Parallel Risk Assessment + Architecture stages
 * - Human approval checkpoint before architecture is accepted
 * - Implementation code generation via LLM
 * - Test generation + execution
 * - Documentation generation
 * - Final release gate with human sign-off
 *
 * Run: npm run scenario:greenfield
 * Run (no approval prompts): AUTO_APPROVE=true npm run scenario:greenfield
 */

import * as dotenv from 'dotenv';
import { OrchestratorEngine } from '../orchestrator/OrchestratorEngine';
import { ScenarioType } from '../shared/types/WorkflowTypes';

dotenv.config();

const REQUIREMENT = `
Build a URL shortener REST API service using TypeScript, Express.js, and SQLite (better-sqlite3).

TECHNOLOGY CONSTRAINTS (strictly follow these — do not introduce Redis, Pino, Prometheus, GeoIP, OpenTelemetry, or any other external dependencies):
- Runtime: Node.js 20 + TypeScript strict mode
- Framework: Express.js
- Database: SQLite via better-sqlite3 (already installed)
- Validation: Zod (already installed)
- Testing: Jest + Supertest (already installed)
- NO Redis, NO Pino, NO Prometheus, NO external services — use console or winston for logging

Core functionality:
- POST /api/urls — accept a long URL, return a shortened URL with a unique 7-char base62 short code
- GET /:code — redirect to the original URL (HTTP 301), record the click
- DELETE /api/urls/:code — deactivate a short URL
- Support optional custom aliases (e.g. POST body: { originalUrl, customAlias })
- Support optional URL expiration dates

Analytics:
- GET /api/urls/:code/analytics — return total clicks, clicks by day, top referrers

Reliability:
- Rate limiting using express-rate-limit (already installed)
- Input validation using Zod at all API boundaries
- Graceful error responses for expired, not-found, and invalid inputs
- Centralized error handler middleware

Deliverable: a fully working Express app in src/url-shortener/ that runs with: npx ts-node src/url-shortener/server.ts
`.trim();

async function main(): Promise<void> {
  const engine = new OrchestratorEngine();

  const result = await engine.run({
    requirement: REQUIREMENT,
    scenarioType: ScenarioType.GREENFIELD,
    autoApprove: process.env.AUTO_APPROVE === 'true',
  });

  process.exit(result.outcome === 'SUCCESS' ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('Greenfield scenario failed:', err);
  process.exit(1);
});
