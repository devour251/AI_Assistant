import { GoogleGenAI } from '@google/genai';
import type { LLMProvider } from './base.ts';
import { buildTranscriptWithContext, estimateTokens } from './prompts.ts';
import {
  LLMProviderError,
  type LLMChatRequest,
  type LLMProviderInfo,
  type LLMStreamEvent,
} from './types.ts';

export interface GeminiProviderOptions {
  apiKey?: string;
  clientFactory?: (apiKey: string) => GoogleGenAI;
}

function classifyGeminiError(err: unknown): LLMProviderError {
  if (err instanceof LLMProviderError) return err;

  const name = err instanceof Error ? err.name : '';
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? ((err as { status: number }).status)
      : undefined;

  if (name === 'AbortError' || lower.includes('abort')) {
    return new LLMProviderError({
      code: 'cancelled',
      message: 'Response generation was stopped.',
      provider: 'gemini',
      statusCode: 499,
      retryable: false,
    });
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    (status === 400 && lower.includes('key'))
  ) {
    return new LLMProviderError({
      code: 'invalid_api_key',
      message:
        'Your Gemini API key was rejected. Please check GEMINI_API_KEY in your environment or Settings > Secrets.',
      provider: 'gemini',
      statusCode: 401,
      retryable: false,
    });
  }

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return new LLMProviderError({
      code: 'quota_exceeded',
      message:
        'API quota or rate limit exceeded for Gemini. Please wait a moment or check your API plan/quota.',
      provider: 'gemini',
      statusCode: 429,
      retryable: true,
    });
  }

  if (
    lower.includes('etimedout') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return new LLMProviderError({
      code: 'timeout',
      message: 'The AI service took too long to respond. Please try again.',
      provider: 'gemini',
      statusCode: 504,
      retryable: true,
    });
  }

  if (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('network')
  ) {
    return new LLMProviderError({
      code: 'network_error',
      message:
        'Unable to reach the Gemini API. Please check your internet connection and try again.',
      provider: 'gemini',
      statusCode: 503,
      retryable: true,
    });
  }

  return new LLMProviderError({
    code: 'provider_error',
    message:
      'The Gemini service returned an unexpected error while generating a reply. Please try again.',
    provider: 'gemini',
    statusCode: status && status >= 400 ? status : 502,
    retryable: true,
  });
}

export class GeminiProvider implements LLMProvider {
  private readonly overrideKey?: string;
  private readonly clientFactory?: (apiKey: string) => GoogleGenAI;

  constructor(options: GeminiProviderOptions = {}) {
    this.overrideKey = options.apiKey;
    this.clientFactory = options.clientFactory;
  }

  private getApiKey(): string {
    return (this.overrideKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  }

  isConfigured(): boolean {
    const key = this.getApiKey();
    return Boolean(key && key !== 'MY_GEMINI_API_KEY');
  }

  get info(): LLMProviderInfo {
    return {
      id: 'gemini',
      displayName: 'Google Gemini',
      configured: this.isConfigured(),
      envVarName: 'GEMINI_API_KEY',
      defaultModel: 'gemini-4-hydrogen',
      isCloud: true,
      models: [
        {
          id: 'gemini-4-hydrogen',
          label: 'Gemini 4 Hydrogen',
          description: 'Fast conversational assistant model (default)',
        },
        {
          id: 'gemini-3.5-flash-lite',
          label: 'Gemini 3.5 Flash Lite',
          description: 'Lightweight model for quick replies',
        },
      ],
    };
  }

  async *streamChat(
    request: LLMChatRequest,
    signal?: AbortSignal
  ): AsyncGenerator<LLMStreamEvent, void, unknown> {
    const apiKey = this.getApiKey();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new LLMProviderError({
        code: 'missing_api_key',
        message:
          'GEMINI_API_KEY is not configured in the server environment. Add it in Settings > Secrets (or .env) to enable Gemini replies.',
        provider: 'gemini',
        statusCode: 503,
        retryable: false,
      });
    }

    const ai = this.clientFactory
      ? this.clientFactory(apiKey)
      : new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });

    const model = request.model || this.info.defaultModel;
    const usePreviousId = Boolean(request.previousInteractionId);
    const inputText = usePreviousId
      ? request.userMessage
      : buildTranscriptWithContext(request.history, request.userMessage);

    let fullText = '';
    let interactionId: string | null = null;

    const runStream = async function* (
      previousId: string | undefined,
      input: string
    ): AsyncGenerator<LLMStreamEvent, void, unknown> {
      const stream = await ai.interactions.create({
        model,
        input,
        ...(previousId ? { previous_interaction_id: previousId } : {}),
        system_instruction: request.systemInstruction,
        stream: true,
      });

      for await (const event of stream as AsyncIterable<{
        event_type?: string;
        interaction?: { id?: string };
        delta?: { type?: string; text?: string };
      }>) {
        if (signal?.aborted) {
          throw new LLMProviderError({
            code: 'cancelled',
            message: 'Response generation was stopped.',
            provider: 'gemini',
            statusCode: 499,
            retryable: false,
          });
        }
        if (
          (event.event_type === 'interaction.created' ||
            event.event_type === 'interaction.completed') &&
          event.interaction?.id
        ) {
          interactionId = event.interaction.id;
          yield { type: 'interaction', interactionId };
        } else if (
          event.event_type === 'step.delta' &&
          event.delta?.type === 'text' &&
          event.delta.text
        ) {
          fullText += event.delta.text;
          yield { type: 'delta', text: event.delta.text };
        }
      }
    };

    try {
      try {
        yield* runStream(request.previousInteractionId || undefined, inputText);
      } catch (innerErr) {
        // Fallback to stateless history replay if a previous_interaction_id expired (400/404)
        const msg = innerErr instanceof Error ? innerErr.message.toLowerCase() : '';
        const status = (innerErr as { status?: number })?.status;
        if (
          usePreviousId &&
          !fullText &&
          (status === 400 || status === 404 || msg.includes('interaction')) &&
          !msg.includes('api_key') &&
          !msg.includes('key')
        ) {
          const fallbackInput = buildTranscriptWithContext(
            request.history,
            request.userMessage
          );
          yield* runStream(undefined, fallbackInput);
        } else {
          throw innerErr;
        }
      }

      yield {
        type: 'done',
        fullText,
        interactionId,
        estimatedInputTokens: estimateTokens(inputText + request.systemInstruction),
        estimatedOutputTokens: estimateTokens(fullText),
      };
    } catch (err) {
      throw classifyGeminiError(err);
    }
  }
}
