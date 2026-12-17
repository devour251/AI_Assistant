from __future__ import annotations

import json
import os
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


class OpenAICompatibleProvider(LLMProvider):
    def __init__(self, api_key: str | None = None, base_url: str | None = None) -> None:
        self._override_key = api_key
        self._override_base_url = base_url

    def _get_key(self) -> str:
        return (self._override_key or os.getenv("OPENAI_API_KEY", "")).strip()

    def _get_base_url(self) -> str:
        return (self._override_base_url or os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")).rstrip("/")

    def is_configured(self) -> bool:
        key = self._get_key()
        return bool(key and key != "MY_OPENAI_API_KEY")

    @property
    def info(self) -> ProviderInfo:
        return ProviderInfo(
            id="openai",
            display_name="OpenAI-Compatible",
            configured=self.is_configured(),
            env_var_name="OPENAI_API_KEY",
            default_model="gpt-4o-mini",
            is_cloud=True,
            models=(
                ModelOption("gpt-4o-mini", "GPT-4o mini", "Fast OpenAI model"),
                ModelOption("gpt-4o", "GPT-4o", "High-capability OpenAI model"),
            ),
        )

    async def stream_chat(self, request: LLMChatRequest) -> AsyncIterator[LLMStreamChunk]:
        api_key = self._get_key()
        if not api_key or api_key == "MY_OPENAI_API_KEY":
            raise LLMProviderError(
                "missing_api_key",
                "OPENAI_API_KEY is not configured in environment variables.",
                "openai",
                503,
                False,
            )
        try:
            import httpx  # type: ignore
        except ImportError as exc:
            raise LLMProviderError("provider_error", "httpx is required for OpenAI provider.", "openai", 500, False) from exc

        messages = [{"role": "system", "content": request.system_instruction}]
        for turn in request.history[-16:]:
            messages.append({"role": turn.role, "content": turn.content})
        messages.append({"role": "user", "content": request.user_message})

        full_text = ""
        try:
            async with httpx.AsyncClient(timeout=60.0) as client:
                async with client.stream(
                    "POST",
                    f"{self._get_base_url()}/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                    json={"model": request.model or self.info.default_model, "messages": messages, "stream": True},
                ) as resp:
                    if resp.status_code in (401, 403):
                        raise LLMProviderError("invalid_api_key", "OpenAI API key was rejected.", "openai", 401, False)
                    if resp.status_code == 429:
                        raise LLMProviderError("quota_exceeded", "OpenAI quota or rate limit exceeded.", "openai", 429, True)
                    if resp.status_code >= 400:
                        raise LLMProviderError("provider_error", f"OpenAI API returned {resp.status_code}.", "openai", resp.status_code, resp.status_code >= 500)

                    async for line in resp.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        payload = line[5:].strip()
                        if payload == "[DONE]":
                            break
                        try:
                            data = json.loads(payload)
                            chunk = data["choices"][0]["delta"].get("content")
                            if chunk:
                                full_text += chunk
                                yield LLMStreamChunk(type="delta", text=chunk)
                        except (KeyError, IndexError, json.JSONDecodeError):
                            continue
        except LLMProviderError:
            raise
        except Exception as exc:
            raise LLMProviderError("network_error", "Could not reach OpenAI-compatible API.", "openai", 503, True) from exc

        yield LLMStreamChunk(
            type="done",
            text=full_text,
            estimated_input_tokens=estimate_tokens(request.user_message),
            estimated_output_tokens=estimate_tokens(full_text),
        )
