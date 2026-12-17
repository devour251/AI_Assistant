from __future__ import annotations

from typing import Any

from app.tools.types import ToolContext, ToolDefinition, ToolExecutionOutcome


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolDefinition] = {}

    def register(self, tool: ToolDefinition) -> None:
        self._tools[tool.name] = tool

    def get(self, name: str) -> ToolDefinition | None:
        return self._tools.get(name)

    def list_descriptors(self) -> list[dict[str, Any]]:
        return [
            {
                "name": t.name,
                "description": t.description,
                "riskLevel": t.risk_level,
                "parameters": t.parameter_schema,
            }
            for t in self._tools.values()
        ]

    async def execute(self, name: str, raw_args: Any, ctx: ToolContext) -> ToolExecutionOutcome:
        tool = self._tools.get(name)
        if tool is None:
            return ToolExecutionOutcome(
                ok=False,
                error=f"Tool '{name}' is not registered in the controlled tool registry.",
                verified=False,
                verification_note="Rejected unregistered tool.",
            )

        if ctx.is_aborted():
            return ToolExecutionOutcome(
                ok=False,
                error="Task cancelled before tool execution.",
                verified=False,
                verification_note="Aborted prior to execution.",
            )

        input_check = tool.validate_input(raw_args)
        if not input_check.ok or input_check.value is None:
            return ToolExecutionOutcome(
                ok=False,
                error=input_check.error or f"Invalid input arguments for tool '{name}'.",
                verified=False,
                verification_note="Input schema validation failed.",
            )

        try:
            outcome = await tool.execute(input_check.value, ctx)
        except Exception as exc:
            return ToolExecutionOutcome(
                ok=False,
                error=str(exc) or f"Tool '{name}' raised an unexpected error.",
                verified=False,
                verification_note="Execution raised an exception.",
            )

        if not outcome.ok:
            return outcome

        output_check = tool.validate_output(outcome.output)
        if not output_check.ok or output_check.value is None:
            return ToolExecutionOutcome(
                ok=False,
                error=output_check.error or f"Tool '{name}' produced an invalid output payload.",
                verified=False,
                verification_note="Output schema validation failed.",
            )

        return ToolExecutionOutcome(
            ok=True,
            output=output_check.value,
            verified=outcome.verified,
            verification_note=outcome.verification_note,
            requires_user_input=outcome.requires_user_input,
            explanation_card=outcome.explanation_card,
        )
