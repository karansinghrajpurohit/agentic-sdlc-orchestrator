/**
 * ArchitectureAgent: designs the system architecture based on analyzed requirements.
 *
 * Produces component specs, API contracts, database schema, and records
 * all key decisions with rationale and alternatives considered.
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { ArchitectureDesign, RequirementsAnalysis } from '../../shared/types/AgentTypes';
import { WORKFLOW_CONSTANTS } from '../../shared/constants/WorkflowConstants';

const SYSTEM_PROMPT = `You are a principal software architect designing a production-grade system.
Design decisions must be:
- Specific and justified (not generic "use microservices")
- Accompanied by alternatives considered and trade-offs
- Appropriate to the actual scale and complexity of the requirement
- Following SOLID principles, clean architecture, and separation of concerns

For a URL shortener: favor simplicity and operational clarity over over-engineering.`;

export class ArchitectureAgent extends BaseAgent {
  public constructor() {
    super(StageId.ARCHITECTURE);
  }

  public async design(
    requirements: RequirementsAnalysis,
    techStack: string,
  ): Promise<ArchitectureDesign> {
    const userPrompt = `Design the architecture for this system.

NORMALIZED REQUIREMENT: ${requirements.normalizedRequirement}

TASKS TO SUPPORT:
${requirements.tasks.map((t) => `- ${t.title}: ${t.description}`).join('\n')}

TECH STACK: ${techStack}

Return a JSON object matching this exact schema:
{
  "components": [
    {
      "name": "string",
      "responsibility": "string",
      "interfaces": ["string"],
      "dependencies": ["string"]
    }
  ],
  "dataFlow": "string - describe how data flows through the system",
  "apiContracts": [
    {
      "method": "POST|GET|PUT|DELETE|PATCH",
      "path": "string",
      "description": "string",
      "requestSchema": "string - JSON schema or description",
      "responseSchema": "string - JSON schema or description",
      "statusCodes": { "200": "description", "400": "description" }
    }
  ],
  "databaseSchema": "string - SQL CREATE TABLE statements",
  "keyDecisions": [
    {
      "decision": "string",
      "rationale": "string",
      "alternatives": ["string"],
      "tradeOffs": ["string"]
    }
  ],
  "diagramAscii": "string - ASCII component diagram",
  "suggestedFiles": [
    {
      "filePath": "src/app-name/services/MyService.ts",
      "description": "what this file does in one sentence",
      "language": "typescript"
    }
  ]
}

IMPORTANT for suggestedFiles:
- Use the EXACT tech stack from the requirement — only include files for packages that are installed
- Each filePath must be a valid relative path with no spaces, no path traversal
- Component name must NOT appear in the filePath — use a clean descriptive filename
- Include one test file: tests/unit/<app>/<ServiceName>.test.ts
- Maximum 15 files total`;

    return this.invokeWithStructuredOutput<ArchitectureDesign>(
      SYSTEM_PROMPT,
      userPrompt,
      WORKFLOW_CONSTANTS.DEFAULT_AGENT_MAX_TOKENS,
    );
  }
}
