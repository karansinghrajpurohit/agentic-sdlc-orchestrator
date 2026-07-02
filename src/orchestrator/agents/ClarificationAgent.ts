/**
 * ClarificationAgent: used exclusively in the ambiguous scenario.
 *
 * When requirements cannot be normalized by the RequirementsAgent alone,
 * this agent surfaces N distinct interpretations and asks the human to
 * choose — enabling the dynamic sub-DAG construction that follows.
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { ClarificationResult } from '../../shared/types/AgentTypes';

const SYSTEM_PROMPT = `You are a senior engineer clarifying ambiguous requirements.

When a requirement is vague, do not guess — surface the interpretations explicitly.
Each interpretation should be:
- Distinct (not variations of the same thing)
- Actionable (an engineer can build it)
- Scoped (you can estimate its complexity)

Recommend one interpretation based on industry best practice for the context.`;

export class ClarificationAgent extends BaseAgent {
  public constructor() {
    super(StageId.REQUIREMENTS);
  }

  public async clarify(
    ambiguousRequirement: string,
    systemContext: string,
  ): Promise<ClarificationResult> {
    const userPrompt = `This requirement is ambiguous. Surface the possible interpretations.

AMBIGUOUS REQUIREMENT: ${ambiguousRequirement}

SYSTEM CONTEXT: ${systemContext}

Return a JSON object:
{
  "originalRequirement": "${ambiguousRequirement}",
  "interpretations": [
    {
      "index": 1,
      "title": "string - short title",
      "description": "string - what this interpretation means in concrete engineering terms",
      "impliedScope": ["list of features/changes required"],
      "estimatedComplexity": "LOW|MEDIUM|HIGH"
    }
  ],
  "recommendedInterpretation": 1
}

Provide exactly 3 interpretations.`;

    return this.invokeWithStructuredOutput<ClarificationResult>(SYSTEM_PROMPT, userPrompt);
  }
}
