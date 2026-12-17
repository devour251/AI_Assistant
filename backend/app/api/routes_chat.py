from __future__ import annotations

import json
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.api.auth import require_http_auth
from app.llm.base import ConversationTurn, LLMChatRequest, LLMProvider, LLMProviderError
from app.llm.prompts import PHASE2_SYSTEM_PROMPT

router = APIRouter(dependencies=[Depends(require_http_auth)])


class SendChatRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


def _validate_preconditions(request: Request) -> tuple[LLMProvider, dict]:
    store = request.app.state.store
    registry = request.app.state.llm_registry
    settings = store.get_settings()

    if settings.get("backgroundPaused"):
        raise HTTPException(
            status_code=409,
            detail="Background assistant is paused. Resume it from the tray or Settings.",
        )

    provider_id = settings.get("aiProvider", "gemini")
    provider = registry.get(provider_id)
    if not provider:
        raise HTTPException(status_code=400, detail=f"Unknown AI provider '{provider_id}'.")

    if provider.info.is_cloud and not settings.get("cloudAiConsentAccepted"):
        raise HTTPException(
            status_code=403,
            detail="Please accept the Cloud AI notice before sending messages.",
        )

    usage = store.get_usage()
    budget = int(settings.get("tokenBudget", 250000))
    if budget > 0 and (usage["inputTokens"] + usage["outputTokens"]) >= budget:
        raise HTTPException(
            status_code=429,
            detail="Local token spending limit reached. Increase it in Settings or reset usage.",
        )

    return provider, settings


@router.get("/api/providers")
async def list_providers(request: Request) -> dict:
    registry = request.app.state.llm_registry
    store = request.app.state.store
    return {"providers": registry.list_info(), "usage": store.get_usage()}


@router.get("/api/chat/messages")
async def get_messages(request: Request) -> dict:
    store = request.app.state.store
    return {"messages": store.list_messages(), "usage": store.get_usage()}


@router.post("/api/chat/stream")
async def stream_message(request: Request, body: SendChatRequest):
    store = request.app.state.store
    text = body.content.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    provider, settings = _validate_preconditions(request)
    history = [
        ConversationTurn(role=m["role"], content=m["content"])
        for m in store.list_messages()
        if m["role"] in ("user", "assistant")
    ]
    user_msg = store.add_message("user", text)
    model_id = settings.get("aiModel") or provider.info.default_model

    async def event_generator():
        yield f"event: start\ndata: {json.dumps({'userMessage': user_msg, 'provider': provider.info.id, 'model': model_id})}\n\n"
        full_text = ""
        try:
            llm_req = LLMChatRequest(
                model=model_id,
                user_message=text,
                history=history,
                system_instruction=PHASE2_SYSTEM_PROMPT,
            )
            async for chunk in provider.stream_chat(llm_req):
                if await request.is_disconnected():
                    return
                if chunk.type == "delta":
                    full_text += chunk.text
                    yield f"event: delta\ndata: {json.dumps({'text': chunk.text})}\n\n"
                elif chunk.type == "done":
                    full_text = chunk.text or full_text
                    usage = store.record_usage(
                        chunk.estimated_input_tokens, chunk.estimated_output_tokens
                    )
                    assistant_msg = store.add_message(
                        "assistant", full_text, provider=provider.info.id, model=model_id
                    )
                    yield f"event: done\ndata: {json.dumps({'userMessage': user_msg, 'assistantMessage': assistant_msg, 'usage': usage})}\n\n"
        except LLMProviderError as exc:
            yield f"event: error\ndata: {json.dumps({'code': exc.code, 'message': exc.message, 'retryable': exc.retryable})}\n\n"
        except Exception:
            yield f"event: error\ndata: {json.dumps({'code': 'provider_error', 'message': 'Unexpected AI provider error.', 'retryable': True})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@router.post("/api/chat/messages")
async def post_message(request: Request, body: SendChatRequest) -> dict:
    store = request.app.state.store
    text = body.content.strip()
    if not text:
        return {"messages": store.list_messages(), "usage": store.get_usage()}

    provider, settings = _validate_preconditions(request)
    history = [
        ConversationTurn(role=m["role"], content=m["content"])
        for m in store.list_messages()
        if m["role"] in ("user", "assistant")
    ]
    user_msg = store.add_message("user", text)
    model_id = settings.get("aiModel") or provider.info.default_model

    full_text = ""
    usage = store.get_usage()
    try:
        async for chunk in provider.stream_chat(
            LLMChatRequest(
                model=model_id,
                user_message=text,
                history=history,
                system_instruction=PHASE2_SYSTEM_PROMPT,
            )
        ):
            if chunk.type == "delta":
                full_text += chunk.text
            elif chunk.type == "done":
                full_text = chunk.text or full_text
                usage = store.record_usage(chunk.estimated_input_tokens, chunk.estimated_output_tokens)
    except LLMProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    assistant_msg = store.add_message("assistant", full_text, provider=provider.info.id, model=model_id)
    return {"userMessage": user_msg, "assistantMessage": assistant_msg, "usage": usage}


@router.delete("/api/chat/messages")
async def delete_messages(request: Request) -> dict:
    store = request.app.state.store
    store.clear_messages()
    return {"cleared": True}


@router.post("/api/usage/reset")
async def reset_usage(request: Request) -> dict:
    store = request.app.state.store
    return {"usage": store.reset_usage()}
