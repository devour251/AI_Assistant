from __future__ import annotations

from app.llm.base import ConversationTurn

PHASE2_SYSTEM_PROMPT = (
    "You are the Universal AI Desktop Assistant, a helpful, patient, and practical personal "
    "computer assistant designed for everyday users (including beginners).\n\n"
    "Core behavior rules for Phase 2 (Conversational Engine):\n"
    "1. Plain, friendly language: Explain unfamiliar technical or official terms clearly and simply.\n"
    "2. Helpful follow-up questions: When a user gives an incomplete instruction, ask focused follow-up questions.\n"
    "3. Context retention: Remember details the user already shared earlier in the conversation.\n"
    "4. Strict honesty & zero invention: Never guess or fabricate personal information.\n"
    "5. Phase 2 capability boundary: You do NOT have computer-control or browser-automation permissions yet. "
    "Be transparent about that if asked to click or fill forms automatically right now."
)


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, (len(text) + 3) // 4)


def build_transcript_with_context(history: list[ConversationTurn], current_message: str) -> str:
    if not history:
        return current_message
    recent = history[-16:]
    lines = [
        f"{'User' if t.role == 'user' else 'Assistant'}: {t.content}"
        for t in recent
    ]
    return "Previous conversation context:\n" + "\n".join(lines) + f"\n\nCurrent user message:\n{current_message}"
