from __future__ import annotations

import asyncio
import tempfile
import unittest
from pathlib import Path

from app.db.sqlite_store import SQLiteStore
from app.llm.base import ConversationTurn, LLMChatRequest, LLMProviderError
from app.llm.gemini_provider import GeminiProvider
from app.llm.mock_provider import MockProvider
from app.llm.prompts import PHASE2_SYSTEM_PROMPT
from app.llm.registry import LLMProviderRegistry


class PythonPhase2Tests(unittest.IsolatedAsyncioTestCase):
    async def test_registry_and_mock_context_retention(self) -> None:
        registry = LLMProviderRegistry()
        self.assertIsNotNone(registry.get("gemini"))
        self.assertIsNotNone(registry.get("openai"))
        mock = registry.get("mock")
        self.assertIsInstance(mock, MockProvider)

        req1 = LLMChatRequest(
            model="mock-deterministic-v1",
            user_message="My name is Aarav.",
            history=[],
            system_instruction=PHASE2_SYSTEM_PROMPT,
        )
        text1 = ""
        async for chunk in mock.stream_chat(req1):
            if chunk.type == "delta":
                text1 += chunk.text
        self.assertIn("Aarav", text1)

        req2 = LLMChatRequest(
            model="mock-deterministic-v1",
            user_message="What is my name?",
            history=[
                ConversationTurn(role="user", content="My name is Aarav."),
                ConversationTurn(role="assistant", content=text1),
            ],
            system_instruction=PHASE2_SYSTEM_PROMPT,
        )
        text2 = ""
        async for chunk in mock.stream_chat(req2):
            if chunk.type == "delta":
                text2 += chunk.text
        self.assertIn("Aarav", text2)

    async def test_mock_error_paths_and_missing_key(self) -> None:
        mock = MockProvider()
        for marker, expected_code in [
            ("__test_invalid_key__", "invalid_api_key"),
            ("__test_quota__", "quota_exceeded"),
            ("__test_network__", "network_error"),
            ("__test_provider_error__", "provider_error"),
        ]:
            with self.assertRaises(LLMProviderError) as ctx:
                async for _ in mock.stream_chat(
                    LLMChatRequest(
                        model="mock-deterministic-v1",
                        user_message=marker,
                        history=[],
                        system_instruction=PHASE2_SYSTEM_PROMPT,
                    )
                ):
                    pass
            self.assertEqual(ctx.exception.code, expected_code)

        gemini = GeminiProvider(api_key="")
        with self.assertRaises(LLMProviderError) as gctx:
            async for _ in gemini.stream_chat(
                LLMChatRequest(
                    model="gemini-4-hydrogen",
                    user_message="Hello",
                    history=[],
                    system_instruction=PHASE2_SYSTEM_PROMPT,
                )
            ):
                pass
        self.assertEqual(gctx.exception.code, "missing_api_key")

    def test_sqlite_usage_and_provider_settings(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SQLiteStore(Path(tmp) / "assistant.db")
            settings = store.get_settings()
            self.assertEqual(settings["aiProvider"], "gemini")
            self.assertFalse(settings["cloudAiConsentAccepted"])

            updated = store.update_settings(
                {"aiProvider": "mock", "cloudAiConsentAccepted": True, "tokenBudget": 50000}
            )
            self.assertEqual(updated["aiProvider"], "mock")
            self.assertTrue(updated["cloudAiConsentAccepted"])
            self.assertEqual(updated["tokenBudget"], 50000)

            usage = store.record_usage(120, 45)
            self.assertEqual(usage["requests"], 1)
            self.assertEqual(usage["inputTokens"], 120)
            self.assertEqual(usage["outputTokens"], 45)

            reset = store.reset_usage()
            self.assertEqual(reset["requests"], 0)


if __name__ == "__main__":
    unittest.main()
