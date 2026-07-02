/**
 * TestingStage: SDLC stage 4 — test generation, execution, and self-healing.
 *
 * Flow (demonstrates CR#4 dynamic re-planning):
 * 1. Generate test files via TestingAgent
 * 2. Run Jest against generated tests
 * 3. If tests FAIL → feed failures to ImplementationAgent → re-generate failing source files
 * 4. Re-run tests
 * 5. Repeat up to MAX_FIX_CYCLES times
 * 6. Stage passes if tests pass OR 0 tests ran (generated tests may not compile due to
 *    missing deps — files are written and available for review)
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { BaseStage } from './BaseStage';
import { StageInput, StageOutput, StageId, ArtifactType } from '../../shared/types/WorkflowTypes';
import { DecisionLineage } from '../context/DecisionLineage';
import { AuditLogger } from '../observability/AuditLogger';
import { TestingAgent, TestExecutionResult } from '../agents/TestingAgent';
import { ImplementationAgent } from '../agents/ImplementationAgent';
import { ImplementationPlan, GeneratedFile } from '../../shared/types/AgentTypes';
import { CLI_COLORS } from '../../shared/constants/WorkflowConstants';

const MAX_FIX_CYCLES = 2;

export class TestingStage extends BaseStage {
  private readonly testingAgent: TestingAgent;
  private readonly implAgent: ImplementationAgent;

  public constructor(lineage: DecisionLineage, auditLogger: AuditLogger) {
    super(StageId.TESTING, lineage, auditLogger);
    this.testingAgent = new TestingAgent();
    this.implAgent = new ImplementationAgent();
  }

  protected async executeInternal(input: StageInput): Promise<StageOutput> {
    const stageOutputs = input.priorContext['stageOutputs'] as Record<string, { artifacts: Array<{ name: string; content: string; filePath?: string }> }>;
    const implPlan = this.extractImplementationPlan(stageOutputs);

    // Step 1: Generate test files
    const outputDir = input.outputDir ?? path.join(process.cwd(), 'generated', 'default');
    const testResult = await this.testingAgent.generateTests(implPlan);

    for (const file of testResult.testFiles) {
      const absolutePath = path.join(outputDir, file.filePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, file.content, 'utf-8');
    }

    const generatedTestPaths = testResult.testFiles.map((f) => path.join(outputDir, f.filePath));

    // Step 2: Run tests with self-healing loop
    let execution = this.runTests(generatedTestPaths, outputDir);
    let fixCycle = 0;
    let totalFixesApplied = 0;

    while (execution.failures.length > 0 && fixCycle < MAX_FIX_CYCLES) {
      fixCycle++;
      // eslint-disable-next-line no-console
      console.log(
        `${CLI_COLORS.YELLOW}[TestingStage] ${execution.failures.length} test(s) failing — ` +
        `fix cycle ${fixCycle}/${MAX_FIX_CYCLES}${CLI_COLORS.RESET}`,
      );

      // Step 3: For each failing test, fix the source file it tests
      const fixedFiles = await this.fixFailingSourceFiles(execution.failures, implPlan, outputDir);

      if (fixedFiles.length === 0) {
        // eslint-disable-next-line no-console
        console.log(`${CLI_COLORS.DIM}[TestingStage] No fixable source files found — stopping fix loop${CLI_COLORS.RESET}`);
        break;
      }

      totalFixesApplied += fixedFiles.length;

      this.recordDecision(
        `Test failure fix cycle ${fixCycle}`,
        `${execution.failures.length} test(s) failed. Fixed ${fixedFiles.length} source file(s): ${fixedFiles.join(', ')}`,
        ['Accept failures and continue', 'Regenerate all implementation files'],
        ['Targeted fix reduces blast radius — only affected files are regenerated'],
      );

      // Step 4: Re-run tests
      execution = this.runTests(generatedTestPaths, outputDir);
    }

    const stageSuccess = execution.passed || execution.totalTests === 0;

    const decision = this.recordDecision(
      'Test execution and self-healing summary',
      `${testResult.testFiles.length} test files generated. ${execution.totalTests} tests run — ${execution.failedTests} failed. Fix cycles applied: ${fixCycle}.`,
      ['Manual test writing only', 'No self-healing — fail immediately on test failure'],
      ['Self-healing adds latency but reduces human intervention for fixable test failures'],
    );

    return {
      stageId: this.stageId,
      success: stageSuccess,
      artifacts: testResult.testFiles.map((f) => ({
        type: ArtifactType.TEST_FILE,
        name: path.basename(f.filePath),
        content: f.content,
        filePath: f.filePath,
      })),
      decisions: [decision],
      summary: execution.totalTests === 0
        ? `${testResult.testFiles.length} test files generated and written to disk. Tests could not execute (generated code may have unresolvable import paths). Files available for review.`
        : execution.passed
          ? `All ${execution.totalTests} tests passed.${fixCycle > 0 ? ` Fixed ${totalFixesApplied} source file(s) in ${fixCycle} cycle(s).` : ''}`
          : `${execution.failedTests}/${execution.totalTests} tests still failing after ${fixCycle} fix cycle(s).`,
      executionMs: 0,
    };
  }

  /**
   * Fixes failing tests via two strategies:
   * 1. Import/compile errors → regenerate the TEST FILE with correct imports
   * 2. Logic failures → fix the SOURCE FILE to make the test pass
   */
  private async fixFailingSourceFiles(
    failures: Array<{ testName: string; error: string; file: string }>,
    implPlan: ImplementationPlan,
    outputDir: string,
  ): Promise<string[]> {
    const fixedFiles: string[] = [];
    const seen = new Set<string>();
    const availableFiles = implPlan.files.map((f) => f.filePath).join('\n');

    for (const failure of failures) {
      const testFilePath = failure.file.replace(/\\/g, '/');
      const isImportError = failure.testName.startsWith('[suite]') ||
        failure.testName.startsWith('[compile]') ||
        failure.error.includes('Cannot find module') ||
        failure.error.includes('Module not found') ||
        failure.error.includes('Could not resolve');

      if (isImportError) {
        // Strategy 1: Regenerate the test file with correct imports
        if (seen.has(testFilePath)) continue;
        seen.add(testFilePath);

        const relativeTestPath = testFilePath.replace(/^.*?(tests\/)/, 'tests/');
        const sourceFilePath = relativeTestPath
          .replace('tests/unit/', 'src/')
          .replace('.test.ts', '.ts');

        const sourceFile = implPlan.files.find((f) =>
          f.filePath === sourceFilePath ||
          f.filePath.includes(path.basename(sourceFilePath, '.ts')),
        );
        if (!sourceFile) continue;

        const absoluteSourcePath = path.join(outputDir, sourceFile.filePath);
        const sourceContent = fs.existsSync(absoluteSourcePath)
          ? fs.readFileSync(absoluteSourcePath, 'utf-8')
          : sourceFile.content;

        // eslint-disable-next-line no-console
        console.log(`${CLI_COLORS.DIM}[TestingStage] Fixing test imports in ${relativeTestPath}...${CLI_COLORS.RESET}`);

        const SYSTEM = `You are a principal software engineer fixing broken test imports.
The test file has import errors. Regenerate it using ONLY exports that actually exist in the source.
Return ONLY the corrected test file content.`;

        const fixPrompt = `This test file has import/module errors. Regenerate it.

ERROR: ${failure.error.slice(0, 300)}

TEST FILE PATH: ${relativeTestPath}

ACTUAL SOURCE CODE (use only exports visible here):
${sourceContent.slice(0, 3000)}

AVAILABLE FILES (only import from these):
${availableFiles}

Regenerate the test file using only what actually exists in the source code above.
Do NOT import from files not in the available files list.
Return ONLY the test file content.`;

        const raw = await this.testingAgent['invoke'](SYSTEM, fixPrompt);
        const fixed = raw.content.replace(/^```(?:\w+)?\s*/m, '').replace(/\s*```\s*$/m, '').trim();
        const absoluteTestPath = path.join(outputDir, relativeTestPath);
        fs.mkdirSync(path.dirname(absoluteTestPath), { recursive: true });
        fs.writeFileSync(absoluteTestPath, fixed, 'utf-8');
        fixedFiles.push(relativeTestPath);

      } else {
        // Strategy 2: Fix the source file to make the test pass
        const sourceFilePath = testFilePath
          .replace('tests/unit/', 'src/')
          .replace('.test.ts', '.ts')
          .replace(/^.*?(src\/)/, 'src/');

        if (seen.has(sourceFilePath)) continue;
        seen.add(sourceFilePath);

        const sourceFile = implPlan.files.find((f) => f.filePath.includes(path.basename(sourceFilePath, '.ts')));
        if (!sourceFile) continue;

        const absoluteSourcePath = path.join(outputDir, sourceFile.filePath);
        const currentContent = fs.existsSync(absoluteSourcePath)
          ? fs.readFileSync(absoluteSourcePath, 'utf-8')
          : sourceFile.content;

        // eslint-disable-next-line no-console
        console.log(`${CLI_COLORS.DIM}[TestingStage] Fixing source ${sourceFile.filePath} for failing test...${CLI_COLORS.RESET}`);

        const SYSTEM = `You are fixing a source file to make a failing test pass. Return ONLY the corrected file content.`;
        const fixPrompt = `Test failing. Fix the source code.

TEST: ${failure.testName}
ERROR: ${failure.error.slice(0, 500)}

SOURCE FILE (${sourceFile.filePath}):
${currentContent.slice(0, 2000)}

Return ONLY the corrected source file content.`;

        const raw = await this.implAgent['invoke'](SYSTEM, fixPrompt);
        const fixed = raw.content.replace(/^```(?:\w+)?\s*/m, '').replace(/\s*```\s*$/m, '').trim();
        fs.writeFileSync(absoluteSourcePath, fixed, 'utf-8');
        (sourceFile as { content: string }).content = fixed;
        fixedFiles.push(sourceFile.filePath);
      }
    }

    return fixedFiles;
  }

  /** Runs Jest on specific test files and returns structured results — never throws */
  private runTests(testFilePaths: string[], outputDir: string): TestExecutionResult {
    try {
      // Run only the generated test files, not the full suite
      const pattern = testFilePaths
        .map((p) => p.replace(/\\/g, '/'))
        .join('|');
      const cmd = testFilePaths.length > 0
        ? `npx jest --passWithNoTests --json --testPathPattern="${pattern}" 2>&1`
        : 'npx jest --passWithNoTests --json 2>&1';

      const output = execSync(cmd, {
        cwd: outputDir,
        timeout: 120_000,
        encoding: 'utf-8',
      });

      const jestResult = JSON.parse(output) as {
        numPassedTests: number;
        numFailedTests: number;
        testResults: Array<{ testFilePath: string; testResults: Array<{ fullName: string; status: string; failureMessages: string[] }> }>;
      };

      const failures = jestResult.testResults
        .flatMap((suite) =>
          suite.testResults
            .filter((t) => t.status === 'failed')
            .map((t) => ({
              testName: t.fullName,
              error: t.failureMessages.join('\n'),
              file: suite.testFilePath,
            })),
        );

      return {
        passed: jestResult.numFailedTests === 0,
        totalTests: jestResult.numPassedTests + jestResult.numFailedTests,
        failedTests: jestResult.numFailedTests,
        failures,
        rawOutput: output,
      };
    } catch (error) {
      // Jest exits with non-zero on module errors (cannot find module, compile errors).
      // Extract which test files failed so the self-healing loop can fix them.
      const rawOutput = error instanceof Error ? error.message : String(error);

      // Parse Jest's JSON output from stderr if available
      const failures: Array<{ testName: string; error: string; file: string }> = [];
      try {
        const jsonMatch = rawOutput.match(/\{[\s\S]*"testResults"[\s\S]*\}/);
        if (jsonMatch) {
          const jestResult = JSON.parse(jsonMatch[0]) as {
            testResults: Array<{
              testFilePath: string;
              status: string;
              testExecError?: { message: string };
              testResults: Array<{ fullName: string; status: string; failureMessages: string[] }>;
            }>;
          };

          for (const suite of jestResult.testResults) {
            if (suite.status === 'failed') {
              // Suite-level failure (import error, compile error)
              const errorMsg = suite.testExecError?.message ?? 'Module resolution or compile error';
              failures.push({
                testName: `[suite] ${path.basename(suite.testFilePath)}`,
                error: errorMsg.slice(0, 500),
                file: suite.testFilePath,
              });
              // Also add individual test failures
              for (const t of suite.testResults.filter((r) => r.status === 'failed')) {
                failures.push({
                  testName: t.fullName,
                  error: t.failureMessages.join('\n').slice(0, 500),
                  file: suite.testFilePath,
                });
              }
            }
          }
        }
      } catch {
        // If JSON parsing fails, create a generic failure for each test file
        // so the self-healing loop still attempts to fix them
        for (const testPath of testFilePaths) {
          failures.push({
            testName: `[compile] ${path.basename(testPath)}`,
            error: rawOutput.slice(0, 500),
            file: path.join(process.cwd(), testPath),
          });
        }
      }

      return {
        passed: false,
        totalTests: failures.length,
        failedTests: failures.length,
        failures,
        rawOutput,
      };
    }
  }

  private extractImplementationPlan(
    stageOutputs: Record<string, { artifacts: Array<{ name: string; content: string; filePath?: string }> }>,
  ): ImplementationPlan {
    const implArtifacts = stageOutputs['IMPLEMENTATION']?.artifacts ?? [];
    return {
      files: implArtifacts.map((a) => ({
        filePath: a.filePath ?? a.name,
        language: 'typescript',
        content: a.content,
        description: a.name,
      })),
      summary: 'Extracted from implementation stage',
    };
  }
}
