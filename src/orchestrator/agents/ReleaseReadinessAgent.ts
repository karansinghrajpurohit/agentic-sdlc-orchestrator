/**
 * ReleaseReadinessAgent: generates the release gate checklist.
 *
 * This is the final stage gate before the workflow is considered complete.
 * It verifies that all SDLC stages produced acceptable outputs and
 * flags any gaps that must be resolved before shipping.
 */

import { BaseAgent } from './BaseAgent';
import { StageId, StageOutput } from '../../shared/types/WorkflowTypes';
import { WORKFLOW_CONSTANTS } from '../../shared/constants/WorkflowConstants';

export interface ReleaseReadinessReport {
  readonly isReadyToRelease: boolean;
  readonly checklist: ChecklistItem[];
  readonly blockers: string[];
  readonly warnings: string[];
  readonly summary: string;
}

export interface ChecklistItem {
  readonly category: string;
  readonly item: string;
  readonly status: 'PASS' | 'FAIL' | 'WARN' | 'SKIP';
  readonly evidence: string;
}

const SYSTEM_PROMPT = `You are a release engineer reviewing a deployment for production readiness.

A service is NOT ready to release if:
- Tests are failing or coverage is below threshold
- Security risks are unmitigated
- Setup documentation is missing
- API contracts are undefined
- No rollback plan exists

Be conservative — a failed release is worse than a delayed one.`;

export class ReleaseReadinessAgent extends BaseAgent {
  public constructor() {
    super(StageId.RELEASE_READINESS);
  }

  public async assess(
    stageOutputs: Record<string, StageOutput>,
    workflowSummary: string,
  ): Promise<ReleaseReadinessReport> {
    const outputSummary = Object.entries(stageOutputs)
      .map(([stage, output]) =>
        `${stage}: ${output.success ? 'SUCCESS' : 'FAILED'} — ${output.summary}`,
      )
      .join('\n');

    const userPrompt = `Review all stage outputs and determine if this service is ready to release.

STAGE OUTCOMES:
${outputSummary}

WORKFLOW SUMMARY: ${workflowSummary}

Return a JSON object:
{
  "isReadyToRelease": true,
  "checklist": [
    {
      "category": "TESTING|SECURITY|DOCUMENTATION|OBSERVABILITY|DEPLOYMENT|ROLLBACK",
      "item": "string",
      "status": "PASS|FAIL|WARN|SKIP",
      "evidence": "string - specific evidence from stage outputs"
    }
  ],
  "blockers": ["list of FAIL items that must be resolved before releasing"],
  "warnings": ["list of WARN items that should be addressed"],
  "summary": "string - release recommendation with reasoning"
}`;

    return this.invokeWithStructuredOutput<ReleaseReadinessReport>(
      SYSTEM_PROMPT,
      userPrompt,
      WORKFLOW_CONSTANTS.DEFAULT_AGENT_MAX_TOKENS,
    );
  }
}
