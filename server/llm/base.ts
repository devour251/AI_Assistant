import type { LLMChatRequest, LLMProviderInfo, LLMStreamEvent } from './types.ts';

export interface LLMProvider {
  readonly info: LLMProviderInfo;
  isConfigured(): boolean;
  streamChat(
    request: LLMChatRequest,
    signal?: AbortSignal
  ): AsyncGenerator<LLMStreamEvent, void, unknown>;
}
