from __future__ import annotations

from app.llm.base import LLMProvider
from app.llm.gemini_provider import GeminiProvider
from app.llm.mock_provider import MockProvider
from app.llm.openai_provider import OpenAICompatibleProvider


class LLMProviderRegistry:
    def __init__(self, providers: list[LLMProvider] | None = None) -> None:
        items = providers if providers is not None else [
            GeminiProvider(),
            OpenAICompatibleProvider(),
            MockProvider(),
        ]
        self._providers: dict[str, LLMProvider] = {p.info.id: p for p in items}

    def register(self, provider: LLMProvider) -> None:
        self._providers[provider.info.id] = provider

    def get(self, provider_id: str) -> LLMProvider | None:
        return self._providers.get(provider_id)

    def list_info(self) -> list[dict]:
        return [p.info.to_dict() for p in self._providers.values()]
