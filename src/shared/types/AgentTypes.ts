/**
 * Type contracts for all LLM agent interactions.
 * Keeping agent I/O strictly typed prevents prompt/response drift.
 */

import { StageId } from './WorkflowTypes';

/** A single message in the agent conversation */
export interface AgentMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** Configuration for a single agent invocation */
export interface AgentInvocationConfig {
  readonly stageId: StageId;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
}

/** Raw result from the Anthropic SDK call */
export interface AgentRawResponse {
  readonly content: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly stopReason: string;
}

/** Structured output from the RequirementsAgent */
export interface RequirementsAnalysis {
  readonly normalizedRequirement: string;
  readonly ambiguities: AmbiguityItem[];
  readonly tasks: DecomposedTask[];
  readonly assumptions: string[];
  readonly outOfScope: string[];
}

export interface AmbiguityItem {
  readonly description: string;
  readonly impact: 'LOW' | 'MEDIUM' | 'HIGH';
  readonly interpretations: string[];
  readonly recommendedInterpretation: string;
}

export interface DecomposedTask {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly stageId: StageId;
  readonly dependencies: string[];
  readonly acceptanceCriteria: string[];
  readonly estimatedComplexity: 'LOW' | 'MEDIUM' | 'HIGH';
}

/** A file the architecture agent recommends generating */
export interface SuggestedFile {
  /** Relative file path e.g. src/url-shortener/services/UrlService.ts */
  readonly filePath: string;
  /** What this file is responsible for */
  readonly description: string;
  /** Only files that depend on installed packages — no Redis, Pino, etc. unless in package.json */
  readonly language: string;
}

/** Structured output from the ArchitectureAgent */
export interface ArchitectureDesign {
  readonly components: ComponentSpec[];
  readonly dataFlow: string;
  readonly apiContracts: ApiContract[];
  readonly databaseSchema: string;
  readonly keyDecisions: ArchitectureDecision[];
  readonly diagramAscii: string;
  /**
   * Explicit list of files to generate — provided by the architecture agent
   * so ImplementationAgent doesn't need to guess from component names.
   * Falls back to a canonical URL shortener file set if absent.
   */
  readonly suggestedFiles?: SuggestedFile[];
}

export interface ComponentSpec {
  readonly name: string;
  readonly responsibility: string;
  readonly interfaces: string[];
  readonly dependencies: string[];
}

export interface ApiContract {
  readonly method: string;
  readonly path: string;
  readonly description: string;
  readonly requestSchema: string;
  readonly responseSchema: string;
  readonly statusCodes: Record<number, string>;
}

export interface ArchitectureDecision {
  readonly decision: string;
  readonly rationale: string;
  readonly alternatives: string[];
  readonly tradeOffs: string[];
}

/** Structured output from the ImplementationAgent */
export interface ImplementationPlan {
  readonly files: GeneratedFile[];
  readonly migrationSql?: string;
  readonly summary: string;
}

export interface GeneratedFile {
  readonly filePath: string;
  readonly language: string;
  readonly content: string;
  readonly description: string;
}

/** Structured output from the RiskAssessmentAgent */
export interface RiskAssessment {
  readonly risks: RiskItem[];
  readonly mitigations: MitigationItem[];
  readonly overallRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}

export interface RiskItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly probability: 'LOW' | 'MEDIUM' | 'HIGH';
  readonly impact: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  readonly category: 'SECURITY' | 'RELIABILITY' | 'PERFORMANCE' | 'COMPLIANCE' | 'OPERATIONAL';
}

export interface MitigationItem {
  readonly riskId: string;
  readonly strategy: string;
  readonly implementation: string;
}

/** Structured output from the ClarificationAgent (for ambiguous scenarios) */
export interface ClarificationResult {
  readonly originalRequirement: string;
  readonly interpretations: RequirementInterpretation[];
  readonly recommendedInterpretation: number;
}

export interface RequirementInterpretation {
  readonly index: number;
  readonly title: string;
  readonly description: string;
  readonly impliedScope: string[];
  readonly estimatedComplexity: 'LOW' | 'MEDIUM' | 'HIGH';
}
