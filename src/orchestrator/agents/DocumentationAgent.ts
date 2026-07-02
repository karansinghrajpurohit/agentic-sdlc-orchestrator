/**
 * DocumentationAgent: generates API docs, README sections, and setup instructions.
 *
 * Each doc artifact is generated in its own LLM call — same pattern as
 * ImplementationAgent — to avoid JSON truncation on large documentation outputs.
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { ArchitectureDesign, ImplementationPlan } from '../../shared/types/AgentTypes';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export interface DocumentationOutput {
  readonly apiSpec: string;
  readonly readmeSection: string;
  readonly setupInstructions: string;
  readonly openApiYaml: string;
}

const SYSTEM_PROMPT = `You are a technical writer producing production-grade documentation.
- Setup instructions must be complete — someone with no prior context must be able to run it
- API docs must include request/response examples with real values
- OpenAPI 3.0 spec must be valid YAML
- README is concise — decision-makers read the first 3 sections, engineers read the rest
Return ONLY the raw document content — no JSON wrapper, no markdown fences around the whole doc.`;

export class DocumentationAgent extends BaseAgent {
  public constructor() {
    super(StageId.DOCUMENTATION);
  }

  public async generate(
    architecture: ArchitectureDesign,
    implementation: ImplementationPlan,
  ): Promise<DocumentationOutput> {
    const context = `
API CONTRACTS:
${architecture.apiContracts.map((a) => `${a.method} ${a.path}: ${a.description}`).join('\n')}

COMPONENTS:
${architecture.components.map((c) => `${c.name}: ${c.responsibility}`).join('\n')}

IMPLEMENTATION SUMMARY: ${implementation.summary}`.trim();

    // Generate each doc artifact in its own call — avoids JSON truncation
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.DIM}[DocumentationAgent] Generating API spec...${CLI_COLORS.RESET}`);
    const apiSpecRaw = await this.invoke(SYSTEM_PROMPT,
      `Generate a markdown API reference with request/response examples for this URL shortener.\n\n${context}\n\nReturn only the markdown content.`);

    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.DIM}[DocumentationAgent] Generating README...${CLI_COLORS.RESET}`);
    const readmeRaw = await this.invoke(SYSTEM_PROMPT,
      `Generate a concise README section covering overview, features, and usage for this URL shortener.\n\n${context}\n\nReturn only the markdown content.`);

    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.DIM}[DocumentationAgent] Generating setup instructions...${CLI_COLORS.RESET}`);
    const setupRaw = await this.invoke(SYSTEM_PROMPT,
      `Generate step-by-step setup instructions for this URL shortener: prerequisites, install, configure, run.\n\n${context}\n\nReturn only the markdown content.`);

    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.DIM}[DocumentationAgent] Generating OpenAPI spec...${CLI_COLORS.RESET}`);
    const openApiRaw = await this.invoke(SYSTEM_PROMPT,
      `Generate a valid OpenAPI 3.0 YAML specification for this URL shortener.\n\n${context}\n\nReturn only valid YAML — no markdown fences.`);

    const strip = (s: string) => s.replace(/^```(?:\w+)?\s*/m, '').replace(/\s*```\s*$/m, '').trim();

    return {
      apiSpec: strip(apiSpecRaw.content),
      readmeSection: strip(readmeRaw.content),
      setupInstructions: strip(setupRaw.content),
      openApiYaml: strip(openApiRaw.content),
    };
  }
}
