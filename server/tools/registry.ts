import type { ToolContext, ToolDefinition, ToolExecutionOutcome } from './types.ts';

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<any, any>>();

  register<TIn, TOut>(tool: ToolDefinition<TIn, TOut>): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  listDescriptors() {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      description: t.description,
      riskLevel: t.riskLevel,
      parameters: t.parameterSchema,
    }));
  }

  async execute(
    name: string,
    rawArgs: unknown,
    ctx: ToolContext
  ): Promise<ToolExecutionOutcome> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        ok: false,
        error: `Tool '${name}' is not registered in the controlled tool registry.`,
        verified: false,
        verificationNote: 'Rejected unregistered tool.',
      };
    }

    if (ctx.signal.aborted) {
      return {
        ok: false,
        error: 'Task cancelled before tool execution.',
        verified: false,
        verificationNote: 'Aborted prior to execution.',
      };
    }

    const inputCheck = tool.validateInput(rawArgs);
    if (!inputCheck.ok || !inputCheck.value) {
      return {
        ok: false,
        error: inputCheck.error || `Invalid input arguments for tool '${name}'.`,
        verified: false,
        verificationNote: 'Input schema validation failed.',
      };
    }

    let outcome: ToolExecutionOutcome;
    try {
      outcome = await tool.execute(inputCheck.value, ctx);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Tool '${name}' threw an unexpected error.`,
        verified: false,
        verificationNote: 'Execution raised an exception.',
      };
    }

    if (!outcome.ok) {
      return outcome;
    }

    const outputCheck = tool.validateOutput(outcome.output);
    if (!outputCheck.ok) {
      return {
        ok: false,
        error: outputCheck.error || `Tool '${name}' produced an invalid output payload.`,
        verified: false,
        verificationNote: 'Output schema validation failed.',
      };
    }

    return {
      ...outcome,
      output: outputCheck.value as Record<string, unknown>,
    };
  }
}
