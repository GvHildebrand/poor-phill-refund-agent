/**
 * Thin wrapper over the Anthropic SDK.
 *
 * Two things live here so no call site has to remember them:
 *   - the case system prompt carries a cache breakpoint, so the (large, stable)
 *     case brief is billed at cache-read rates after the first call in a window;
 *   - JSON responses use structured outputs rather than regex-scraping the text,
 *     which is where the original agent silently fell back to "unknown".
 */

import Anthropic from '@anthropic-ai/sdk';
import { ANTHROPIC_API_KEY, MODELS } from '../config';

export const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
}

/** Free-form completion. `system` is cached; put volatile content in `prompt`. */
export async function complete(params: {
  model: string;
  system?: string;
  prompt: string;
  maxTokens: number;
  effort?: Effort;
}): Promise<string> {
  const response = await anthropic.messages.create({
    model: params.model,
    max_tokens: params.maxTokens,
    output_config: { effort: params.effort || MODELS.effort },
    ...(params.system
      ? {
          system: [
            {
              type: 'text' as const,
              text: params.system,
              cache_control: { type: 'ephemeral' as const },
            },
          ],
        }
      : {}),
    messages: [{ role: 'user', content: params.prompt }],
  });

  if (response.stop_reason === 'refusal') {
    throw new Error('Model declined to produce this content (stop_reason: refusal).');
  }
  return textOf(response);
}

/**
 * Schema-constrained completion. The model cannot return anything that fails
 * the schema, so callers get a typed object instead of a best-effort parse.
 */
export async function completeJSON<T>(params: {
  model: string;
  system?: string;
  prompt: string;
  maxTokens: number;
  schema: Record<string, unknown>;
  effort?: Effort;
}): Promise<T> {
  const response = await anthropic.messages.create({
    model: params.model,
    max_tokens: params.maxTokens,
    output_config: {
      effort: params.effort || MODELS.effort,
      format: { type: 'json_schema', schema: params.schema },
    },
    ...(params.system
      ? {
          system: [
            {
              type: 'text' as const,
              text: params.system,
              cache_control: { type: 'ephemeral' as const },
            },
          ],
        }
      : {}),
    messages: [{ role: 'user', content: params.prompt }],
  });

  if (response.stop_reason === 'refusal') {
    throw new Error('Model declined to produce this content (stop_reason: refusal).');
  }
  return JSON.parse(textOf(response)) as T;
}

/** Helper for building strict JSON schemas the API will accept. */
export function objectSchema(
  properties: Record<string, unknown>,
  required: string[]
): Record<string, unknown> {
  return { type: 'object', properties, required, additionalProperties: false };
}
