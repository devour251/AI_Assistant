from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.api.auth import require_http_auth
from app.api.routes_chat import _validate_preconditions

router = APIRouter(dependencies=[Depends(require_http_auth)])


class UntrustedContextInput(BaseModel):
    source: str = Field(default="external-webpage", max_length=120)
    content: str = Field(min_length=1, max_length=8000)


class RunTaskRequest(BaseModel):
    instruction: str = Field(min_length=1, max_length=2000)
    untrustedContext: UntrustedContextInput | None = None
    stepDelayMs: int | None = Field(default=None, ge=0, le=500)
    profileSeed: dict[str, str] | None = None


class ApproveTaskRequest(BaseModel):
    stepId: str = Field(min_length=1, max_length=120)
    approved: bool


class EditFieldRequest(BaseModel):
    fieldId: str = Field(min_length=1, max_length=120)
    value: str = Field(min_length=1, max_length=1000)


class SubmitTaskRequest(BaseModel):
    approved: bool


class RespondTaskRequest(BaseModel):
    stepId: str = Field(min_length=1, max_length=120)
    answer: str = Field(min_length=1, max_length=2000)


@router.get("/api/tools")
async def list_tools(request: Request) -> dict:
    tool_registry = request.app.state.tool_registry
    return {"tools": tool_registry.list_descriptors()}


@router.get("/api/tasks/current")
async def get_current_task(request: Request) -> dict:
    orchestrator = request.app.state.orchestrator
    store = request.app.state.store
    task = orchestrator.get_current_task()
    return {"task": task.to_dict() if task else None, "usage": store.get_usage()}


@router.get("/api/audit")
async def list_audit_logs(request: Request) -> dict:
    orchestrator = request.app.state.orchestrator
    return {"auditLogs": [entry.to_dict() for entry in orchestrator.get_audit_logs()]}


@router.post("/api/tasks/run")
async def run_task(request: Request, body: RunTaskRequest) -> dict:
    provider, settings = _validate_preconditions(request)
    orchestrator = request.app.state.orchestrator
    untrusted = (
        {"source": body.untrustedContext.source, "content": body.untrustedContext.content}
        if body.untrustedContext
        else None
    )
    delay_s = (body.stepDelayMs / 1000.0) if body.stepDelayMs is not None else 0.04
    task = await orchestrator.start_task(
        instruction=body.instruction,
        provider_id=provider.info.id,
        model_id=settings.get("aiModel") or provider.info.default_model,
        untrusted_context=untrusted,
        step_delay_s=delay_s,
        profile_seed=body.profileSeed,
    )
    return {"task": task.to_dict()}


@router.post("/api/tasks/{task_id}/approve")
async def approve_task_step(request: Request, task_id: str, body: ApproveTaskRequest) -> dict:
    orchestrator = request.app.state.orchestrator
    ok, err = orchestrator.approve_permission(task_id, body.stepId, body.approved)
    if not ok:
        raise HTTPException(status_code=409, detail=err or "Cannot apply permission decision.")
    task = orchestrator.get_current_task()
    return {"ok": True, "task": task.to_dict() if task else None}


@router.post("/api/tasks/{task_id}/respond")
async def respond_task_question(request: Request, task_id: str, body: RespondTaskRequest) -> dict:
    orchestrator = request.app.state.orchestrator
    ok, err = orchestrator.submit_user_answer(task_id, body.stepId, body.answer)
    if not ok:
        raise HTTPException(status_code=409, detail=err or "Cannot submit answer.")
    task = orchestrator.get_current_task()
    return {"ok": True, "task": task.to_dict() if task else None}


@router.post("/api/tasks/{task_id}/edit-field")
async def edit_task_review_field(request: Request, task_id: str, body: EditFieldRequest) -> dict:
    orchestrator = request.app.state.orchestrator
    ok, err, task = await orchestrator.edit_review_field(task_id, body.fieldId, body.value)
    if not ok:
        raise HTTPException(status_code=409, detail=err or "Cannot edit field.")
    return {"ok": True, "task": task.to_dict() if task else None}


@router.post("/api/tasks/{task_id}/submit")
async def submit_task_application(request: Request, task_id: str, body: SubmitTaskRequest) -> dict:
    orchestrator = request.app.state.orchestrator
    ok, err = orchestrator.approve_submission(task_id, body.approved)
    if not ok:
        raise HTTPException(status_code=409, detail=err or "Cannot apply submission decision.")
    task = orchestrator.get_current_task()
    return {"ok": True, "task": task.to_dict() if task else None}


@router.post("/api/tasks/{task_id}/stop")
async def stop_task(request: Request, task_id: str) -> dict:
    orchestrator = request.app.state.orchestrator
    stopped, task = orchestrator.stop_task(task_id)
    return {"stopped": stopped, "task": task.to_dict() if task else None}


@router.get("/api/browser/status")
async def browser_status(request: Request) -> dict:
    manager = request.app.state.browser_manager
    return {"browser": manager.get_status().to_dict()}


@router.post("/api/browser/close")
async def close_browser(request: Request) -> dict:
    manager = request.app.state.browser_manager
    await manager.close_browser()
    return {"closed": True, "browser": manager.get_status().to_dict()}

