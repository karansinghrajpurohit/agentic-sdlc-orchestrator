/**
 * ImplementationAgent: generates production-quality TypeScript code files
 * based on the architecture design.
 *
 * Files are generated ONE AT A TIME — each in its own agent call.
 * This avoids the fundamental fragility of encoding entire codebases as
 * escaped JSON strings in a single response. Real agentic coding tools
 * (Claude Code, Devin) use the same per-file approach.
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { ImplementationPlan, GeneratedFile, ArchitectureDesign, RequirementsAnalysis } from '../../shared/types/AgentTypes';
import { WORKFLOW_CONSTANTS, CLI_COLORS } from '../../shared/constants/WorkflowConstants';
import { PolicyGuardrails } from '../governance/PolicyGuardrails';

const MAX_SELF_CORRECTION_ATTEMPTS = 3;

const SYSTEM_PROMPT = `You are a principal software engineer writing production-grade TypeScript.

Code quality standards:
- TypeScript strict mode — explicit types on all public APIs
- SOLID principles — each file has a single responsibility
- Interfaces for all injectable dependencies (DIP)
- JSDoc on exported classes, interfaces, and public methods
- No console.log in service code — use the injected logger
- No hardcoded secrets — use environment variables
- Parameterized SQL queries — never string concatenation
- Input validation at API boundaries
- Centralized error handling — no swallowed exceptions

Return ONLY the raw file content. No explanations, no markdown fences, no JSON wrapper.
Start directly with the first line of the file (e.g. import statements or package.json content).`;

/** Defines which files to generate and in what order */
interface FileSpec {
  filePath: string;
  description: string;
  language: string;
}

export class ImplementationAgent extends BaseAgent {
  public constructor() {
    super(StageId.IMPLEMENTATION);
  }

  public async generate(
    architecture: ArchitectureDesign,
    requirements: RequirementsAnalysis,
    existingFiles?: string[],
  ): Promise<ImplementationPlan> {
    const fileSpecs = this.buildFileSpecs(architecture, existingFiles);

    const context = `
ARCHITECTURE:
${architecture.components.map((c) => `- ${c.name}: ${c.responsibility}`).join('\n')}

API CONTRACTS:
${architecture.apiContracts.map((a) => `${a.method} ${a.path} — ${a.description}`).join('\n')}

DATABASE SCHEMA:
${architecture.databaseSchema}

TASKS:
${requirements.tasks
  .filter((t) => t.stageId === 'IMPLEMENTATION')
  .map((t) => `- ${t.title}`)
  .join('\n')}`.trim();

    const generatedFiles: GeneratedFile[] = [];
    const guardrails = new PolicyGuardrails();

    // Generate each file in its own agent call with self-correction on policy violations
    for (const spec of fileSpecs) {
      const file = await this.generateFileWithSelfCorrection(
        spec, context, existingFiles, guardrails,
      );
      generatedFiles.push(file);
    }

    return {
      files: generatedFiles,
      summary: `Generated ${generatedFiles.length} files covering: ${fileSpecs.map((f) => f.description).join(', ')}`,
    };
  }

  /**
   * Generates a single file with a self-correction loop.
   *
   * If a policy guardrail flags the generated content, the violation is fed
   * back to the agent with an explicit fix instruction. This implements the
   * "dynamically re-plan when output fails validation" requirement from CR#4.
   * Max MAX_SELF_CORRECTION_ATTEMPTS tries before giving up.
   */
  private async generateFileWithSelfCorrection(
    spec: FileSpec,
    context: string,
    existingFiles: string[] | undefined,
    guardrails: PolicyGuardrails,
  ): Promise<GeneratedFile> {
    // eslint-disable-next-line no-console
    console.log(`${CLI_COLORS.DIM}[ImplementationAgent] Generating ${spec.filePath}...${CLI_COLORS.RESET}`);

    let prompt = `Generate the file: ${spec.filePath}
Description: ${spec.description}

PROJECT CONTEXT:
${context}

${existingFiles?.length ? `EXISTING FILES (brownfield — integrate with these):\n${existingFiles.join('\n')}\n` : ''}
Write the complete, production-ready content for ${spec.filePath}.
Return ONLY the file content — no explanations, no markdown, no JSON.`;

    for (let attempt = 1; attempt <= MAX_SELF_CORRECTION_ATTEMPTS; attempt++) {
      const raw = await this.invoke(SYSTEM_PROMPT, prompt, WORKFLOW_CONSTANTS.DEFAULT_AGENT_MAX_TOKENS);

      const content = raw.content
        .replace(/^```(?:\w+)?\s*/m, '')
        .replace(/\s*```\s*$/m, '')
        .trim();

      const candidate: GeneratedFile = {
        filePath: spec.filePath,
        language: spec.language,
        content,
        description: spec.description,
      };

      // Run per-file policy check (batch rules like IMPLEMENTATION_REQUIRES_TESTS excluded)
      try {
        guardrails.validateSingleFile(candidate, this.stageId, 'implementation');
        return candidate; // Passed — use this version
      } catch (policyError) {
        const violation = policyError instanceof Error ? policyError.message : String(policyError);

        if (attempt === MAX_SELF_CORRECTION_ATTEMPTS) {
          // Exhausted attempts — throw so the stage fails properly
          throw policyError;
        }

        // eslint-disable-next-line no-console
        console.log(
          `${CLI_COLORS.YELLOW}[ImplementationAgent] Policy violation on attempt ${attempt}/${MAX_SELF_CORRECTION_ATTEMPTS} ` +
          `for ${spec.filePath} — self-correcting...${CLI_COLORS.RESET}\n  ${violation}`,
        );

        // Feed violation back as correction prompt
        prompt = `The previous version of ${spec.filePath} had a policy violation:

VIOLATION: ${violation}

PREVIOUS CODE (with the problem):
${content.slice(0, 1500)}

Fix this violation and regenerate the complete file.
Return ONLY the corrected file content — no explanations, no markdown, no JSON.`;
      }
    }

    // Should never reach here but TypeScript requires it
    throw new Error(`Failed to generate ${spec.filePath} after ${MAX_SELF_CORRECTION_ATTEMPTS} attempts`);
  }

