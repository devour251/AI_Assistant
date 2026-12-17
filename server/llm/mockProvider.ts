import type { LLMProvider } from './base.ts';
import { estimateTokens } from './prompts.ts';
import {
  LLMProviderError,
  type LLMChatRequest,
  type LLMProviderInfo,
  type LLMStreamEvent,
} from './types.ts';

export class MockProvider implements LLMProvider {
  isConfigured(): boolean {
    return true;
  }

  get info(): LLMProviderInfo {
    return {
      id: 'mock',
      displayName: 'Local Offline Test Provider',
      configured: true,
      envVarName: null,
      defaultModel: 'mock-deterministic-v1',
      isCloud: false,
      models: [
        {
          id: 'mock-deterministic-v1',
          label: 'Deterministic Test Model',
          description: 'Offline provider for automated testing without API charges',
        },
      ],
    };
  }

  async *streamChat(
    request: LLMChatRequest,
    signal?: AbortSignal
  ): AsyncGenerator<LLMStreamEvent, void, unknown> {
    const lower = request.userMessage.toLowerCase();

    // Explicit deterministic error hooks for testing error states safely
    if (lower.includes('__test_invalid_key__')) {
      throw new LLMProviderError({
        code: 'invalid_api_key',
        message: 'Simulated invalid API key error (401).',
        provider: 'mock',
        statusCode: 401,
        retryable: false,
      });
    }
    if (lower.includes('__test_quota__')) {
      throw new LLMProviderError({
        code: 'quota_exceeded',
        message: 'Simulated API quota exceeded error (429).',
        provider: 'mock',
        statusCode: 429,
        retryable: true,
      });
    }
    if (lower.includes('__test_network__')) {
      throw new LLMProviderError({
        code: 'network_error',
        message: 'Simulated network connection failure (503).',
        provider: 'mock',
        statusCode: 503,
        retryable: true,
      });
    }
    if (lower.includes('__test_provider_error__')) {
      throw new LLMProviderError({
        code: 'provider_error',
        message: 'Simulated upstream provider failure (502).',
        provider: 'mock',
        statusCode: 502,
        retryable: true,
      });
    }

    let reply: string;
    const prevUserMessages = request.history
      .filter((h) => h.role === 'user')
      .map((h) => h.content);

    if (lower.includes('my name is')) {
      const nameMatch = request.userMessage.match(/my name is\s+([a-zA-Z]+)/i);
      const name = nameMatch?.[1] ?? 'there';
      reply = `Nice to meet you, ${name}! I will remember your name during this conversation. How can I help you today?`;
    } else if (lower.includes('what is my name') || lower.includes("what's my name")) {
      const priorNameMsg = [...prevUserMessages].reverse().find((m) => /my name is\s+/i.test(m));
      const nameMatch = priorNameMsg?.match(/my name is\s+([a-zA-Z]+)/i);
      reply = nameMatch
        ? `Your name is ${nameMatch[1]}, as you shared earlier in our conversation.`
        : "You haven't shared your name with me yet. What should I call you?";
    } else if (lower.includes('bus pass')) {
      reply =
        'I can help explain what is typically needed for a student bus pass application (such as your college name, course, admission number, and student ID). Automated browser form filling is coming in Phases 3–5, so for now, which college and course are you applying for?';
    } else if (lower.includes('admission number')) {
      reply =
        'Your admission number is the unique enrollment ID your school or college gave you when you joined—usually printed on your student ID card or fee receipt.';
    } else {
      reply = `Understood (${prevUserMessages.length} prior turn${prevUserMessages.length === 1 ? '' : 's'} in context). In Phase 2 I can explain terms, answer questions, and ask follow-ups conversationally—could you share a bit more detail about what you want to accomplish?`;
    }

    const chunks = reply.match(/.{1,18}/g) ?? [reply];
    let fullText = '';
    for (const chunk of chunks) {
      if (signal?.aborted) {
        throw new LLMProviderError({
          code: 'cancelled',
          message: 'Response generation was stopped.',
          provider: 'mock',
          statusCode: 499,
          retryable: false,
        });
      }
      fullText += chunk;
      yield { type: 'delta', text: chunk };
      await new Promise((r) => setTimeout(r, 8));
    }

    yield {
      type: 'done',
      fullText,
      interactionId: null,
      estimatedInputTokens: estimateTokens(request.userMessage),
      estimatedOutputTokens: estimateTokens(fullText),
    };
  }
}
