/**
 * Brownfield scenario: add custom alias support to the existing URL shortener.
 *
 * This scenario demonstrates:
 * - CR#3 Codebase Reasoning: CodebaseScanStage reads existing files, identifies impacted modules
 * - Impact analysis: which routes/services/DB schema must change
 * - Human approval before modifying existing production code
 * - Incremental code changes (not full regeneration)
 * - Regression tests alongside new feature tests
 * - Documentation update (not full rewrite)
 *
 * PREREQUISITE: Run greenfield scenario first to have existing code to modify.
 *
 * Run: npm run scenario:brownfield
 */

import * as dotenv from 'dotenv';
import { OrchestratorEngine } from '../orchestrator/OrchestratorEngine';
import { ScenarioType } from '../shared/types/WorkflowTypes';

dotenv.config();

const REQUIREMENT = `
Enhancement to the existing URL shortener service:

The service currently generates random short codes only.
Add support for custom aliases with the following requirements:

1. Allow users to specify a custom alias when creating a short URL
   - POST /api/urls body: { "originalUrl": "...", "customAlias": "my-link" }
   - Custom aliases: 3-50 characters, alphanumeric and hyphens only
   - Must be globally unique (no collision with existing short codes or aliases)

2. Resolve custom aliases the same way as short codes
   - GET /my-link must redirect identically to GET /xK7mN2q

3. Display custom alias in the response
   - Response: { "shortCode": "xK7mN2q", "shortUrl": "...", "customAlias": "my-link" }

4. Return 409 Conflict if the requested alias is already taken

This is an additive change — existing short codes and redirects must continue working unchanged.
`.trim();

async function main(): Promise<void> {
  const engine = new OrchestratorEngine();

  const result = await engine.run({
    requirement: REQUIREMENT,
    scenarioType: ScenarioType.BROWNFIELD,
    autoApprove: process.env.AUTO_APPROVE === 'true',
  });

  process.exit(result.outcome === 'SUCCESS' || result.outcome === 'PARTIAL_SUCCESS' ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('Brownfield scenario failed:', err);
  process.exit(1);
});