  /**
   * Determines which files to generate based on architecture.
   * Each component in the architecture maps to one or more files.
   */
  private buildFileSpecs(architecture: ArchitectureDesign, existingFiles?: string[]): FileSpec[] {
    const isBrownfield = (existingFiles?.length ?? 0) > 0;

    if (isBrownfield) {
      // Brownfield: only generate files that need to change
      return [
        { filePath: 'src/url-shortener/models/Url.ts', language: 'typescript', description: 'URL domain model with customAlias field' },
        { filePath: 'src/url-shortener/db/SqliteAdapter.ts', language: 'typescript', description: 'SQLite adapter with custom alias support' },
        { filePath: 'src/url-shortener/services/UrlService.ts', language: 'typescript', description: 'URL service with alias validation and collision check' },
        { filePath: 'src/url-shortener/routes/urlRoutes.ts', language: 'typescript', description: 'URL routes accepting optional customAlias' },
        { filePath: 'tests/unit/url-shortener/UrlService.test.ts', language: 'typescript', description: 'Unit tests for custom alias feature' },
      ];
    }

    // Primary: use architecture agent's suggestedFiles if provided
    // Fallback: derive file list from architecture components — works for any requirement
    const rawSpecs: FileSpec[] = architecture.suggestedFiles?.length
      ? architecture.suggestedFiles.map((f) => ({
          filePath: this.sanitizeFilePath(f.filePath),
          language: f.language ?? 'typescript',
          description: f.description,
        }))
      : this.deriveFileSpecsFromComponents(architecture);

    // Deduplicate by filePath
    const seen = new Set<string>();
    return rawSpecs.filter((s) => {
      if (seen.has(s.filePath)) return false;
      seen.add(s.filePath);
      return true;
    });
  }

  /**
   * Derives a clean file spec list from architecture components when
   * suggestedFiles is absent. Works for any requirement — not URL-shortener specific.
   *
   * Extracts a clean PascalCase name from the component name,
   * maps it to the right subdirectory based on its responsibility,
   * and ensures no duplicate file paths.
   */
  private deriveFileSpecsFromComponents(architecture: ArchitectureDesign): FileSpec[] {
    const specs: FileSpec[] = [];

    for (const component of architecture.components) {
      // Extract a clean PascalCase name — take only the last word-like segment
      // "cache/MemoryCache.ts" → "MemoryCache", "URL Service" → "UrlService"
      const rawName = component.name
        .split(/[/\\.]/).pop()!       // take last path segment
        .replace(/\.ts$/, '')         // strip .ts if present
        .replace(/[^a-zA-Z0-9 ]/g, ' ') // non-alnum to space
        .trim()
        .replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase()) // camelCase
        .replace(/^\w/, (c) => c.toUpperCase()); // PascalCase first char

      if (!rawName) continue;

      const resp = component.responsibility.toLowerCase();

      // Map responsibility to the right directory
      let dir = 'services';
      if (resp.includes('route') || resp.includes('endpoint') || resp.includes('http')) {
        dir = 'routes';
      } else if (resp.includes('database') || resp.includes('sql') || resp.includes('db') || resp.includes('storage')) {
        dir = 'db';
      } else if (resp.includes('middleware') || resp.includes('validation') || resp.includes('rate limit')) {
        dir = 'middleware';
      } else if (resp.includes('model') || resp.includes('entity') || resp.includes('schema') || resp.includes('type')) {
        dir = 'models';
      } else if (resp.includes('config') || resp.includes('environment') || resp.includes('setting')) {
        dir = 'config';
      }

      // app.ts gets special treatment
      const isApp = resp.includes('entry point') || resp.includes('bootstrap') || rawName.toLowerCase() === 'app';
      const filePath = isApp
        ? `src/app.ts`
        : `src/${dir}/${rawName}.ts`;

      specs.push({
        filePath: this.sanitizeFilePath(filePath),
        language: 'typescript',
        description: component.responsibility,
      });
    }

    // Always include one test file
    specs.push({
      filePath: 'tests/unit/app.test.ts',
      language: 'typescript',
      description: 'Unit tests for the generated service',
    });

    return specs;
  }

  /**
   * Sanitizes a file path from the architecture agent.
   * Prevents garbled names like "cacheMemoryCachets.ts" caused by
   * component names bleeding into paths.
   */
  private sanitizeFilePath(filePath: string): string {
    // Normalize separators
    let p = filePath.replace(/\\/g, '/').trim();

    // Remove leading ./ or /
    p = p.replace(/^[./]+/, '');

    // Remove any path traversal
    p = p.replace(/\.\.\//g, '');

    // Ensure it starts with src/ or tests/
    if (!p.startsWith('src/') && !p.startsWith('tests/')) {
      p = `src/url-shortener/services/${p}`;
    }

    // Ensure it ends with .ts
    if (!p.endsWith('.ts')) {
      p = `${p}.ts`;
    }

    // Ensure filename segment is clean — only letters, numbers, hyphens, underscores, dots
    const parts = p.split('/');
    const filename = parts[parts.length - 1].replace(/[^a-zA-Z0-9._-]/g, '');
    parts[parts.length - 1] = filename;

    return parts.join('/');
  }
}
