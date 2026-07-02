/**
 * CodebaseScanAgent: satisfies CR#3 — brownfield codebase reasoning.
 *
 * Given a list of existing files and a new requirement, this agent:
 * 1. Identifies all modules/APIs/data flows impacted by the change
 * 2. Describes the current architecture it infers from the code
 * 3. Flags components that need modification vs those that can be reused
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';

export interface CodebaseScanResult {
  readonly inferredArchitecture: string;
  readonly impactedFiles: ImpactedFile[];
  readonly safeToReuse: string[];
  readonly breakingChanges: string[];
  readonly recommendedApproach: string;
}

export interface ImpactedFile {
  readonly filePath: string;
  readonly reason: string;
  readonly changeType: 'MODIFY' | 'ADD' | 'DELETE' | 'REFACTOR';
  readonly risk: 'LOW' | 'MEDIUM' | 'HIGH';
}

const SYSTEM_PROMPT = `You are a senior engineer performing a brownfield impact analysis.

Given existing code and a new requirement, you must:
1. Understand the current architecture from the files provided
2. Identify every file that must change and explain exactly why
3. Flag any breaking changes to existing APIs or contracts
4. Recommend the safest implementation approach that minimizes blast radius`;

export class CodebaseScanAgent extends BaseAgent {
  public constructor() {
    super(StageId.CODEBASE_SCAN);
  }

  public async scan(
    existingFiles: Array<{ path: string; content: string }>,
    newRequirement: string,
  ): Promise<CodebaseScanResult> {
    const filesContext = existingFiles
      .slice(0, 10) // Limit to avoid context overflow
      .map((f) => `FILE: ${f.path}\n${f.content.slice(0, 500)}`)
      .join('\n\n---\n\n');

    const userPrompt = `Analyze the existing codebase and determine impact of the new requirement.

NEW REQUIREMENT: ${newRequirement}

EXISTING CODEBASE:
${filesContext}

Return a JSON object:
{
  "inferredArchitecture": "string - describe what you understand about the existing system",
  "impactedFiles": [
    {
      "filePath": "string",
      "reason": "string - specific reason this file must change",
      "changeType": "MODIFY|ADD|DELETE|REFACTOR",
      "risk": "LOW|MEDIUM|HIGH"
    }
  ],
  "safeToReuse": ["file paths that can be used as-is"],
  "breakingChanges": ["describe any breaking changes to existing contracts"],
  "recommendedApproach": "string - specific recommended implementation strategy"
}`;

    return this.invokeWithStructuredOutput<CodebaseScanResult>(SYSTEM_PROMPT, userPrompt);
  }
}
