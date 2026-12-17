import type { LLMProvider } from './base.ts';
import { estimateTokens } from './prompts.ts';
import {
  LLMProviderError,
  type LLMChatRequest,
  type LLMProviderInfo,
  type LLMStreamEvent,
} from './types.ts';

export class OpenAICompatibleProvider implements LLMProvider {
  private readonly overrideKey?: string;
  private readonly overrideBaseUrl?: string;

  constructor(options: { apiKey?: string; baseUrl?: string } = {}) {
    this.overrideKey = options.apiKey;
    this.overrideBaseUrl = options.baseUrl;
  }

  private getApiKey(): string {
    return (this.overrideKey ?? process.env.OPENAI_API_KEY ?? '').trim();
  }

  private getBaseUrl(): string {
    return (
      this.overrideBaseUrl ??
      process.env.OPENAI_BASE_URL ??
      'https://api.openai.com/v1'
    )
      .trim()
      .replace(/\/$/, '');
  }

  isConfigured(): boolean {
    const key = this.getApiKey();
    return Boolean(key && key !== 'MY_OPENAI_API_KEY');
  }

  get info(): LLMProviderInfo {
    return {
      id: 'openai',
      displayName: 'OpenAI-Compatible',
      configured: this.isConfigured(),
      envVarName: 'OPENAI_API_KEY',
      defaultModel: 'gpt-4o-mini',
      isCloud: true,
      models: [
        {
          id: 'gpt-4o-mini',
          label: 'GPT-4o mini',
          description: 'Fast general-purpose OpenAI model',
        },
        {
          id: 'gpt-4o',
          label: 'GPT-4o',
          description: 'Higher-capability OpenAI model',
        },
      ],
    };
  }

  async *streamChat(
    request: LLMChatRequest,
    signal?: AbortSignal
  ): AsyncGenerator<LLMStreamEvent, void, unknown> {
    const apiKey = this.getApiKey();
    if (!apiKey || apiKey === 'MY_OPENAI_API_KEY') {
      throw new LLMProviderError({
        code: 'missing_api_key',
        message:
          'OPENAI_API_KEY is not configured on the server. Set it in your environment variables or switch to Google Gemini.',
        provider: 'openai',
        statusCode: 503,
        retryable: false,
      });
    }

    const messages = [
      { role: 'system', content: request.systemInstruction },
      ...request.history.slice(-16).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: request.userMessage },
    ];

    let response: Response;
    try {
      response = await fetch(`${this.getBaseUrl()}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: request.model || this.info.defaultModel,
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
          provider: 'openai',
          statusCode: 499,
          retryable: false,
        });
      }
      throw new LLMProviderError({
        code: 'network_error',
        message: 'Could not reach the OpenAI-compatible API endpoint.',
        provider: 'openai',
        statusCode: 503,
        retryable: true,
      });
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new LLMProviderError({
          code: 'invalid_api_key',
          message: 'Your OpenAI API key was rejected. Please verify OPENAI_API_KEY.',
          provider: 'openai',
          statusCode: 401,
          retryable: false,
        });
      }
      if (response.status === 429) {
        throw new LLMProviderError({
          code: 'quota_exceeded',
          message: 'OpenAI rate limit or quota exceeded. Please try again later.',
          provider: 'openai',
          statusCode: 429,
          retryable: true,
        });
      }
      throw new LLMProviderError({
        code: 'provider_error',
        message: `OpenAI-compatible API returned error ${response.status}.`,
        provider: 'openai',
        statusCode: response.status,
        retryable: response.status >= 500,
      });
    }

    if (!response.body) {
      throw new LLMProviderError({
        code: 'provider_error',
        message: 'Provider returned an empty response stream.',
        provider: 'openai',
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
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const chunk = parsed.choices?.[0]?.delta?.content;
          if (chunk) {
            fullText += chunk;
            yield { type: 'delta', text: chunk };
          }
        } catch {
          // Ignore non-JSON SSE comments
        }
      }
    }

    yield {
      type: 'done',
      fullText,
      interactionId: null,
      estimatedInputTokens: estimateTokens(JSON.stringify(messages)),
      estimatedOutputTokens: estimateTokens(fullText),
    };
  }
}
