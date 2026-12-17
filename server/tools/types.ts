import type { RiskLevel } from '../safety/types.ts';

export interface ToolValidationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export interface ToolContext {
  taskId: string;
  stepId: string;
  signal: AbortSignal;
  runtimeMode: 'windows-tauri' | 'preview';
  emitProgress: (message: string, percent?: number) => void;
}

export interface ToolExecutionOutcome<TOutput = Record<string, unknown>> {
  ok: boolean;
  output?: TOutput;
  error?: string;
  verified: boolean;
  verificationNote: string;
  requiresUserInput?: {
    question: string;
    fieldName?: string;
    options?: string[];
  };
  requiresUserHandoff?: {
    reason: string;
    kind: string;
  };
  explanationCard?: {
    term: string;
    explanation: string;
    example?: string;
  };
}

export interface ToolDefinition<
  TInput = Record<string, unknown>,
  TOutput = Record<string, unknown>,
> {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  parameterSchema: Record<string, unknown>;
  validateInput: (raw: unknown) => ToolValidationResult<TInput>;
  validateOutput: (raw: unknown) => ToolValidationResult<TOutput>;
  execute: (input: TInput, ctx: ToolContext) => Promise<ToolExecutionOutcome<TOutput>>;
}
