/**
 * TestingAgent: generates unit and integration tests for the implementation.
 *
 * Tests are generated one file at a time (same pattern as ImplementationAgent)
 * to avoid JSON truncation on large test suites.
 */

import { BaseAgent } from './BaseAgent';
import { StageId } from '../../shared/types/WorkflowTypes';
import { GeneratedFile, ImplementationPlan } from '../../shared/types/AgentTypes';
import { WORKFLOW_CONSTANTS, CLI_COLORS } from '../../shared/constants/WorkflowConstants';

export interface TestGenerationResult {
  readonly testFiles: GeneratedFile[];
  readonly testPlan: string;
  readonly coverage: string[];
}

export interface TestExecutionResult {
  readonly passed: boolean;
  readonly totalTests: number;
  readonly failedTests: number;
  readonly failures: TestFailure[];
  readonly rawOutput: string;
}

export interface TestFailure {
  readonly testName: string;
  readonly error: string;
  readonly file: string;
}

const SYSTEM_PROMPT = `You are a principal software engineer writing comprehensive test suites.

Testing standards:
- Unit tests: test each function/method in isolation with mocked dependencies
- Integration tests: test full request/response cycles against real implementations
- Edge cases: empty inputs, boundary values, concurrent requests, error paths
- Use Jest + Supertest for HTTP endpoint testing
- Mock external dependencies (database, LLM) with Jest mocks
- Each test has a clear Arrange/Act/Assert structure
- Test descriptions are complete sentences that describe the expected behavior
- Minimum 80% coverage target for new code`;

export class TestingAgent extends BaseAgent {
  public constructor() {
    super(StageId.TESTING);
  }

  public async generateTests(implementation: ImplementationPlan): Promise<TestGenerationResult> {
    // Generate one test file per implementation file — avoids JSON truncation
    const testFiles: GeneratedFile[] = [];
    const coverageItems: string[] = [];

    // Deduplicate + filter: only generate tests for service/route/db files
    const seen = new Set<string>();
    const filesToTest = implementation.files.filter((f) => {
      if (f.filePath.includes('.test.') || f.filePath.includes('.spec.')) return false;
      // Only test meaningful source files — skip config, schema-only, index files
      const isTestable = f.filePath.includes('/services/') ||
        f.filePath.includes('/routes/') ||
        f.filePath.includes('/db/') ||
        f.filePath.includes('/middleware/');
      if (!isTestable) return false;
      if (seen.has(f.filePath)) return false;
      seen.add(f.filePath);
      return true;
    });

    for (const implFile of filesToTest) {
      // eslint-disable-next-line no-console
      console.log(`${CLI_COLORS.DIM}[TestingAgent] Generating tests for ${implFile.filePath}...${CLI_COLORS.RESET}`);

      const testFilePath = implFile.filePath
        .replace('src/', 'tests/unit/')
        .replace('.ts', '.test.ts');

      // Read actual file content from disk if available (may differ from implPlan)
      const fs = require('fs') as typeof import('fs');
      const path = require('path') as typeof import('path');
      const absolutePath = path.join(process.cwd(), implFile.filePath);
      const actualContent = fs.existsSync(absolutePath)
        ? fs.readFileSync(absolutePath, 'utf-8')
        : implFile.content;

      // Build list of all available source files so agent doesn't invent imports
      const availableFiles = implementation.files.map((f) => f.filePath).join('\n');

      const prompt = `Generate Jest unit tests for this file.

FILE TO TEST: ${implFile.filePath}
TEST FILE PATH: ${testFilePath}

ACTUAL SOURCE CODE (use ONLY the exports visible in this code — do not invent interfaces or classes):
${actualContent.slice(0, 4000)}

AVAILABLE SOURCE FILES (only import from these — do not import from files not in this list):
${availableFiles}

RULES:
- Only import from the FILE TO TEST and standard libraries (express, jest, etc.)
- Do NOT import from files that are not in the AVAILABLE SOURCE FILES list
- Do NOT invent interfaces like ILogger, DatabaseService, IRepository — use what's in the source code
- Mock dependencies using jest.mock() and jest.fn() for inline mocks
- Each test must have a clear description as a complete sentence

Write comprehensive tests covering:
- Happy path for each exported function/class/method
- Edge cases: empty inputs, invalid values, boundary conditions
- Error paths: exceptions, rejections

Return ONLY the test file content — no explanations, no markdown, no JSON.
Start directly with import statements.`;

      const raw = await this.invoke(SYSTEM_PROMPT, prompt, WORKFLOW_CONSTANTS.DEFAULT_AGENT_MAX_TOKENS);
      const content = raw.content
        .replace(/^```(?:\w+)?\s*/m, '')
        .replace(/\s*```\s*$/m, '')
        .trim();

      testFiles.push({
        filePath: testFilePath,
        language: 'typescript',
        content,
        description: `Tests for ${implFile.filePath}`,
      });
      coverageItems.push(`${implFile.filePath} — unit tests`);
    }

    return {
      testFiles,
      testPlan: `Generated ${testFiles.length} test files, one per implementation file`,
      coverage: coverageItems,
    };
  }

  /** Generates a fix prompt when tests are failing — feeds back into ImplementationAgent */
  public async analyzeTestFailures(
    failures: TestFailure[],
    relevantCode: string,
  ): Promise<string> {
    const userPrompt = `These tests are failing. Analyze the failures and describe the exact code changes needed.

FAILURES:
${failures.map((f) => `Test: ${f.testName}\nError: ${f.error}\nFile: ${f.file}`).join('\n\n')}

CURRENT CODE:
${relevantCode.slice(0, 3000)}

Describe in plain text: what is wrong and what specific changes will fix it.`;

    const response = await this.invoke(SYSTEM_PROMPT, userPrompt);
    return response.content;
  }
}
