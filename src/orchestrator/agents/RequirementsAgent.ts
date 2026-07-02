/**
 * RequirementsAgent: satisfies CR#1 and CR#2 from the assessment.
 *
 * Given a raw requirement string, this agent:
 * 1. Interprets intent and normalizes the requirement
 * 2. Identifies ambiguities and their impact
 * 3. Decomposes into actionable tasks with dependencies
 * 4. States assumptions and out-of-scope items explicitly
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { RequirementsAnalysis } from '../../shared/types/AgentTypes';

const SYSTEM_PROMPT = `You are a principal software engineer performing requirements analysis.
Your job is to transform a raw requirement into a structured engineering specification.

You must:
1. Normalize the requirement: clarify intent, remove ambiguity where possible
2. Flag remaining ambiguities with their impact level (LOW/MEDIUM/HIGH) and provide multiple interpretations
3. Decompose into atomic, actionable tasks with explicit dependencies
4. State all assumptions you are making
5. State what is explicitly out of scope

Be specific and precise. Vague requirements produce vague software.`;

export class RequirementsAgent extends BaseAgent {
  public constructor() {
    super(StageId.REQUIREMENTS);
  }

  public async analyze(requirement: string): Promise<RequirementsAnalysis> {
    const userPrompt = `Analyze this requirement and return a structured JSON analysis:

REQUIREMENT: ${requirement}

Return a JSON object matching this exact schema:
{
  "normalizedRequirement": "string - clear, unambiguous restatement",
  "ambiguities": [
    {
      "description": "string",
      "impact": "LOW|MEDIUM|HIGH",
      "interpretations": ["string"],
      "recommendedInterpretation": "string"
    }
  ],
  "tasks": [
    {
      "id": "T001",
      "title": "string",
      "description": "string",
      "stageId": "REQUIREMENTS|ARCHITECTURE|IMPLEMENTATION|TESTING|DOCUMENTATION|RELEASE_READINESS",
      "dependencies": ["T001"],
      "acceptanceCriteria": ["string"],
      "estimatedComplexity": "LOW|MEDIUM|HIGH"
    }
  ],
  "assumptions": ["string"],
  "outOfScope": ["string"]
}`;

    return this.invokeWithStructuredOutput<RequirementsAnalysis>(SYSTEM_PROMPT, userPrompt);
  }
}
