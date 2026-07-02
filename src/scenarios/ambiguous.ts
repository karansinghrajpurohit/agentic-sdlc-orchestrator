/**
 * Ambiguous scenario: "Make the URL shortener more reliable."
 *
 * This scenario demonstrates:
 * - CR#4: Ambiguity detection and clarification before any code is written
 * - ClarificationAgent surfaces 3 distinct interpretations
 * - Human approval checkpoint at requirements stage picks the interpretation
 * - Dynamic DAG construction based on the chosen interpretation
 * - The orchestrator cannot proceed until the ambiguity is resolved
 *
 * The 3 interpretations surfaced are:
 *   A) Rate limiting + circuit breaker + health endpoint (operational reliability)
 *   B) Database connection pooling + retry + read replicas (data layer reliability)
 *   C) Idempotent URL creation + duplicate detection + consistency guarantees (functional reliability)
 *
 * Run: npm run scenario:ambiguous
 */

import * as dotenv from 'dotenv';
import { OrchestratorEngine } from '../orchestrator/OrchestratorEngine';
import { ScenarioType } from '../shared/types/WorkflowTypes';

dotenv.config();

/** This is intentionally vague — the point is to show ambiguity handling */
const REQUIREMENT = `Make the URL shortener service more reliable.`;

async function main(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
AMBIGUOUS SCENARIO
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Requirement: "${REQUIREMENT}"

This requirement is intentionally ambiguous. The orchestrator
will detect the ambiguity, surface multiple interpretations,
and pause for your approval before proceeding.

Watch for the APPROVAL REQUIRED prompt — you will pick which
interpretation to implement.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);

  const engine = new OrchestratorEngine();

  const result = await engine.run({
    requirement: REQUIREMENT,
    scenarioType: ScenarioType.AMBIGUOUS,
    // Never auto-approve the ambiguous scenario — human MUST choose interpretation
    autoApprove: false,
  });

  process.exit(result.outcome === 'SUCCESS' || result.outcome === 'PARTIAL_SUCCESS' ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('Ambiguous scenario failed:', err);
  process.exit(1);
});
