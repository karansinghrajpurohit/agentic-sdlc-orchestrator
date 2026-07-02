/**
 * RiskAssessmentAgent: satisfies CR#6 — identifies risks, trade-offs,
 * and failure scenarios, then proposes mitigations.
 *
 * Runs in parallel with ArchitectureAgent so it doesn't block the critical path.
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { RiskAssessment, RequirementsAnalysis } from '../../shared/types/AgentTypes';

const SYSTEM_PROMPT = `You are a senior engineer performing a risk assessment.

Assess risks across these categories:
- SECURITY: authentication, authorization, injection, data exposure
- RELIABILITY: single points of failure, cascading failures, data loss scenarios
- PERFORMANCE: bottlenecks under load, N+1 queries, memory leaks
- COMPLIANCE: data retention, PII handling, audit requirements
- OPERATIONAL: deployment complexity, observability gaps, runbook gaps

Be specific — name the exact component or code pattern that creates each risk.`;

export class RiskAssessmentAgent extends BaseAgent {
  public constructor() {
    super(StageId.RISK_ASSESSMENT);
  }

  public async assess(requirements: RequirementsAnalysis): Promise<RiskAssessment> {
    const userPrompt = `Perform a risk assessment for this system being built.

REQUIREMENT: ${requirements.normalizedRequirement}

TASKS:
${requirements.tasks.map((t) => `- ${t.title}: ${t.description}`).join('\n')}

Return a JSON object:
{
  "risks": [
    {
      "id": "R001",
      "title": "string",
      "description": "string - specific, not vague",
      "probability": "LOW|MEDIUM|HIGH",
      "impact": "LOW|MEDIUM|HIGH|CRITICAL",
      "category": "SECURITY|RELIABILITY|PERFORMANCE|COMPLIANCE|OPERATIONAL"
    }
  ],
  "mitigations": [
    {
      "riskId": "R001",
      "strategy": "string",
      "implementation": "string - specific code or config change"
    }
  ],
  "overallRiskLevel": "LOW|MEDIUM|HIGH|CRITICAL"
}`;

    return this.invokeWithStructuredOutput<RiskAssessment>(SYSTEM_PROMPT, userPrompt);
  }
}
