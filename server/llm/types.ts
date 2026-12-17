export type LLMProviderId = 'gemini' | 'openai' | 'anthropic' | 'mock';

export type LLMErrorCode =
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'quota_exceeded'
  | 'network_error'
  | 'timeout'
  | 'provider_error'
  | 'cancelled';

export class LLMProviderError extends Error {
  code: LLMErrorCode;
  statusCode: number;
  retryable: boolean;
  provider: LLMProviderId;

  constructor(options: {
    code: LLMErrorCode;
    message: string;
    provider: LLMProviderId;
    statusCode?: number;
    retryable?: boolean;
  }) {
    super(options.message);
    this.name = 'LLMProviderError';
    this.code = options.code;
    this.provider = options.provider;
    this.statusCode = options.statusCode ?? 502;
    this.retryable = options.retryable ?? false;
  }
}

export interface LLMModelOption {
  id: string;
  label: string;
  description: string;
}

export interface LLMProviderInfo {
  id: LLMProviderId;
  displayName: string;
  configured: boolean;
  envVarName: string | null;
  models: LLMModelOption[];
  defaultModel: string;
  isCloud: boolean;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface LLMChatRequest {
  model: string;
  userMessage: string;
  history: ConversationTurn[];
  previousInteractionId?: string | null;
  systemInstruction: string;
  maxOutputTokens?: number;
}

export type LLMStreamEvent =
  | { type: 'interaction'; interactionId: string }
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      fullText: string;
      interactionId?: string | null;
      estimatedInputTokens: number;
      estimatedOutputTokens: number;
    };
