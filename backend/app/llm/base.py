from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Literal

LLMErrorCode = Literal[
    "missing_api_key",
    "invalid_api_key",
    "quota_exceeded",
    "network_error",
    "timeout",
    "provider_error",
    "cancelled",
]


class LLMProviderError(Exception):
    def __init__(
        self,
        code: LLMErrorCode,
        message: str,
        provider: str,
        status_code: int = 502,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable


@dataclass(frozen=True)
class ModelOption:
    id: str
    label: str
    description: str


@dataclass(frozen=True)
class ProviderInfo:
    id: str
    display_name: str
    configured: bool
    env_var_name: str | None
    default_model: str
    is_cloud: bool
    models: tuple[ModelOption, ...] = field(default_factory=tuple)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "displayName": self.display_name,
            "configured": self.configured,
            "envVarName": self.env_var_name,
            "defaultModel": self.default_model,
            "isCloud": self.is_cloud,
            "models": [
                {"id": m.id, "label": m.label, "description": m.description}
                for m in self.models
            ],
        }


@dataclass(frozen=True)
class ConversationTurn:
    role: Literal["user", "assistant"]
    content: str


@dataclass(frozen=True)
class LLMChatRequest:
    model: str
    user_message: str
    history: list[ConversationTurn]
    system_instruction: str
    previous_interaction_id: str | None = None


@dataclass(frozen=True)
class LLMStreamChunk:
    type: Literal["interaction", "delta", "done"]
    text: str = ""
    interaction_id: str | None = None
    estimated_input_tokens: int = 0
    estimated_output_tokens: int = 0


class LLMProvider(ABC):
    @property
    @abstractmethod
    def info(self) -> ProviderInfo:
        raise NotImplementedError

    @abstractmethod
    def is_configured(self) -> bool:
        raise NotImplementedError

    @abstractmethod
    def stream_chat(self, request: LLMChatRequest) -> AsyncIterator[LLMStreamChunk]:
        raise NotImplementedError
