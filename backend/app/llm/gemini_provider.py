from __future__ import annotations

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
from app.llm.prompts import build_transcript_with_context, estimate_tokens


def _classify_error(exc: Exception) -> LLMProviderError:
    if isinstance(exc, LLMProviderError):
        return exc
    msg = str(exc).lower()
    if "api_key_invalid" in msg or "api key not valid" in msg or "permission_denied" in msg or "401" in msg or "403" in msg:
        return LLMProviderError(
            "invalid_api_key",
            "Your Gemini API key was rejected. Please check GEMINI_API_KEY.",
            "gemini",
            401,
            False,
        )
    if "resource_exhausted" in msg or "429" in msg or "quota" in msg:
        return LLMProviderError(
            "quota_exceeded",
            "Gemini API quota or rate limit exceeded. Please wait and try again.",
            "gemini",
            429,
            True,
        )
    if "timeout" in msg or "timed out" in msg:
        return LLMProviderError("timeout", "The Gemini service timed out.", "gemini", 504, True)
    if "connect" in msg or "network" in msg or "dns" in msg:
        return LLMProviderError(
            "network_error",
            "Unable to reach the Gemini API. Check your internet connection.",
            "gemini",
            503,
            True,
        )
    return LLMProviderError("provider_error", "Gemini returned an unexpected error.", "gemini", 502, True)


class GeminiProvider(LLMProvider):
    def __init__(self, api_key: str | None = None) -> None:
        self._override_key = api_key

    def _get_key(self) -> str:
        if self._override_key is not None:
            return self._override_key.strip()
        return os.getenv("GEMINI_API_KEY", "").strip()

    def is_configured(self) -> bool:
        key = self._get_key()
        return bool(key and key != "MY_GEMINI_API_KEY")

    @property
    def info(self) -> ProviderInfo:
        return ProviderInfo(
            id="gemini",
            display_name="Google Gemini",
            configured=self.is_configured(),
            env_var_name="GEMINI_API_KEY",
            default_model="gemini-4-hydrogen",
            is_cloud=True,
            models=(
                ModelOption("gemini-4-hydrogen", "Gemini 4 Hydrogen", "Fast conversational assistant model"),
                ModelOption("gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite", "Lightweight model for quick replies"),
            ),
        )

    async def stream_chat(self, request: LLMChatRequest) -> AsyncIterator[LLMStreamChunk]:
        api_key = self._get_key()
        if not api_key or api_key == "MY_GEMINI_API_KEY":
            raise LLMProviderError(
                "missing_api_key",
                "GEMINI_API_KEY is not configured in environment variables.",
                "gemini",
                503,
                False,
            )
        try:
            from google import genai  # type: ignore
        except ImportError as exc:
            raise LLMProviderError(
                "provider_error",
                "google-genai package is not installed in the Python environment.",
                "gemini",
                500,
                False,
            ) from exc

        client = genai.Client(api_key=api_key)
        prompt_text = build_transcript_with_context(request.history, request.user_message)
        full_text = ""

        try:
            stream = await client.aio.interactions.create(
                model=request.model or self.info.default_model,
                input=prompt_text,
                system_instruction=request.system_instruction,
                stream=True,
                store=False,
            )
            async for event in stream:
                event_type = getattr(event, "event_type", None)
                if event_type in ("interaction.created", "interaction.completed"):
                    interaction = getattr(event, "interaction", None)
                    if interaction and getattr(interaction, "id", None):
                        yield LLMStreamChunk(type="interaction", interaction_id=interaction.id)
                elif event_type == "step.delta":
                    delta = getattr(event, "delta", None)
                    if delta and getattr(delta, "type", None) == "text" and getattr(delta, "text", None):
                        full_text += delta.text
                        yield LLMStreamChunk(type="delta", text=delta.text)
        except Exception as exc:
            raise _classify_error(exc) from exc

        yield LLMStreamChunk(
            type="done",
            text=full_text,
            estimated_input_tokens=estimate_tokens(prompt_text + request.system_instruction),
            estimated_output_tokens=estimate_tokens(full_text),
        )
