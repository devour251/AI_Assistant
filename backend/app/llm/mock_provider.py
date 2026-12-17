from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator

from app.llm.base import (
    LLMChatRequest,
    LLMProvider,
    LLMProviderError,
    LLMStreamChunk,
    ModelOption,
    ProviderInfo,
)
from app.llm.prompts import estimate_tokens


class MockProvider(LLMProvider):
    @property
    def info(self) -> ProviderInfo:
        return ProviderInfo(
            id="mock",
            display_name="Local Offline Test Provider",
            configured=True,
            env_var_name=None,
            default_model="mock-deterministic-v1",
            is_cloud=False,
            models=(
                ModelOption(
                    id="mock-deterministic-v1",
                    label="Deterministic Test Model",
                    description="Offline provider for automated testing without API charges",
                ),
            ),
        )

    def is_configured(self) -> bool:
        return True

    async def stream_chat(self, request: LLMChatRequest) -> AsyncIterator[LLMStreamChunk]:
        lower = request.user_message.lower()
        if "__test_invalid_key__" in lower:
            throw_err = LLMProviderError("invalid_api_key", "Simulated invalid API key error (401).", "mock", 401, False)
            raise throw_err
        if "__test_quota__" in lower:
            raise LLMProviderError("quota_exceeded", "Simulated API quota exceeded error (429).", "mock", 429, True)
        if "__test_network__" in lower:
            raise LLMProviderError("network_error", "Simulated network connection failure (503).", "mock", 503, True)
        if "__test_provider_error__" in lower:
            raise LLMProviderError("provider_error", "Simulated upstream provider failure (502).", "mock", 502, True)

        prior_user = [t.content for t in request.history if t.role == "user"]
        name_match = re.search(r"my name is\s+([a-zA-Z]+)", request.user_message, re.IGNORECASE)
        if name_match:
            name = name_match.group(1)
            reply = f"Nice to meet you, {name}! I will remember your name during this conversation."
        elif "what is my name" in lower or "what's my name" in lower:
            found_match = None
            for msg in reversed(prior_user):
                m = re.search(r"my name is\s+([a-zA-Z]+)", msg, re.IGNORECASE)
                if m:
                    found_match = m
                    break
            if found_match:
                reply = f"Your name is {found_match.group(1)}, as you shared earlier."
            else:
                reply = "You haven't shared your name yet. What should I call you?"
        else:
            reply = (
                f"Understood ({len(prior_user)} prior turn(s) in context). "
                "Could you share a bit more detail so I can guide you clearly?"
            )

        for idx in range(0, len(reply), 20):
            yield LLMStreamChunk(type="delta", text=reply[idx : idx + 20])
            await asyncio.sleep(0.005)

        yield LLMStreamChunk(
            type="done",
            text=reply,
            estimated_input_tokens=estimate_tokens(request.user_message),
            estimated_output_tokens=estimate_tokens(reply),
        )
