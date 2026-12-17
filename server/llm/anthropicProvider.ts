import type { LLMProvider } from './base.ts';
import { estimateTokens } from './prompts.ts';
import {
  LLMProviderError,
  type LLMChatRequest,
  type LLMProviderInfo,
  type LLMStreamEvent,
} from './types.ts';

export class AnthropicProvider implements LLMProvider {
  private readonly overrideKey?: string;

  constructor(options: { apiKey?: string } = {}) {
    this.overrideKey = options.apiKey;
  }

  private getApiKey(): string {
    return (this.overrideKey ?? process.env.ANTHROPIC_API_KEY ?? '').trim();
  }

  isConfigured(): boolean {
    const key = this.getApiKey();
    return Boolean(key && key !== 'MY_ANTHROPIC_API_KEY');
  }

  get info(): LLMProviderInfo {
    return {
      id: 'anthropic',
      displayName: 'Anthropic Claude',
      configured: this.isConfigured(),
      envVarName: 'ANTHROPIC_API_KEY',
      defaultModel: 'claude-3-5-haiku-latest',
      isCloud: true,
      models: [
        {
          id: 'claude-3-5-haiku-latest',
          label: 'Claude 3.5 Haiku',
          description: 'Fast everyday assistant model',
        },
        {
          id: 'claude-3-7-sonnet-latest',
          label: 'Claude 3.7 Sonnet',
          description: 'Strong multi-step reasoning model',
        },
      ],
    };
  }

  async *streamChat(
    request: LLMChatRequest,
    signal?: AbortSignal
  ): AsyncGenerator<LLMStreamEvent, void, unknown> {
    const apiKey = this.getApiKey();
    if (!apiKey || apiKey === 'MY_ANTHROPIC_API_KEY') {
      throw new LLMProviderError({
        code: 'missing_api_key',
        message:
          'ANTHROPIC_API_KEY is not configured on the server. Set it in your environment variables or switch to Google Gemini.',
        provider: 'anthropic',
        statusCode: 503,
        retryable: false,
      });
    }

    const messages = [
      ...request.history.slice(-16).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: request.userMessage },
    ];

    let response: Response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: request.model || this.info.defaultModel,
          max_tokens: request.maxOutputTokens ?? 1024,
          system: request.systemInstruction,
          messages,
          stream: true,
        }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw new LLMProviderError({
          code: 'cancelled',
          message: 'Response generation was stopped.',
          provider: 'anthropic',
          statusCode: 499,
          retryable: false,
        });
      }
      throw new LLMProviderError({
        code: 'network_error',
        message: 'Could not reach the Anthropic API. Check your internet connection.',
        provider: 'anthropic',
        statusCode: 503,
        retryable: true,
      });
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new LLMProviderError({
          code: 'invalid_api_key',
          message: 'Your Anthropic API key was rejected. Please verify ANTHROPIC_API_KEY.',
          provider: 'anthropic',
          statusCode: 401,
          retryable: false,
        });
      }
      if (response.status === 429) {
        throw new LLMProviderError({
          code: 'quota_exceeded',
          message: 'Anthropic rate limit or quota exceeded. Please try again later.',
          provider: 'anthropic',
          statusCode: 429,
          retryable: true,
        });
      }
      throw new LLMProviderError({
        code: 'provider_error',
        message: `Anthropic API returned error ${response.status}.`,
        provider: 'anthropic',
        statusCode: response.status,
        retryable: response.status >= 500,
      });
    }

    if (!response.body) {
      throw new LLMProviderError({
        code: 'provider_error',
        message: 'Provider returned an empty stream.',
        provider: 'anthropic',
        statusCode: 502,
        retryable: true,
      });
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        try {
          const parsed = JSON.parse(trimmed.slice(5).trim()) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
            fullText += parsed.delta.text;
            yield { type: 'delta', text: parsed.delta.text };
          }
        } catch {
          // Ignore keepalive lines
        }
      }
    }

    yield {
      type: 'done',
      fullText,
      interactionId: null,
      estimatedInputTokens: estimateTokens(JSON.stringify(messages) + request.systemInstruction),
      estimatedOutputTokens: estimateTokens(fullText),
    };
  }
}
