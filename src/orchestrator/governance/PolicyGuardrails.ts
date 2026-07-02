/**
 * PolicyGuardrails: enforces security, compliance, and change-control rules
 * on agent-generated artifacts before they are written to disk.
 *
 * Each guardrail is a named, independently testable rule (SRP).
 * New policies are added by extending the rules array — existing rules
 * are never modified (OCP).
 */

import { StageId } from '../../shared/types/WorkflowTypes';
import { PolicyViolationError } from '../../shared/errors/OrchestratorError';
import { GeneratedFile } from '../../shared/types/AgentTypes';

interface PolicyRule {
  readonly name: string;
  readonly description: string;
  check(file: GeneratedFile, stageId: StageId): string | null;
}

export class PolicyGuardrails {
  private readonly rules: PolicyRule[] = [
    {
      name: 'NO_HARDCODED_SECRETS',
      description: 'Generated code must not contain hardcoded credentials or API keys',
      check(file) {
        const secretPatterns = [
          // Hardcoded string literals assigned to secret-named variables
          /api[_-]?key\s*=\s*['"][^'"${]{10,}['"]/i,
          /password\s*=\s*['"][^'"${]{4,}['"]/i,
          /secret\s*=\s*['"][^'"${]{8,}['"]/i,
          // Actual API key literals (not template vars or env var references)
          /sk-[A-Za-z0-9]{20,}/,
          // Anthropic/OpenAI key patterns
          /sk-ant-[A-Za-z0-9\-]{20,}/,
        ];
        for (const pattern of secretPatterns) {
          if (pattern.test(file.content)) {
            return `Potential hardcoded secret detected in ${file.filePath}`;
          }
        }
        return null;
      },
    },
    {
      name: 'NO_SQL_INJECTION_RISK',
      description: 'Generated SQL queries must use parameterized statements',
      check(file) {
        // Flag string concatenation in SQL contexts as a risk signal
        if (file.language === 'sql') return null;
        const unsafePattern = /`SELECT.*\$\{|"SELECT.*"\s*\+\s*|'SELECT.*'\s*\+\s*/i;
        if (unsafePattern.test(file.content)) {
          return `Possible SQL injection risk in ${file.filePath} — use parameterized queries`;
        }
        return null;
      },
    },
    {
      name: 'NO_EVAL_USAGE',
      description: 'Generated code must not use eval() outside of comments or strings',
      check(file) {
        if (!/\.(ts|js)$/.test(file.filePath)) return null;
        // Strip single-line comments and string literals before checking
        const strippedContent = file.content
          .replace(/\/\/.*$/gm, '')           // remove single-line comments
          .replace(/\/\*[\s\S]*?\*\//g, '')   // remove block comments
          .replace(/'[^']*'/g, "''")          // remove single-quoted strings
          .replace(/"[^"]*"/g, '""')          // remove double-quoted strings
          .replace(/`[^`]*`/g, '``');         // remove template literals
        // Only flag actual eval() calls in executable code
        if (/(?<![a-zA-Z0-9_$])\beval\s*\(/.test(strippedContent)) {
          return `eval() usage detected in ${file.filePath} — use explicit code instead`;
        }
        return null;
      },
    },
    {
      name: 'IMPLEMENTATION_REQUIRES_TESTS',
      description: 'Implementation stage outputs must include at least one test file',
      check(file, stageId) {
        // This rule is checked at the batch level, not per-file
        void file;
        void stageId;
        return null;
      },
    },
    {
      name: 'NO_CONSOLE_LOG_IN_PRODUCTION_CODE',
      description: 'Production service code should use the logger, not console.log',
      check(file) {
        // Only enforce in url-shortener source, not in orchestrator CLI output
        if (!file.filePath.includes('url-shortener')) return null;
        if (/console\.log\(/.test(file.content)) {
          return `console.log() found in production code ${file.filePath} — use logger instead`;
        }
        return null;
      },
    },
  ];

  /**
   * Validates a single file against per-file rules only.
   * Used by the ImplementationAgent self-correction loop —
   * batch-level rules (e.g. IMPLEMENTATION_REQUIRES_TESTS) are NOT checked here
   * because a single file will never satisfy a batch-level requirement.
   */
  public validateSingleFile(file: GeneratedFile, stageId: StageId, nodeId: string): void {
    for (const rule of this.rules) {
      // Skip batch-level rules — they are checked separately after all files are generated
      if (rule.name === 'IMPLEMENTATION_REQUIRES_TESTS') continue;

      const violation = rule.check(file, stageId);
      if (violation) {
        throw new PolicyViolationError(nodeId, stageId, rule.name, violation);
      }
    }
  }

  /**
   * Validates all files in a batch against all policy rules including batch-level checks.
   * Called once after all files are generated — not per-file.
   */
  public validateFiles(files: GeneratedFile[], stageId: StageId, nodeId: string): void {
    for (const file of files) {
      for (const rule of this.rules) {
        if (rule.name === 'IMPLEMENTATION_REQUIRES_TESTS') continue; // checked below
        const violation = rule.check(file, stageId);
        if (violation) {
          throw new PolicyViolationError(nodeId, stageId, rule.name, violation);
        }
      }
    }

    // Batch-level: implementation must include at least one test file
    if (stageId === StageId.IMPLEMENTATION) {
      const hasTestFile = files.some(
        (f) => f.filePath.includes('.test.') || f.filePath.includes('.spec.'),
      );
      if (!hasTestFile) {
        throw new PolicyViolationError(
          nodeId,
          stageId,
          'IMPLEMENTATION_REQUIRES_TESTS',
          'No test files found in implementation output — policy requires at least one',
        );
      }
    }
  }

  /** Returns all rules for documentation purposes */
  public getRules(): readonly { name: string; description: string }[] {
    return this.rules.map(({ name, description }) => ({ name, description }));
  }
}
