import { AnthropicProvider } from './anthropicProvider.ts';
import type { LLMProvider } from './base.ts';
import { GeminiProvider } from './geminiProvider.ts';
import { MockProvider } from './mockProvider.ts';
import { OpenAICompatibleProvider } from './openaiProvider.ts';
import type { LLMProviderId, LLMProviderInfo } from './types.ts';

export class LLMProviderRegistry {
  private readonly providers = new Map<LLMProviderId, LLMProvider>();

  constructor(customProviders?: LLMProvider[]) {
    const defaults: LLMProvider[] = customProviders ?? [
      new GeminiProvider(),
      new OpenAICompatibleProvider(),
      new AnthropicProvider(),
      new MockProvider(),
    ];
    for (const provider of defaults) {
      this.providers.set(provider.info.id, provider);
    }
  }

  register(provider: LLMProvider): void {
    this.providers.set(provider.info.id, provider);
  }

  get(id: string): LLMProvider | undefined {
    return this.providers.get(id as LLMProviderId);
  }

  listInfo(): LLMProviderInfo[] {
    return Array.from(this.providers.values()).map((p) => p.info);
  }
}
