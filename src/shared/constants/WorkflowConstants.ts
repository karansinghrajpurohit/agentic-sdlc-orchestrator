/**
 * Centralized constants for the orchestration engine.
 * Magic numbers in execution logic should always trace back here.
 */

export const WORKFLOW_CONSTANTS = {
  /** Max times a stage will be retried before triggering fallback */
  DEFAULT_MAX_RETRIES: 3,

  /** Base delay in ms for exponential backoff between retries */
  RETRY_BASE_DELAY_MS: 1000,

  /** Multiplier applied to base delay on each retry (2 = exponential) */
  RETRY_BACKOFF_MULTIPLIER: 2,

  /** Hard ceiling on retry delay regardless of multiplier */
  RETRY_MAX_DELAY_MS: 30_000,

  /** Max tokens for standard stage agent calls */
  DEFAULT_AGENT_MAX_TOKENS: 16384,

  /** Max tokens for implementation agent (generates code) */
  IMPLEMENTATION_AGENT_MAX_TOKENS: 32768,

  /** How long to wait for human approval before timing out (ms) */
  APPROVAL_TIMEOUT_MS: 300_000, // 5 minutes

  /** Prefix for all audit log filenames */
  AUDIT_LOG_PREFIX: 'workflow-audit',

  /** Version of the workflow engine — used in audit records */
  ENGINE_VERSION: '1.0.0',
} as const;

/** ANSI colors used in CLI output for readability */
export const CLI_COLORS = {
  RESET: '\x1b[0m',
  BRIGHT: '\x1b[1m',
  GREEN: '\x1b[32m',
  YELLOW: '\x1b[33m',
  RED: '\x1b[31m',
  CYAN: '\x1b[36m',
  MAGENTA: '\x1b[35m',
  BLUE: '\x1b[34m',
  DIM: '\x1b[2m',
} as const;
