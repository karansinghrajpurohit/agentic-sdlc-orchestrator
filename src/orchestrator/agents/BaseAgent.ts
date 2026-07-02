/**
 * BaseAgent: shared foundation for all LLM-backed agents.
 *
 * Provider toggle via .env (LLM_PROVIDER):
 *   LLM_PROVIDER=anthropic  → Direct Anthropic API  (requires ANTHROPIC_API_KEY)
 *   LLM_PROVIDER=bedrock    → Amazon Bedrock         (uses existing AWS credentials)
 *
 * Default: if ANTHROPIC_API_KEY is set → anthropic, otherwise → bedrock.
 */

import Anthropic from '@anthropic-ai/sdk';
import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import { StageId } from '../../shared/types/WorkflowTypes';
import { AgentRawResponse } from '../../shared/types/AgentTypes';
import { AgentOutputError } from '../../shared/errors/OrchestratorError';
import { WORKFLOW_CONSTANTS } from '../../shared/constants/WorkflowConstants';

/** Bedrock requires the CRIS cross-region inference prefix: us.anthropic.* or eu.anthropic.* */
function toBedrockModelId(baseModelId: string): string {
  if (baseModelId.startsWith('us.') || baseModelId.startsWith('eu.')) return baseModelId;
  const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? 'us-east-1';
  const prefix = region.startsWith('eu-') ? 'eu' : 'us';
  return `${prefix}.anthropic.${baseModelId}`;
}

function resolveProvider(): 'anthropic' | 'bedrock' {
  const explicit = process.env.LLM_PROVIDER?.toLowerCase();
  if (explicit === 'anthropic') return 'anthropic';
  if (explicit === 'bedrock') return 'bedrock';
  return process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'bedrock';
}

export abstract class BaseAgent {
  protected readonly client: Anthropic | AnthropicBedrock;
  protected readonly resolvedModel: string;
  protected totalInputTokens: number = 0;
  protected totalOutputTokens: number = 0;

  public constructor(
    protected readonly stageId: StageId,
    protected readonly model: string = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-6',
  ) {
    const provider = resolveProvider();

    if (provider === 'anthropic') {
      if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error('LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set');
      }
      this.client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      this.resolvedModel = this.model;
    } else {
      this.client = new AnthropicBedrock({
        awsRegion: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? 'us-east-1',
      });
      this.resolvedModel = toBedrockModelId(this.model);
    }

    // eslint-disable-next-line no-console
    console.log(`[BaseAgent] Provider: ${provider} | Model: ${this.resolvedModel}`);
  }

  /**
   * Sends a prompt using streaming and accumulates the full response.
   * Streaming is required for large max_tokens values (>10 min operations).
   */
  protected async invoke(
    systemPrompt: string,
    userPrompt: string,
    maxTokens: number = WORKFLOW_CONSTANTS.DEFAULT_AGENT_MAX_TOKENS,
  ): Promise<AgentRawResponse> {
    let content = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason = 'end_turn';

    const stream = await this.client.messages.stream({
      model: this.resolvedModel,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        content += event.delta.text;
      } else if (event.type === 'message_delta') {
        stopReason = event.delta.stop_reason ?? 'end_turn';
        outputTokens = event.usage?.output_tokens ?? 0;
      } else if (event.type === 'message_start') {
        inputTokens = event.message.usage?.input_tokens ?? 0;
      }
    }

    this.totalInputTokens += inputTokens;
    this.totalOutputTokens += outputTokens;

    return { content, inputTokens, outputTokens, stopReason };
  }

  /**
   * Invokes the LLM and parses the response as a JSON object of type T.
   * The system prompt should instruct Claude to respond ONLY with valid JSON.
   * Throws AgentOutputError if the response cannot be parsed.
   */
  protected async invokeWithStructuredOutput<T>(
    systemPrompt: string,
    userPrompt: string,
    maxTokens: number = WORKFLOW_CONSTANTS.DEFAULT_AGENT_MAX_TOKENS,
  ): Promise<T> {
    const jsonSystemPrompt =
      systemPrompt +
      '\n\nCRITICAL: Your response must be ONLY valid JSON. No markdown, no explanation, no code fences. Start with { and end with }.';

    const raw = await this.invoke(jsonSystemPrompt, userPrompt, maxTokens);

    try {
      // Strip any accidental markdown code fences
      const cleaned = raw.content
        .replace(/^```(?:json)?\s*/m, '')
        .replace(/\s*```\s*$/m, '')
        .trim();
      return JSON.parse(cleaned) as T;
    } catch {
      throw new AgentOutputError(
        this.stageId,
        `Failed to parse JSON response. Raw content: ${raw.content.slice(0, 200)}...`,
      );
    }
  }

  /** Returns accumulated token usage for cost/observability reporting */
  public getTokenUsage(): { input: number; output: number } {
    return { input: this.totalInputTokens, output: this.totalOutputTokens };
  }
}
